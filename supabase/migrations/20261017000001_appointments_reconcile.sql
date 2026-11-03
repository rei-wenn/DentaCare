-- =====================================================================
-- Reconcile the hand-built live appointments table with the canonical schema.
-- The live table stores appointment_date (no times); the booking flow,
-- availability checks, and every report need starts_at/ends_at timestamptz.
-- Idempotent: safe to re-run. On fresh databases this only ensures the
-- canonical columns and indexes exist (the legacy column is simply absent).
-- Run order: last (after 20261017000000_accounts_usernames.sql).
-- =====================================================================

-- ---------- canonical time columns (no-op if already there) ----------
alter table public.appointments
  add column if not exists starts_at timestamptz;
alter table public.appointments
  add column if not exists ends_at timestamptz;

-- ---------- backfill from the legacy appointment_date column ----------
-- Existing rows get 09:00 Manila on their appointment day, lasting the
-- service's duration (30 minutes when the service has none yet).
-- Skipped automatically on databases that never had appointment_date.
do $$
declare
  v_has_legacy boolean;
begin
  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'appointments'
      and column_name = 'appointment_date'
  ) into v_has_legacy;
  if not v_has_legacy then return; end if;

  begin
    update public.appointments a
    set starts_at = ((a.appointment_date::date)::text || ' 09:00')::timestamp at time zone 'Asia/Manila',
        ends_at   = ((a.appointment_date::date)::text || ' 09:00')::timestamp at time zone 'Asia/Manila'
                    + coalesce(
                        (select make_interval(mins => s.duration_minutes)
                         from public.services s where s.id = a.service_id),
                        interval '30 minutes'
                      )
    where a.starts_at is null and a.appointment_date is not null;
  exception when others then
    raise notice 'Skipped starts_at backfill (legacy data did not convert): %', sqlerrm;
  end;
end
$$;

-- ---------- indexes (their columns are guaranteed by now) ----------
create index if not exists appointments_patient_idx on public.appointments(patient_id, starts_at desc);
create index if not exists appointments_dentist_idx on public.appointments(dentist_id, starts_at);
create index if not exists appointments_status_idx  on public.appointments(status);
