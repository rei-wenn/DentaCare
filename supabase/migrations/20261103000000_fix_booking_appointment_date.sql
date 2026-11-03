-- =====================================================================
-- Fix online booking on the live database.
--
-- The live appointments table was hand-built with a required legacy
-- appointment_date column. New bookings are written by book_appointment()
-- with starts_at/ends_at instead, so the NOT NULL on appointment_date
-- rejected every online booking with a generic error.
--
-- Nothing in the app reads appointment_date anymore (all queries use
-- starts_at), so make the legacy column optional. Idempotent.
-- =====================================================================

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'appointments'
      and column_name = 'appointment_date'
  ) then
    alter table public.appointments
      alter column appointment_date drop not null;
  end if;
end
$$;

-- New rows still get a sensible legacy value when the column exists, so any
-- older report or external query keeps working. The trigger is only created
-- on databases that actually have the column.
create or replace function public.sync_appointment_date()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.appointment_date is null and new.starts_at is not null then
    new.appointment_date := (new.starts_at at time zone 'Asia/Manila')::date;
  end if;
  return new;
end
$$;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'appointments'
      and column_name = 'appointment_date'
  ) then
    drop trigger if exists trg_sync_appointment_date on public.appointments;
    create trigger trg_sync_appointment_date
      before insert or update of starts_at on public.appointments
      for each row execute function public.sync_appointment_date();
  end if;
end
$$;
