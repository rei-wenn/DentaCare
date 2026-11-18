-- =====================================================================
-- Restore protections that exist in the migration files but never landed
-- on the live database:
--   * RLS policies for inventory, inventory_logs, billing, payments,
--     medical_records and the dentist owner-update policy
--     (from 20261013000001_new_tables_rls.sql).
--   * no_double_booking exclusion and ends_at > starts_at check on
--     appointments (from 20261012000000_tables.sql).
--   * trg_touch_inventory (from 20261013000000_sync_full_schema.sql).
--   * profiles rows for auth users created before the sign-up trigger.
--   * anon has no business reading or writing these clinical/billing rows.
-- Idempotent: safe to re-run.
-- Run: supabase db push (or paste in Dashboard > SQL Editor)
-- =====================================================================

-- ---------- 1. RLS on the clinical / billing tables ----------
alter table public.inventory       enable row level security;
alter table public.inventory_logs  enable row level security;
alter table public.billing         enable row level security;
alter table public.payments        enable row level security;
alter table public.medical_records enable row level security;

-- inventory: any signed-in user can read (the dashboard needs it), admin writes
drop policy if exists "inventory: authenticated read" on public.inventory;
create policy "inventory: authenticated read" on public.inventory
  for select to authenticated using (true);

drop policy if exists "inventory: admin write" on public.inventory;
create policy "inventory: admin write" on public.inventory
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- inventory_logs: admin only
drop policy if exists "inventory_logs: admin all" on public.inventory_logs;
create policy "inventory_logs: admin all" on public.inventory_logs
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- billing: patients read their own bills, admin all
drop policy if exists "billing: patient read own" on public.billing;
create policy "billing: patient read own" on public.billing
  for select to authenticated using (patient_id = auth.uid());

drop policy if exists "billing: admin all" on public.billing;
create policy "billing: admin all" on public.billing
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- payments: patients read payments for their own bills, admin all
drop policy if exists "payments: patient read own" on public.payments;
create policy "payments: patient read own" on public.payments
  for select to authenticated using (
    exists (
      select 1 from public.billing b
      where b.id = payments.billing_id and b.patient_id = auth.uid()
    )
  );

drop policy if exists "payments: admin all" on public.payments;
create policy "payments: admin all" on public.payments
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- medical_records: patient reads own, linked dentist reads own patients, admin all
drop policy if exists "medical_records: patient read own" on public.medical_records;
create policy "medical_records: patient read own" on public.medical_records
  for select to authenticated using (patient_id = auth.uid());

drop policy if exists "medical_records: dentist read own patients" on public.medical_records;
create policy "medical_records: dentist read own patients" on public.medical_records
  for select to authenticated using (
    dentist_id in (select d.id from public.dentists d where d.profile_id = auth.uid())
  );

drop policy if exists "medical_records: admin all" on public.medical_records;
create policy "medical_records: admin all" on public.medical_records
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- a dentist linked to a login can update their own row (photo/bio), admin full
drop policy if exists "dentists: owner update own row" on public.dentists;
create policy "dentists: owner update own row" on public.dentists
  for update to authenticated
  using (profile_id = auth.uid())
  with check (profile_id = auth.uid());

-- ---------- 2. appointment integrity ----------
-- ends_at must be after starts_at. NOT VALID first so an old bad row can
-- never block the deploy; the follow-up VALIDATE reports it as a notice.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'appointments_time_order'
      and conrelid = 'public.appointments'::regclass
  ) then
    alter table public.appointments
      add constraint appointments_time_order check (ends_at > starts_at) not valid;
  end if;

  begin
    alter table public.appointments validate constraint appointments_time_order;
  exception
    when check_violation then
      raise notice 'appointments_time_order left NOT VALID: an existing row has ends_at <= starts_at.';
  end;
end
$$;

-- A dentist cannot have two active appointments that overlap.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'no_double_booking'
      and conrelid = 'public.appointments'::regclass
  ) then
    alter table public.appointments
      add constraint no_double_booking exclude using gist (
        dentist_id with =,
        tstzrange(starts_at, ends_at) with &&
      ) where (status in ('pending', 'confirmed'));
  end if;
end
$$;

-- ---------- 3. keep inventory.last_updated fresh ----------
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

-- ---------- 4. profiles for auth users created before the trigger ----------
-- An account without a profile cannot choose a username or book, so it is
-- stuck. Recreate the rows handle_new_user() would have written.
insert into public.profiles (id, full_name, email, avatar_url)
select
  u.id,
  coalesce(
    nullif(u.raw_user_meta_data->>'full_name', ''),
    nullif(u.raw_user_meta_data->>'name', ''),
    ''
  ),
  u.email,
  u.raw_user_meta_data->>'avatar_url'
from auth.users u
left join public.profiles p on p.id = u.id
where p.id is null
on conflict (id) do nothing;

-- ---------- 5. anon has no access to clinical / billing rows ----------
revoke select, insert, update, delete on public.inventory       from anon;
revoke select, insert, update, delete on public.inventory_logs  from anon;
revoke select, insert, update, delete on public.billing         from anon;
revoke select, insert, update, delete on public.payments        from anon;
revoke select, insert, update, delete on public.medical_records from anon;
