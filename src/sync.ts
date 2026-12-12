import { db } from './db';
import { supabase } from './supabase';
import {
  Booking,
  BookingStatus,
  Expense,
  Income,
  Platform,
  Property,
  RecurringExpense,
} from './types';
import { diffDays, parseICS } from './icalParser';

type Row = Record<string, unknown>;

function rowToProperty(r: Row): Property {
  return {
    id: r.id as string,
    name: r.name as string,
    color: r.color as string,
    icalUrl: (r.ical_url as string | null) ?? undefined,
    createdAt: new Date(r.created_at as string).getTime(),
  };
}

function rowToBooking(r: Row): Booking {
  return {
    id: r.id as string,
    propertyId: r.property_id as string,
    guestName: r.guest_name as string,
    country: r.country as string,
    platform: r.platform as Platform,
    guests: r.guests as number,
    nights: r.nights as number,
    checkIn: r.check_in as string,
    checkOut: r.check_out as string,
    revenue: Number(r.revenue),
    notes: (r.notes as string | null) ?? undefined,
    confirmationCode: (r.confirmation_code as string | null) ?? undefined,
    status: ((r.status as string) ?? 'confirmed') as BookingStatus,
    createdAt: new Date(r.created_at as string).getTime(),
  };
}

function rowToExpense(r: Row): Expense {
  return {
    id: r.id as string,
    propertyId: (r.property_id as string | null) ?? null,
    category: r.category as Expense['category'],
    amount: Number(r.amount),
    date: r.date as string,
    notes: (r.notes as string | null) ?? undefined,
    sourceRecurringId: (r.source_recurring_id as string | null) ?? undefined,
    sourceYearMonth: (r.source_year_month as string | null) ?? undefined,
    createdAt: new Date(r.created_at as string).getTime(),
  };
}

function rowToIncome(r: Row): Income {
  return {
    id: r.id as string,
    propertyId: (r.property_id as string | null) ?? null,
    category: r.category as string,
    amount: Number(r.amount),
    date: r.date as string,
    notes: (r.notes as string | null) ?? undefined,
    createdAt: new Date(r.created_at as string).getTime(),
  };
}

function rowToRecurring(r: Row): RecurringExpense {
  return {
    id: r.id as string,
    propertyId: (r.property_id as string | null) ?? null,
    category: r.category as string,
    amount: Number(r.amount),
    dayOfMonth: Number(r.day_of_month),
    notes: (r.notes as string | null) ?? undefined,
    active: Boolean(r.active),
    startMonth: (r.start_month as string | null) ?? undefined,
    createdAt: new Date(r.created_at as string).getTime(),
  };
}

async function getUserId(): Promise<string> {
  const { data } = await supabase.auth.getUser();
  if (!data.user) throw new Error('Not authenticated');
  return data.user.id;
}

export async function syncAll(): Promise<void> {
  const [propsRes, bksRes, expsRes, recRes, incRes] = await Promise.all([
    supabase.from('properties').select('*'),
    supabase.from('bookings').select('*'),
    supabase.from('expenses').select('*'),
    supabase.from('recurring_expenses').select('*'),
    supabase.from('incomes').select('*'),
  ]);
  if (propsRes.error) throw propsRes.error;
  if (bksRes.error) throw bksRes.error;
  if (expsRes.error) throw expsRes.error;
  // recurring / incomes 테이블이 없는 환경(마이그레이션 미실행)에서도 무중단 — 에러는 무시
  const recOk = !recRes.error;
  const incOk = !incRes.error;

  const props = (propsRes.data ?? []).map(rowToProperty);
  const bks = (bksRes.data ?? []).map(rowToBooking);
  const exps = (expsRes.data ?? []).map(rowToExpense);
  const recs = recOk ? (recRes.data ?? []).map(rowToRecurring) : [];
  const incs = incOk ? (incRes.data ?? []).map(rowToIncome) : [];

  await db.transaction(
    'rw',
    [
      db.properties,
      db.bookings,
      db.expenses,
      db.recurring_expenses,
      db.incomes,
    ],
    async () => {
      await db.properties.clear();
      await db.bookings.clear();
      await db.expenses.clear();
      await db.recurring_expenses.clear();
      if (props.length) await db.properties.bulkAdd(props);
      if (bks.length) await db.bookings.bulkAdd(bks);
      if (exps.length) await db.expenses.bulkAdd(exps);
      if (recs.length) await db.recurring_expenses.bulkAdd(recs);
      // 테이블 조회가 실패했으면 로컬 데이터는 건드리지 않는다
      if (incOk) {
        await db.incomes.clear();
        if (incs.length) await db.incomes.bulkAdd(incs);
      }
    },
  );
}

export function subscribeRealtime(onChange: () => void) {
  const channel = supabase
    .channel('ledger-changes')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'properties' },
      onChange,
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'bookings' },
      onChange,
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'expenses' },
      onChange,
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'incomes' },
      onChange,
    )
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}

export async function addProperty(
  input: Omit<Property, 'id' | 'createdAt'>,
): Promise<Property> {
  const userId = await getUserId();
  const { data, error } = await supabase
    .from('properties')
    .insert({
      user_id: userId,
      name: input.name,
      color: input.color,
      ical_url: input.icalUrl ?? null,
    })
    .select()
    .single();
  if (error) throw error;
  const prop = rowToProperty(data);
  await db.properties.put(prop);
  return prop;
}

export async function updateProperty(
  id: string,
  input: Partial<Pick<Property, 'name' | 'color' | 'icalUrl'>>,
): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.color !== undefined) patch.color = input.color;
  if (input.icalUrl !== undefined) patch.ical_url = input.icalUrl || null;
  const { data, error } = await supabase
    .from('properties')
    .update(patch)
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  await db.properties.put(rowToProperty(data));
}

export async function deleteProperty(id: string): Promise<void> {
  const { error } = await supabase.from('properties').delete().eq('id', id);
  if (error) throw error;
  await db.transaction(
    'rw',
    db.properties,
    db.bookings,
    db.expenses,
    async () => {
      await db.bookings.where('propertyId').equals(id).delete();
      await db.expenses.where('propertyId').equals(id).delete();
      await db.properties.delete(id);
    },
  );
}

export async function addBooking(
  input: Omit<Booking, 'id' | 'createdAt'>,
): Promise<Booking> {
  const userId = await getUserId();
  const { data, error } = await supabase
    .from('bookings')
    .insert({
      user_id: userId,
      property_id: input.propertyId,
      guest_name: input.guestName,
      country: input.country,
      platform: input.platform,
      guests: input.guests,
      nights: input.nights,
      check_in: input.checkIn,
      check_out: input.checkOut,
      revenue: input.revenue,
      notes: input.notes ?? null,
      confirmation_code: input.confirmationCode ?? null,
      status: input.status,
    })
    .select()
    .single();
  if (error) throw error;
  const booking = rowToBooking(data);
  await db.bookings.put(booking);
  return booking;
}

export async function updateBooking(
  id: string,
  input: Omit<Booking, 'id' | 'createdAt'>,
): Promise<void> {
  const { data, error } = await supabase
    .from('bookings')
    .update({
      property_id: input.propertyId,
      guest_name: input.guestName,
      country: input.country,
      platform: input.platform,
      guests: input.guests,
      nights: input.nights,
      check_in: input.checkIn,
      check_out: input.checkOut,
      revenue: input.revenue,
      notes: input.notes ?? null,
      confirmation_code: input.confirmationCode ?? null,
      status: input.status,
    })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  await db.bookings.put(rowToBooking(data));
}

export async function deleteBooking(id: string): Promise<void> {
  const { error } = await supabase.from('bookings').delete().eq('id', id);
  if (error) throw error;
  await db.bookings.delete(id);
}

export async function addExpense(
  input: Omit<Expense, 'id' | 'createdAt'>,
): Promise<Expense> {
  const userId = await getUserId();
  const { data, error } = await supabase
    .from('expenses')
    .insert({
      user_id: userId,
      property_id: input.propertyId,
      category: input.category,
      amount: input.amount,
      date: input.date,
      notes: input.notes ?? null,
    })
    .select()
    .single();
  if (error) throw error;
  const expense = rowToExpense(data);
  await db.expenses.put(expense);
  return expense;
}

export async function updateExpense(
  id: string,
  input: Omit<Expense, 'id' | 'createdAt'>,
): Promise<void> {
  const { data, error } = await supabase
    .from('expenses')
    .update({
      property_id: input.propertyId,
      category: input.category,
      amount: input.amount,
      date: input.date,
      notes: input.notes ?? null,
    })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  await db.expenses.put(rowToExpense(data));
}

export async function deleteExpense(id: string): Promise<void> {
  const { error } = await supabase.from('expenses').delete().eq('id', id);
  if (error) throw error;
  await db.expenses.delete(id);
}

// 예약 외 수입 (incomes 테이블 — supabase/migrations/005_incomes.sql)
function incomeTableHint(err: { message?: string; code?: string }): Error {
  if (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    /incomes/.test(err.message ?? '')
  ) {
    return new Error(
      'Supabase에 incomes 테이블이 없어요. supabase/migrations/005_incomes.sql 을 SQL Editor에서 실행해주세요.',
    );
  }
  return new Error(err.message ?? '알 수 없는 오류');
}

export async function addIncome(
  input: Omit<Income, 'id' | 'createdAt'>,
): Promise<Income> {
  const userId = await getUserId();
  const { data, error } = await supabase
    .from('incomes')
    .insert({
      user_id: userId,
      property_id: input.propertyId,
      category: input.category,
      amount: input.amount,
      date: input.date,
      notes: input.notes ?? null,
    })
    .select()
    .single();
  if (error) throw incomeTableHint(error);
  const income = rowToIncome(data);
  await db.incomes.put(income);
  return income;
}

export async function updateIncome(
  id: string,
  input: Omit<Income, 'id' | 'createdAt'>,
): Promise<void> {
  const { data, error } = await supabase
    .from('incomes')
    .update({
      property_id: input.propertyId,
      category: input.category,
      amount: input.amount,
      date: input.date,
      notes: input.notes ?? null,
    })
    .eq('id', id)
    .select()
    .single();
  if (error) throw incomeTableHint(error);
  await db.incomes.put(rowToIncome(data));
}

export async function deleteIncome(id: string): Promise<void> {
  const { error } = await supabase.from('incomes').delete().eq('id', id);
  if (error) throw incomeTableHint(error);
  await db.incomes.delete(id);
}

// =================================================================
// 백업(JSON) 복원 — 원래 ID를 그대로 써서 숙소↔예약/비용 연결을 유지한다.
// 다른 Supabase 프로젝트로 이관할 때도 사용 (user_id만 현재 사용자로 바뀜).
// =================================================================

export interface BackupData {
  properties?: Property[];
  bookings?: Booking[];
  expenses?: Expense[];
  recurringExpenses?: RecurringExpense[];
  incomes?: Income[];
}

export interface RestoreResult {
  properties: number;
  bookings: number;
  expenses: number;
  recurringExpenses: number;
  incomes: number;
}

const iso = (ms: number | undefined) =>
  new Date(typeof ms === 'number' && ms > 0 ? ms : Date.now()).toISOString();

async function insertChunks(table: string, rows: Row[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase.from(table).insert(rows.slice(i, i + 500));
    if (error) throw new Error(`${table} 복원 실패: ${error.message}`);
  }
}

export async function restoreBackup(data: BackupData): Promise<RestoreResult> {
  const userId = await getUserId();
  const props = data.properties ?? [];
  const propIds = new Set(props.map((p) => p.id));
  // 숙소가 없는 예약은 FK 위반이므로 제외
  const bks = (data.bookings ?? []).filter((b) => propIds.has(b.propertyId));
  const keepProp = (id: string | null | undefined) =>
    id && propIds.has(id) ? id : null;
  const exps = data.expenses ?? [];
  const recs = data.recurringExpenses ?? [];
  const incs = data.incomes ?? [];

  await clearAll();
  // clearAll은 정기결제를 지우지 않으므로 별도로 정리
  await supabase
    .from('recurring_expenses')
    .delete()
    .neq('id', '00000000-0000-0000-0000-000000000000');

  await insertChunks(
    'properties',
    props.map((p) => ({
      id: p.id,
      user_id: userId,
      name: p.name,
      color: p.color,
      ical_url: p.icalUrl ?? null,
      created_at: iso(p.createdAt),
    })),
  );
  await insertChunks(
    'bookings',
    bks.map((b) => ({
      id: b.id,
      user_id: userId,
      property_id: b.propertyId,
      guest_name: b.guestName ?? '',
      country: b.country ?? '',
      platform: b.platform,
      guests: b.guests ?? 1,
      nights: b.nights ?? 0,
      check_in: b.checkIn,
      check_out: b.checkOut,
      revenue: b.revenue ?? 0,
      notes: b.notes ?? null,
      confirmation_code: b.confirmationCode ?? null,
      status: b.status ?? 'confirmed',
      created_at: iso(b.createdAt),
    })),
  );
  await insertChunks(
    'recurring_expenses',
    recs.map((r) => ({
      id: r.id,
      user_id: userId,
      property_id: keepProp(r.propertyId),
      category: r.category,
      amount: r.amount,
      day_of_month: r.dayOfMonth,
      notes: r.notes ?? null,
      active: r.active,
      start_month: r.startMonth ?? null,
      created_at: iso(r.createdAt),
    })),
  );
  await insertChunks(
    'expenses',
    exps.map((e) => ({
      id: e.id,
      user_id: userId,
      property_id: keepProp(e.propertyId),
      category: e.category,
      amount: e.amount,
      date: e.date,
      notes: e.notes ?? null,
      source_recurring_id: e.sourceRecurringId ?? null,
      source_year_month: e.sourceYearMonth ?? null,
      created_at: iso(e.createdAt),
    })),
  );
  await insertChunks(
    'incomes',
    incs.map((i) => ({
      id: i.id,
      user_id: userId,
      property_id: keepProp(i.propertyId),
      category: i.category,
      amount: i.amount,
      date: i.date,
      notes: i.notes ?? null,
      created_at: iso(i.createdAt),
    })),
  );

  await syncAll();
  return {
    properties: props.length,
    bookings: bks.length,
    expenses: exps.length,
    recurringExpenses: recs.length,
    incomes: incs.length,
  };
}

export async function clearAll(): Promise<void> {
  const [props, bks, exps] = await Promise.all([
    supabase
      .from('properties')
      .delete()
      .neq('id', '00000000-0000-0000-0000-000000000000'),
    supabase
      .from('bookings')
      .delete()
      .neq('id', '00000000-0000-0000-0000-000000000000'),
    supabase
      .from('expenses')
      .delete()
      .neq('id', '00000000-0000-0000-0000-000000000000'),
  ]);
  if (props.error) throw props.error;
  if (bks.error) throw bks.error;
  if (exps.error) throw exps.error;
  // incomes 테이블이 없을 수 있으므로 실패해도 무시
  await supabase
    .from('incomes')
    .delete()
    .neq('id', '00000000-0000-0000-0000-000000000000');
  await db.transaction(
    'rw',
    [db.properties, db.bookings, db.expenses, db.incomes],
    async () => {
      await db.properties.clear();
      await db.bookings.clear();
      await db.expenses.clear();
      await db.incomes.clear();
    },
  );
}

// =================================================================
// iCal sync
// =================================================================

export interface IcalSyncResult {
  added: number;
  skipped: number;
  errors: string[];
}

function platformFromUrl(url: string): Platform {
  try {
    const u = new URL(url);
    const h = u.host.toLowerCase();
    if (h.includes('airbnb')) return 'airbnb';
    if (h.includes('booking.com')) return 'booking';
    if (h.includes('agoda')) return 'agoda';
    if (h.includes('vrbo')) return 'vrbo';
    if (h.includes('wehome')) return 'wehome';
    if (h.includes('mrmention')) return 'mrmention';
    if (h.includes('expedia')) return 'expedia';
  } catch {
    /* ignore */
  }
  return 'other';
}

function parseIcalUrls(input: string | undefined | null): string[] {
  if (!input) return [];
  return input
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && /^https?:\/\//.test(s));
}

async function syncIcalForUrl(
  property: Property,
  url: string,
  result: IcalSyncResult,
): Promise<void> {
  const platform = platformFromUrl(url);

  const { data, error } = await supabase.functions.invoke('ical-fetch', {
    body: { url },
  });
  if (error) {
    result.errors.push(`${platform}: ${error.message}`);
    return;
  }
  const ics = (data as { ics?: string })?.ics;
  if (!ics) {
    result.errors.push(`${platform}: 빈 응답`);
    return;
  }

  const allEvents = parseICS(ics);

  // 플랫폼별 후처리
  // - Booking: 모든 이벤트 = 예약 (호스트 보호 정책상 'CLOSED - Not available'로만 표시됨)
  // - 미스터멘션: 'Reserved/Booked' 키워드 있는 것만 예약, 외는 무시 (시스템 더미 메일 제외)
  // - 그 외: parser 분류 그대로
  let reservationEvents: typeof allEvents;
  let blockedEvents: typeof allEvents;
  if (platform === 'booking') {
    reservationEvents = allEvents;
    blockedEvents = [];
  } else if (platform === 'mrmention') {
    reservationEvents = allEvents.filter((ev) =>
      /reserved|booked|booking/i.test(ev.summary),
    );
    blockedEvents = [];
  } else {
    reservationEvents = allEvents.filter((ev) => ev.isReservation);
    blockedEvents = allEvents.filter((ev) => !ev.isReservation);
  }

  const userId = await getUserId();

  // 기존 confirmation_code 가져오기
  const existingRes = await supabase
    .from('bookings')
    .select('confirmation_code')
    .eq('property_id', property.id)
    .not('confirmation_code', 'is', null);
  const existingCodes = new Set(
    (existingRes.data ?? [])
      .map((r) => r.confirmation_code as string | null)
      .filter((c): c is string => !!c),
  );

  // 1. Reservations: confirmation code 추출 실패 시 UID로 fallback
  const toInsert: Record<string, unknown>[] = [];
  for (const ev of reservationEvents) {
    const code = ev.confirmationCode ?? (ev.uid ? `${platform.toUpperCase()}-${ev.uid.slice(0, 24)}` : undefined);
    if (!code) {
      result.skipped++;
      continue;
    }
    if (existingCodes.has(code)) {
      result.skipped++;
      continue;
    }
    toInsert.push({
      user_id: userId,
      property_id: property.id,
      guest_name: ev.confirmationCode ?? code,
      country: '',
      platform,
      guests: 1,
      nights: diffDays(ev.start, ev.end),
      check_in: ev.start,
      check_out: ev.end,
      revenue: 0,
      confirmation_code: code,
      status: 'pending',
    });
  }
  if (toInsert.length) {
    const ins = await supabase.from('bookings').insert(toInsert);
    if (ins.error) {
      result.errors.push(`${platform} ins: ${ins.error.message}`);
    } else {
      result.added += toInsert.length;
    }
  }

  // 2. Blocked periods (해당 플랫폼 것만 삭제 후 재추가)
  await supabase
    .from('bookings')
    .delete()
    .eq('property_id', property.id)
    .eq('platform', platform)
    .eq('status', 'blocked');

  const blockedToInsert: Record<string, unknown>[] = [];
  for (const ev of blockedEvents) {
    const uid = ev.uid ? ev.uid.slice(0, 24) : `${ev.start}-${ev.end}`;
    blockedToInsert.push({
      user_id: userId,
      property_id: property.id,
      guest_name: '차단',
      country: 'KR',
      platform,
      guests: 0,
      nights: diffDays(ev.start, ev.end),
      check_in: ev.start,
      check_out: ev.end,
      revenue: 0,
      confirmation_code: `BLOCK-${platform.toUpperCase()}-${uid}`,
      status: 'blocked',
    });
  }
  if (blockedToInsert.length) {
    const ins = await supabase.from('bookings').insert(blockedToInsert);
    if (ins.error)
      result.errors.push(`${platform} block: ${ins.error.message}`);
  }
}

export async function syncIcalForProperty(
  property: Property,
): Promise<IcalSyncResult> {
  const result: IcalSyncResult = { added: 0, skipped: 0, errors: [] };
  const urls = parseIcalUrls(property.icalUrl);
  if (urls.length === 0) return result;

  for (const url of urls) {
    try {
      await syncIcalForUrl(property, url, result);
    } catch (e) {
      result.errors.push(
        e instanceof Error ? e.message : 'unknown',
      );
    }
  }

  await syncAll();
  return result;
}

export async function syncAllIcals(
  properties: Property[],
): Promise<IcalSyncResult> {
  const total: IcalSyncResult = { added: 0, skipped: 0, errors: [] };
  for (const p of properties) {
    if (!p.icalUrl) continue;
    const r = await syncIcalForProperty(p);
    total.added += r.added;
    total.skipped += r.skipped;
    total.errors.push(...r.errors);
  }
  return total;
}

// =================================================================
// Recurring expenses
// =================================================================

export async function addRecurringExpense(
  input: Omit<RecurringExpense, 'id' | 'createdAt'>,
): Promise<RecurringExpense> {
  const userId = await getUserId();
  const { data, error } = await supabase
    .from('recurring_expenses')
    .insert({
      user_id: userId,
      property_id: input.propertyId,
      category: input.category,
      amount: input.amount,
      day_of_month: input.dayOfMonth,
      notes: input.notes ?? null,
      active: input.active,
      start_month: input.startMonth ?? null,
    })
    .select()
    .single();
  if (error) throw error;
  const rec = rowToRecurring(data);
  await db.recurring_expenses.put(rec);
  return rec;
}

export async function updateRecurringExpense(
  id: string,
  input: Partial<Omit<RecurringExpense, 'id' | 'createdAt'>>,
): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (input.propertyId !== undefined) patch.property_id = input.propertyId;
  if (input.category !== undefined) patch.category = input.category;
  if (input.amount !== undefined) patch.amount = input.amount;
  if (input.dayOfMonth !== undefined) patch.day_of_month = input.dayOfMonth;
  if (input.notes !== undefined) patch.notes = input.notes ?? null;
  if (input.active !== undefined) patch.active = input.active;
  if (input.startMonth !== undefined)
    patch.start_month = input.startMonth ?? null;

  const { data, error } = await supabase
    .from('recurring_expenses')
    .update(patch)
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  await db.recurring_expenses.put(rowToRecurring(data));
}

export async function deleteRecurringExpense(id: string): Promise<void> {
  const { error } = await supabase
    .from('recurring_expenses')
    .delete()
    .eq('id', id);
  if (error) throw error;
  await db.recurring_expenses.delete(id);
}

interface RecurringSyncResult {
  added: number;
  skipped: number;
  errors: string[];
}

function daysInMonthLocal(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function todayLocalYmd(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * 모든 active 정기결제에 대해 누락된 월의 expenses 자동 추가.
 * - 결제 예정일(day_of_month)이 오늘 이전인 월만 처리
 * - source_recurring_id + source_year_month unique index가 중복 방지
 * - 첫 적용 월(start_month)부터 현재 월까지 쭉 처리
 */
export async function applyRecurringExpenses(
  force = false,
): Promise<RecurringSyncResult> {
  const result: RecurringSyncResult = { added: 0, skipped: 0, errors: [] };
  const userId = await getUserId();

  const { data: recs, error } = await supabase
    .from('recurring_expenses')
    .select('*')
    .eq('active', true);
  if (error) {
    result.errors.push(error.message);
    return result;
  }
  if (!recs || recs.length === 0) return result;

  const today = todayLocalYmd();
  const now = new Date();
  const thisYear = now.getFullYear();
  const thisMonth = now.getMonth() + 1;

  for (const r of recs) {
    try {
      // start month 결정
      let cy: number;
      let cm: number;
      if (r.start_month) {
        const [sy, sm] = String(r.start_month).split('-').map(Number);
        cy = sy;
        cm = sm;
      } else {
        const created = new Date(r.created_at);
        cy = created.getFullYear();
        cm = created.getMonth() + 1;
      }

      while (cy < thisYear || (cy === thisYear && cm <= thisMonth)) {
        const ym = `${cy}-${String(cm).padStart(2, '0')}`;
        const dayMax = daysInMonthLocal(cy, cm);
        const day = Math.min(Number(r.day_of_month), dayMax);
        const dueDate = `${ym}-${String(day).padStart(2, '0')}`;

        // force=true면 미래 결제일도 강제 추가 (이번 달까지)
        if (force || dueDate <= today) {
          const ins = await supabase.from('expenses').insert({
            user_id: userId,
            property_id: r.property_id,
            category: r.category,
            amount: r.amount,
            date: dueDate,
            notes: r.notes ?? null,
            source_recurring_id: r.id,
            source_year_month: ym,
          });
          if (ins.error) {
            if (
              ins.error.code === '23505' ||
              /duplicate/i.test(ins.error.message)
            ) {
              result.skipped++;
            } else {
              result.errors.push(`${r.category} ${ym}: ${ins.error.message}`);
            }
          } else {
            result.added++;
          }
        }

        if (cm === 12) {
          cy++;
          cm = 1;
        } else {
          cm++;
        }
      }
    } catch (e) {
      result.errors.push(
        `${r.category}: ${e instanceof Error ? e.message : 'unknown'}`,
      );
    }
  }

  if (result.added > 0) await syncAll();
  return result;
}

// =================================================================
// Airbnb 수익 CSV import
// =================================================================

export interface ParsedAirbnbRow {
  date: string;
  confirmationCode?: string;
  guestName: string;
  listing: string;
  nights: number;
  amount: number;
  type: string;
}

export interface AirbnbCsvImportResult {
  total: number;
  matched: number;
  inserted: number;
  skipped: number;
  errors: string[];
}

function findHeaderKey(
  headers: string[],
  ...needles: string[]
): string | undefined {
  return headers.find((h) =>
    needles.some((n) => h.toLowerCase().includes(n.toLowerCase())),
  );
}

export function parseAirbnbCsvRows(
  rows: Record<string, string>[],
): ParsedAirbnbRow[] {
  if (rows.length === 0) return [];
  const headers = Object.keys(rows[0]);

  const dateKey = findHeaderKey(headers, 'start date', '시작일', '체크인', '예약된 날짜');
  const typeKey = findHeaderKey(headers, 'type', '유형');
  const codeKey = findHeaderKey(headers, 'confirmation code', '확인 번호', '확인번호');
  const guestKey = findHeaderKey(headers, 'guest', '게스트');
  const listingKey = findHeaderKey(headers, 'listing', '숙소');
  const nightsKey = findHeaderKey(headers, 'nights', '박수');
  const amountKey = findHeaderKey(
    headers,
    'paid out',
    'amount',
    'earnings',
    'gross earnings',
    '지급액',
    '수입',
    '총액',
    '금액',
  );

  const parsed: ParsedAirbnbRow[] = [];
  for (const r of rows) {
    const type = typeKey ? r[typeKey] : '';
    if (typeKey && type && !/reservation|예약/i.test(type)) continue;

    const dateRaw = dateKey ? r[dateKey] : '';
    const date = normalizeDate(dateRaw);
    if (!date) continue;

    const amountStr = amountKey ? r[amountKey] : '0';
    const amount = parseAmountFromCsv(amountStr);

    parsed.push({
      date,
      confirmationCode: codeKey ? r[codeKey].trim() || undefined : undefined,
      guestName: guestKey ? r[guestKey].trim() : '',
      listing: listingKey ? r[listingKey].trim() : '',
      nights: nightsKey ? Number(r[nightsKey]) || 0 : 0,
      amount,
      type,
    });
  }
  return parsed;
}

function normalizeDate(s: string): string {
  if (!s) return '';
  // YYYY-MM-DD
  let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  // MM/DD/YYYY
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  // YYYY/MM/DD
  m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return '';
}

function parseAmountFromCsv(s: string): number {
  if (!s) return 0;
  const cleaned = s.replace(/[^\d.-]/g, '');
  const n = Number(cleaned);
  return isNaN(n) ? 0 : Math.round(n);
}

export async function importAirbnbCsv(
  parsed: ParsedAirbnbRow[],
  listingMap: Record<string, string>, // listing name → propertyId
): Promise<AirbnbCsvImportResult> {
  const result: AirbnbCsvImportResult = {
    total: parsed.length,
    matched: 0,
    inserted: 0,
    skipped: 0,
    errors: [],
  };
  const userId = await getUserId();

  for (const row of parsed) {
    try {
      const propertyId = listingMap[row.listing];
      if (!propertyId) {
        result.skipped++;
        continue;
      }

      // 기존 confirmation code 매칭 시도
      if (row.confirmationCode) {
        const existing = await supabase
          .from('bookings')
          .select('id, status')
          .eq('confirmation_code', row.confirmationCode)
          .maybeSingle();

        if (existing.data) {
          // 매출 + 게스트명 update + status confirmed
          const upd = await supabase
            .from('bookings')
            .update({
              guest_name: row.guestName || existing.data.id,
              revenue: row.amount,
              status: 'confirmed',
            })
            .eq('id', existing.data.id);
          if (upd.error) throw upd.error;
          result.matched++;
          continue;
        }
      }

      // 매칭 실패 → 새로 insert
      const checkOut = new Date(row.date);
      checkOut.setDate(checkOut.getDate() + row.nights);
      const checkOutStr = checkOut.toISOString().slice(0, 10);

      const ins = await supabase.from('bookings').insert({
        user_id: userId,
        property_id: propertyId,
        guest_name: row.guestName || row.confirmationCode || '게스트',
        country: 'KR',
        platform: 'airbnb',
        guests: 1,
        nights: row.nights,
        check_in: row.date,
        check_out: checkOutStr,
        revenue: row.amount,
        confirmation_code: row.confirmationCode ?? null,
        status: 'confirmed',
      });
      if (ins.error) throw ins.error;
      result.inserted++;
    } catch (e) {
      result.errors.push(
        `${row.guestName || row.confirmationCode || row.date}: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
  }

  await syncAll();
  return result;
}
