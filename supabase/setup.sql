-- =================================================================
-- airbnb-ledger: 새 Supabase 프로젝트 전체 스키마 (한 번에 실행)
-- 001(기본 테이블) + 002(iCal) + 003(Gmail) + 004(정기결제) + 005(기타 수입)
-- Supabase 대시보드 → SQL Editor → 붙여넣고 Run
-- 여러 번 실행해도 안전하도록 if not exists 로 작성
-- =================================================================

-- ---------- 숙소 ----------
create table if not exists properties (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  color text not null default '#C45A3A',
  ical_url text,
  created_at timestamptz default now()
);

-- ---------- 예약 ----------
create table if not exists bookings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  property_id uuid not null references properties(id) on delete cascade,
  guest_name text not null default '',
  country text not null default '',
  platform text not null default 'other',
  guests int not null default 1,
  nights int not null default 0,
  check_in date not null,
  check_out date not null,
  revenue bigint not null default 0,
  notes text,
  confirmation_code text,
  status text not null default 'confirmed', -- confirmed | pending | blocked
  created_at timestamptz default now()
);

create index if not exists bookings_user_checkin on bookings(user_id, check_in);

-- 같은 사용자 내 confirmation_code 중복 방지 (iCal 재동기화 시 업서트 키)
create unique index if not exists bookings_user_code_idx
  on bookings(user_id, confirmation_code)
  where confirmation_code is not null;

-- ---------- 정기 결제 ----------
create table if not exists recurring_expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  property_id uuid references properties(id) on delete cascade,
  category text not null,
  amount bigint not null,
  day_of_month int not null check (day_of_month between 1 and 31),
  notes text,
  active boolean not null default true,
  start_month text, -- 'YYYY-MM' (null이면 즉시)
  created_at timestamptz default now()
);

-- ---------- 비용 ----------
create table if not exists expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  property_id uuid references properties(id) on delete cascade, -- null = 공통
  category text not null,
  amount bigint not null,
  date date not null,
  notes text,
  source_recurring_id uuid,
  source_year_month text,
  created_at timestamptz default now()
);

create index if not exists expenses_user_date on expenses(user_id, date);

-- (recurring_id, year_month) 한 쌍은 한 번만 — 중복 자동 추가 방지
create unique index if not exists expenses_recurring_unique
  on expenses(source_recurring_id, source_year_month)
  where source_recurring_id is not null;

-- ---------- 기타 수입 (계좌 입금, 환급금 등) ----------
create table if not exists incomes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  property_id uuid references properties(id) on delete set null,
  category text not null,
  amount bigint not null,
  date date not null,
  notes text,
  created_at timestamptz default now()
);

create index if not exists incomes_user_date on incomes(user_id, date);

-- ---------- Gmail 연동 ----------
create table if not exists user_google_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  access_token text not null,
  refresh_token text,
  expires_at timestamptz,
  scopes text,
  email text,
  updated_at timestamptz default now()
);

create table if not exists gmail_sync_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  last_sync_at timestamptz,
  last_processed_at timestamptz,
  total_processed int default 0,
  last_error text
);

create table if not exists gmail_processed_messages (
  user_id uuid not null references auth.users(id) on delete cascade,
  message_id text not null,
  processed_at timestamptz default now(),
  result_kind text, -- 'reservation' | 'cancellation' | 'payout' | 'unmatched'
  primary key (user_id, message_id)
);

-- ---------- RLS: 본인 데이터만 ----------
alter table properties enable row level security;
alter table bookings enable row level security;
alter table recurring_expenses enable row level security;
alter table expenses enable row level security;
alter table incomes enable row level security;
alter table user_google_tokens enable row level security;
alter table gmail_sync_state enable row level security;
alter table gmail_processed_messages enable row level security;

drop policy if exists "own_properties" on properties;
create policy "own_properties" on properties for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own_bookings" on bookings;
create policy "own_bookings" on bookings for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own_recurring" on recurring_expenses;
create policy "own_recurring" on recurring_expenses for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own_expenses" on expenses;
create policy "own_expenses" on expenses for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own_incomes" on incomes;
create policy "own_incomes" on incomes for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own_tokens" on user_google_tokens;
create policy "own_tokens" on user_google_tokens for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own_state" on gmail_sync_state;
create policy "own_state" on gmail_sync_state for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own_msgs" on gmail_processed_messages;
create policy "own_msgs" on gmail_processed_messages for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------- 테이블 권한 ----------
-- 최근 Supabase 프로젝트는 새 테이블을 Data API 에 자동 노출하지 않으므로 명시적으로 부여.
-- 로그인한 사용자(authenticated)만 접근, 실제 행 단위 제한은 위 RLS 정책이 담당.
grant usage on schema public to authenticated;
grant select, insert, update, delete on
  properties, bookings, recurring_expenses, expenses, incomes,
  user_google_tokens, gmail_sync_state, gmail_processed_messages
  to authenticated;

-- ---------- Realtime (다른 기기 변경 즉시 반영) ----------
do $$
declare t text;
begin
  foreach t in array array['properties','bookings','expenses','recurring_expenses','incomes']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
