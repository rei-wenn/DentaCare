-- =====================================================================
-- DentaCare: sync live Supabase schema (user-provided) with backend repo
-- Idempotent: safe to run on a DB that already has these tables/columns.
-- Adds what Tables.sql was missing:
--   * dentists.profile_id
--   * appointments.walk_in_name, appointments.type, patient_id nullable (walk-ins)
--   * inventory, inventory_logs, billing, payments, medical_records
--   * billing_status / inventory_action enums (only if they don't exist)
-- Run: supabase db push  (or paste in Dashboard > SQL Editor)
-- =====================================================================

-- gen_random_uuid() needs pgcrypto on self-hosted; preinstalled on Supabase cloud.
create extension if not exists "pgcrypto" with schema extensions;

-- ---------- enums (create only if missing) ----------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'billing_status') then
    create type public.billing_status as enum ('unpaid', 'partial', 'paid', 'cancelled');
  end if;
end
$$;

do $$
begin
  if not exists (select 1 from pg_type where typname = 'inventory_action') then
    -- quantity_changed sign gives direction; action records *why* it changed
    create type public.inventory_action as enum ('stock_in', 'stock_out', 'adjustment', 'expired', 'waste', 'restock');
  end if;
end
$$;

-- ---------- dentists.profile_id (link dentist row to a login profile) ----------
alter table public.dentists
  add column if not exists profile_id uuid references public.profiles(id) on delete set null;

-- ---------- appointments: walk-in support ----------
-- live schema allows patient_id NULL for walk-ins (repo version was NOT NULL)
do $$
begin
  -- drop NOT NULL only if it is still set
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'appointments'
      and column_name = 'patient_id' and is_nullable = 'NO'
  ) then
    alter table public.appointments alter column patient_id drop not null;
  end if;
end
$$;

alter table public.appointments
  add column if not exists walk_in_name text;

alter table public.appointments
  add column if not exists type text default 'online';

-- enforce type IN ('online','walk-in') only if the check is not already there
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'appointments_type_check'
  ) then
    alter table public.appointments
      add constraint appointments_type_check check (type in ('online', 'walk-in'));
  end if;
end
$$;

-- ---------- inventory ----------
create table if not exists public.inventory (
  id            uuid primary key default gen_random_uuid(),
  item_name     text not null unique,
  quantity      int not null default 0,
  unit          text,
  expiry_date   date,
  last_updated  timestamptz default now()
);

-- ---------- inventory_logs ----------
-- NOTE: live schema shows action as a custom type but does not name it.
-- We use public.inventory_action when it exists (created above).
-- If your live DB already has this table with a different enum name,
-- this block is skipped entirely (IF NOT EXISTS), so nothing breaks.
create table if not exists public.inventory_logs (
  id                uuid primary key default gen_random_uuid(),
  item_id           uuid not null references public.inventory(id) on delete cascade,
  user_id           uuid not null references public.profiles(id),
  quantity_changed  int not null,
  action            public.inventory_action not null,
  notes             text,
  created_at        timestamptz default now()
);

-- ---------- billing ----------
create table if not exists public.billing (
  id              uuid primary key default gen_random_uuid(),
  patient_id      uuid references public.profiles(id) on delete set null,
  appointment_id  uuid references public.appointments(id) on delete set null,
  description     text not null,
  total_amount    numeric(10,2) not null,
  amount_paid     numeric(10,2) default 0.00,
  balance         numeric(10,2) not null,
  status          public.billing_status default 'unpaid',
  created_at      timestamptz default now()
);

-- ---------- payments ----------
create table if not exists public.payments (
  id                uuid primary key default gen_random_uuid(),
  billing_id        uuid references public.billing(id) on delete cascade,
  amount            numeric(10,2) not null,
  payment_method    text,
  reference_number  text,
  created_at        timestamptz default now()
);

-- ---------- medical_records ----------
create table if not exists public.medical_records (
  id          uuid primary key default gen_random_uuid(),
  patient_id  uuid references public.profiles(id) on delete cascade,
  dentist_id  uuid references public.dentists(id) on delete set null,
  diagnosis   text not null,
  treatment   text not null,
  notes       text,
  record_date timestamptz default now()
);

-- ---------- helpful indexes (only if missing) ----------
create index if not exists inventory_logs_item_idx   on public.inventory_logs(item_id);
create index if not exists inventory_logs_user_idx   on public.inventory_logs(user_id);
create index if not exists billing_patient_idx      on public.billing(patient_id);
create index if not exists billing_appointment_idx  on public.billing(appointment_id);
create index if not exists payments_billing_idx     on public.payments(billing_id);
create index if not exists records_patient_idx      on public.medical_records(patient_id);
create index if not exists records_dentist_idx      on public.medical_records(dentist_id);
create index if not exists dentists_profile_idx     on public.dentists(profile_id);

-- keep inventory.last_updated fresh on updates
create or replace function public.touch_inventory_updated()
returns trigger language plpgsql set search_path = public as $$
begin
  new.last_updated := now();
  return new;
end;
$$;

drop trigger if exists trg_touch_inventory on public.inventory;
create trigger trg_touch_inventory
  before update on public.inventory
  for each row execute function public.touch_inventory_updated();
