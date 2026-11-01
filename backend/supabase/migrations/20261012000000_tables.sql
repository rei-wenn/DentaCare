-- =====================================================================
-- DentaCare Clinic - schema (base tables + types)
-- Flow: Welcome -> (Login | Sign up) -> Book appointment -> Confirm -> Home
--       About -> Dentists -> availability check -> (book | refer to other dentist)
--       Welcome -> Admin dashboard (role = admin)
-- Idempotent: safe to re-run on a database that already has these objects
-- (needed for `supabase db push --include-all` after renames/repairs).
-- =====================================================================

create extension if not exists btree_gist with schema extensions;

-- ---------- enums (create only if missing) ----------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'user_role') then
    create type public.user_role as enum ('patient', 'admin');
  end if;
end
$$;

do $$
begin
  if not exists (select 1 from pg_type where typname = 'appointment_status') then
    create type public.appointment_status as enum ('pending', 'confirmed', 'cancelled', 'completed', 'no_show');
  end if;
end
$$;

-- ---------- profiles (1 row per auth user: Google or email/password) ----------
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  full_name   text not null default '',
  email       text,
  phone       text,
  avatar_url  text,
  role        public.user_role not null default 'patient',
  created_at  timestamptz not null default now()
);

-- ---------- clinic info (Home / About / Contact pages) ----------
create table if not exists public.clinic_info (
  id               int primary key default 1 check (id = 1),   -- single row
  name             text not null,
  tagline          text,
  intro            text,
  background       text,
  mission          text,
  vision           text,
  "values"         text,
  why_choose_us    jsonb not null default '[]'::jsonb,
  how_it_works     jsonb not null default '[]'::jsonb,
  address          text,
  phone            text,
  email            text,
  clinic_hours     jsonb not null default '[]'::jsonb,
  map_lat          double precision,
  map_lng          double precision,
  logo_url         text
);

-- ---------- services ----------
create table if not exists public.services (
  id                uuid primary key default gen_random_uuid(),
  name              text not null,
  description       text,
  duration_minutes  int  not null default 30 check (duration_minutes > 0),
  price             numeric(10,2),
  is_featured       boolean not null default false,
  is_active         boolean not null default true,
  created_at        timestamptz not null default now()
);

-- ---------- dentists (Dentist 1, Dentist 2, ...) ----------
create table if not exists public.dentists (
  id              uuid primary key default gen_random_uuid(),
  full_name       text not null,
  specialization  text,
  bio             text,
  photo_url       text,
  is_active       boolean not null default true,
  created_at      timestamptz not null default now()
);

-- weekly working hours (clinic local time). day_of_week: 0 = Sunday ... 6 = Saturday
create table if not exists public.dentist_schedules (
  id           uuid primary key default gen_random_uuid(),
  dentist_id   uuid not null references public.dentists(id) on delete cascade,
  day_of_week  int  not null check (day_of_week between 0 and 6),
  start_time   time not null,
  end_time     time not null,
  is_active    boolean not null default true,
  check (end_time > start_time)
);

-- leave / days off
create table if not exists public.dentist_time_off (
  id          uuid primary key default gen_random_uuid(),
  dentist_id  uuid not null references public.dentists(id) on delete cascade,
  starts_at   timestamptz not null,
  ends_at     timestamptz not null,
  reason      text,
  check (ends_at > starts_at)
);

-- ---------- appointments ----------
create table if not exists public.appointments (
  id                        uuid primary key default gen_random_uuid(),
  patient_id                uuid not null references public.profiles(id) on delete cascade,
  dentist_id                uuid not null references public.dentists(id),
  service_id                uuid not null references public.services(id),
  starts_at                 timestamptz not null,
  ends_at                   timestamptz not null,
  status                    public.appointment_status not null default 'pending',
  notes                     text,
  referred_from_dentist_id  uuid references public.dentists(id),  -- the "Refer to..." step
  created_at                timestamptz not null default now(),
  confirmed_at              timestamptz,
  check (ends_at > starts_at)
);

-- a dentist can never have two active appointments that overlap (prevents double booking)
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'no_double_booking') then
    alter table public.appointments
      add constraint no_double_booking exclude using gist (
        dentist_id with =,
        tstzrange(starts_at, ends_at) with &&
      ) where (status in ('pending', 'confirmed'));
  end if;
exception
  -- The live appointment_status enum may be missing labels (repair it with
  -- the SQL in README troubleshooting, then re-run). Anything else here is
  -- unexpected, so surface it instead of swallowing it.
  when invalid_text_representation then
    raise notice 'Skipped no_double_booking: appointment_status enum needs repair first.';
end
$$;

-- Indexes are created only when their columns exist, so an older or
-- hand-edited live table never aborts the push. Any missing canonical
-- column is added afterwards by 20261017000001_appointments_reconcile.sql.
do $$
declare
  has_appt_times boolean;
  has_appt_status boolean;
  has_sched_cols boolean;
  has_off_cols boolean;
begin
  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'appointments'
      and column_name in ('starts_at', 'ends_at')
    having count(*) = 2
  ) into has_appt_times;
  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'appointments' and column_name = 'status'
  ) into has_appt_status;
  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'dentist_schedules'
      and column_name in ('dentist_id', 'day_of_week')
    having count(*) = 2
  ) into has_sched_cols;
  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'dentist_time_off'
      and column_name in ('dentist_id', 'starts_at')
    having count(*) = 2
  ) into has_off_cols;

  if has_appt_times then
    create index if not exists appointments_patient_idx on public.appointments(patient_id, starts_at desc);
    create index if not exists appointments_dentist_idx on public.appointments(dentist_id, starts_at);
  else
    raise notice 'Skipped appointments time indexes: starts_at/ends_at missing (see reconciliation migration).';
  end if;

  if has_appt_status then
    create index if not exists appointments_status_idx on public.appointments(status);
  end if;

  if has_sched_cols then
    create index if not exists schedules_dentist_idx on public.dentist_schedules(dentist_id, day_of_week);
  end if;

  if has_off_cols then
    create index if not exists time_off_dentist_idx on public.dentist_time_off(dentist_id, starts_at);
  end if;
end
$$;
