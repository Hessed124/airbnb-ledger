-- 예약 외 수입 (계좌 입금, 환급금 등)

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

alter table incomes enable row level security;

drop policy if exists "own_incomes" on incomes;
create policy "own_incomes" on incomes for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

alter publication supabase_realtime add table incomes;

notify pgrst, 'reload schema';
