-- OJT DTR — Supabase schema
-- Run this once in Supabase: Dashboard → SQL Editor → New query → paste → Run.
-- Every table is protected by Row Level Security: a signed-in user can only
-- read and change their own rows. Safe to run again.

-- ---------------------------------------------------------------
-- Profile & settings (one row per user)
-- ---------------------------------------------------------------
create table if not exists public.profiles (
  user_id        uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  name           text not null,
  school         text,
  course         text,
  company        text not null,
  supervisor     text,
  start_date     date not null,
  required_hours numeric(7,2) not null default 486 check (required_hours > 0),
  hours_per_day  numeric(4,2) not null default 8   check (hours_per_day > 0 and hours_per_day <= 24),
  days_per_week  smallint     not null default 5   check (days_per_week between 1 and 7),
  lunch_default  numeric(4,2) not null default 1   check (lunch_default >= 0),
  created_at     timestamptz  not null default now(),
  updated_at     timestamptz  not null default now()
);

-- ---------------------------------------------------------------
-- Daily time records
-- Hours are worked out by the database: (time out − time in) − lunch.
-- ---------------------------------------------------------------
create table if not exists public.entries (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date       date not null,
  time_in    time not null,
  time_out   time not null,
  lunch      numeric(4,2) not null default 0 check (lunch >= 0),
  hours      numeric(5,2) generated always as
               (round((extract(epoch from (time_out - time_in)) / 3600.0 - lunch)::numeric, 2)) stored,
  created_at timestamptz not null default now(),
  constraint time_out_after_in check (time_out > time_in),
  constraint lunch_shorter_than_day check (extract(epoch from (time_out - time_in)) / 3600.0 > lunch)
);
create index if not exists entries_user_date_idx on public.entries (user_id, date);

-- ---------------------------------------------------------------
-- Holidays (skipped by the finish-date estimate)
-- ---------------------------------------------------------------
create table if not exists public.holidays (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date       date not null,
  name       text not null,
  created_at timestamptz not null default now()
);
create index if not exists holidays_user_date_idx on public.holidays (user_id, date);

-- ---------------------------------------------------------------
-- Keep updated_at current on profile changes
-- ---------------------------------------------------------------
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------
-- Row Level Security: each user sees and edits only their own data
-- ---------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.entries  enable row level security;
alter table public.holidays enable row level security;

drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "own entries" on public.entries;
create policy "own entries" on public.entries
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "own holidays" on public.holidays;
create policy "own holidays" on public.holidays
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Signed-out visitors get nothing.
revoke all on public.profiles, public.entries, public.holidays from anon;
grant select, insert, update, delete on public.profiles, public.entries, public.holidays to authenticated;
