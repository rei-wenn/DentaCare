-- =====================================================================
-- RLS for tables that Tables.sql / securityRules.sql did not cover:
-- inventory, inventory_logs, billing, payments, medical_records
-- Assumes public.is_admin() exists (see adminStats.sql).
-- Idempotent: drops existing policies first, then recreates.
-- Run: supabase db push (or paste in Dashboard > SQL Editor AFTER the
-- 20261013000000_sync_full_schema.sql migration).
-- =====================================================================

alter table public.inventory       enable row level security;
alter table public.inventory_logs  enable row level security;
alter table public.billing         enable row level security;
alter table public.payments        enable row level security;
alter table public.medical_records enable row level security;

-- ---------- inventory: everyone authenticated can read, admin writes ----------
drop policy if exists "inventory: authenticated read" on public.inventory;
create policy "inventory: authenticated read" on public.inventory
  for select to authenticated using (true);

drop policy if exists "inventory: admin write" on public.inventory;
create policy "inventory: admin write" on public.inventory
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------- inventory_logs: admin only ----------
drop policy if exists "inventory_logs: admin all" on public.inventory_logs;
create policy "inventory_logs: admin all" on public.inventory_logs
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------- billing: patient reads own bills, admin all ----------
drop policy if exists "billing: patient read own" on public.billing;
create policy "billing: patient read own" on public.billing
  for select to authenticated using (patient_id = auth.uid());

drop policy if exists "billing: admin all" on public.billing;
create policy "billing: admin all" on public.billing
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------- payments: patient reads payments for own bills, admin all ----------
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

-- ---------- medical_records: patient reads own, linked dentist reads own patients, admin all ----------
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

-- dentists linked to a login can update their own dentist row (photo/bio), admin full
drop policy if exists "dentists: owner update own row" on public.dentists;
create policy "dentists: owner update own row" on public.dentists
  for update to authenticated
  using (profile_id = auth.uid())
  with check (profile_id = auth.uid());
