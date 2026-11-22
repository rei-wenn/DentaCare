-- =====================================================================
-- Row Level Security
--  * Public (visitors): read clinic info, active services, active dentists, schedules
--  * Patients: read/update own profile, read own appointments (writes go through RPC)
--  * Admin: full access (Welcome page -> Admin dashboard)
-- Idempotent: every policy is dropped first, so re-running never errors.
-- =====================================================================

alter table public.profiles          enable row level security;
alter table public.clinic_info       enable row level security;
alter table public.services          enable row level security;
alter table public.dentists          enable row level security;
alter table public.dentist_schedules enable row level security;
alter table public.dentist_time_off  enable row level security;
alter table public.appointments      enable row level security;

-- profiles
drop policy if exists "profiles: read own or admin" on public.profiles;
create policy "profiles: read own or admin" on public.profiles
  for select to authenticated using (id = auth.uid() or public.is_admin());
drop policy if exists "profiles: update own" on public.profiles;
create policy "profiles: update own" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
drop policy if exists "profiles: admin update" on public.profiles;
create policy "profiles: admin update" on public.profiles
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- users may only change these columns themselves (stops anyone making themselves admin)
revoke update on public.profiles from authenticated;
grant  update (full_name, phone, avatar_url) on public.profiles to authenticated;

-- clinic_info
drop policy if exists "clinic_info: public read" on public.clinic_info;
create policy "clinic_info: public read" on public.clinic_info
  for select to anon, authenticated using (true);
drop policy if exists "clinic_info: admin write" on public.clinic_info;
create policy "clinic_info: admin write" on public.clinic_info
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- services
drop policy if exists "services: public read active" on public.services;
create policy "services: public read active" on public.services
  for select to anon, authenticated using (is_active or public.is_admin());
drop policy if exists "services: admin write" on public.services;
create policy "services: admin write" on public.services
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- dentists
drop policy if exists "dentists: public read active" on public.dentists;
create policy "dentists: public read active" on public.dentists
  for select to anon, authenticated using (is_active or public.is_admin());
drop policy if exists "dentists: admin write" on public.dentists;
create policy "dentists: admin write" on public.dentists
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- dentist_schedules
drop policy if exists "schedules: public read" on public.dentist_schedules;
create policy "schedules: public read" on public.dentist_schedules
  for select to anon, authenticated using (true);
drop policy if exists "schedules: admin write" on public.dentist_schedules;
create policy "schedules: admin write" on public.dentist_schedules
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- dentist_time_off (admin only; availability is exposed through functions)
drop policy if exists "time_off: admin all" on public.dentist_time_off;
create policy "time_off: admin all" on public.dentist_time_off
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- appointments: patients can only READ their own. Create/confirm/cancel use the RPC functions.
drop policy if exists "appointments: patient read own" on public.appointments;
create policy "appointments: patient read own" on public.appointments
  for select to authenticated using (patient_id = auth.uid());
drop policy if exists "appointments: admin all" on public.appointments;
create policy "appointments: admin all" on public.appointments
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
