-- =====================================================================
-- DentaCare: align backend with the clinic flowchart (decoded from the
-- shared Excalidraw board) + fix live DB drift found 2026-10-13.
-- Idempotent: safe to re-run. Apply in Dashboard > SQL Editor.
--
-- A. Live drift fixes (booking flow is broken without these):
--    * services.duration_minutes / services.is_featured are missing live,
--      but get_available_slots() and src/api/appointments.js need them.
--    * Ensures booking RPCs + the signup profile trigger exist live.
-- B. Flowchart coverage:
--    * Main Overview: extended admin_dashboard_stats() with completed/
--      cancelled/no-show counts, walk-ins today, unpaid/outstanding bills
--      + amounts, revenue/payments today, items below minimum stock.
--    * Report: new admin_reports(p_days) -> by day / by service / by
--      status, peak hours chart data, payments by day (Peak hours/Analytics).
--    * Appointment notifications: new admin_today_schedule() (Calendar view
--      data: today's rows with patient/dentist/service names).
--    * Appointment actions: new admin_set_appointment_status() -> Confirm,
--      Cancel, Mark as Completed, Mark as no show. Works for walk-ins
--      (patient_id NULL), which the patient RPCs cannot touch.
--      Reschedule = availability check + update (done in API, no RPC needed).
--    * Patient Information: new get_patient_details() -> Core demographics,
--      Appointments & Visit History, Medical history, bills + payments.
--      Diagnostic & Documents -> medical_records.document_url.
--    * Medicine and Supplies: inventory.category / description / supplier /
--      min_stock_level (Add item form). Stock in/out recorded through
--      inventory_logs (quantity added/used, date received = created_at,
--      supplier/expiry update the item, reason = notes).
--    * Walk-ins: Walk-in registration fields -> appointments.walk_in_contact
--      + appointments.priority (name/contact/reason/dentist/service/time
--      already covered by walk_in_name/notes/dentist_id/service_id/starts_at,
--      existing-patient link = patient_id; Walk-in queue = API query).
--    * Bills & Payments: statuses Unpaid / Partially Paid / Paid / Cancelled
--      and methods Cash / GCash / Debit/Credit Card / Other are handled as
--      API-level labels/constants (no enum change, so nothing breaks).
-- =====================================================================

-- ---------- A1. services columns the booking flow needs ----------
alter table public.services
  add column if not exists duration_minutes int not null default 30
  check (duration_minutes > 0);

alter table public.services
  add column if not exists is_featured boolean not null default false;

-- ---------- B6. inventory columns for the Add item form ----------
-- Form: Item name, Category, Description, Unit, Current quantity,
--       Minimum stock level, Supplier, Expiration date
alter table public.inventory
  add column if not exists category text;

alter table public.inventory
  add column if not exists description text;

alter table public.inventory
  add column if not exists supplier text;

alter table public.inventory
  add column if not exists min_stock_level int not null default 0;

-- ---------- B7. walk-in registration fields ----------
alter table public.appointments
  add column if not exists walk_in_contact text;

alter table public.appointments
  add column if not exists priority text not null default 'normal';

-- ---------- B8. Diagnostic & Documents attachment ----------
alter table public.medical_records
  add column if not exists document_url text;

-- ---------- A3. admin check + auto-profile on signup (flow depends on both) ----------
create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$ select exists (
  select 1 from public.profiles where id = auth.uid() and role = 'admin'
); $$;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, email, avatar_url)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', ''),
    new.email,
    new.raw_user_meta_data->>'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- A4. availability + booking RPCs ----------
-- (Welcome -> Book -> Confirm -> Home; About -> Dentist -> available? -> book | refer)
create or replace function public.is_dentist_available(
  p_dentist_id uuid, p_starts_at timestamptz, p_ends_at timestamptz
)
returns boolean
language sql stable security definer set search_path = public
as $$
  select
    exists (select 1 from dentists d where d.id = p_dentist_id and d.is_active)
    and exists (
      select 1 from dentist_schedules s
      where s.dentist_id = p_dentist_id
        and s.is_active
        and s.day_of_week = extract(dow from (p_starts_at at time zone 'Asia/Manila'))::int
        and (p_starts_at at time zone 'Asia/Manila')::date = (p_ends_at at time zone 'Asia/Manila')::date
        and (p_starts_at at time zone 'Asia/Manila')::time >= s.start_time
        and (p_ends_at   at time zone 'Asia/Manila')::time <= s.end_time
    )
    and not exists (
      select 1 from appointments a
      where a.dentist_id = p_dentist_id
        and a.status in ('pending', 'confirmed')
        and tstzrange(a.starts_at, a.ends_at) && tstzrange(p_starts_at, p_ends_at)
    )
    and not exists (
      select 1 from dentist_time_off t
      where t.dentist_id = p_dentist_id
        and tstzrange(t.starts_at, t.ends_at) && tstzrange(p_starts_at, p_ends_at)
    );
$$;

create or replace function public.get_available_slots(
  p_dentist_id uuid, p_date date, p_service_id uuid
)
returns table (slot_start timestamptz, slot_end timestamptz)
language sql stable security definer set search_path = public
as $$
  with svc as (
    select duration_minutes as dur from services where id = p_service_id and is_active
  ),
  windows as (
    select (p_date + s.start_time) at time zone 'Asia/Manila' as w_start,
           (p_date + s.end_time)   at time zone 'Asia/Manila' as w_end
    from dentist_schedules s
    where s.dentist_id = p_dentist_id
      and s.is_active
      and s.day_of_week = extract(dow from p_date)::int
  ),
  slots as (
    select g as s_start,
           g + make_interval(mins => svc.dur) as s_end
    from windows w
    cross join svc
    cross join lateral generate_series(
      w.w_start,
      w.w_end - make_interval(mins => svc.dur),
      make_interval(mins => svc.dur)
    ) g
  )
  select s_start as slot_start, s_end as slot_end
  from slots
  where s_start > now()
    and exists (select 1 from dentists d where d.id = p_dentist_id and d.is_active)
    and not exists (
      select 1 from appointments a
      where a.dentist_id = p_dentist_id
        and a.status in ('pending', 'confirmed')
        and tstzrange(a.starts_at, a.ends_at) && tstzrange(slots.s_start, slots.s_end)
    )
    and not exists (
      select 1 from dentist_time_off t
      where t.dentist_id = p_dentist_id
        and tstzrange(t.starts_at, t.ends_at) && tstzrange(slots.s_start, slots.s_end)
    )
  order by s_start;
$$;

create or replace function public.suggest_alternative_dentists(
  p_dentist_id uuid, p_starts_at timestamptz, p_service_id uuid
)
returns setof public.dentists
language sql stable security definer set search_path = public
as $$
  select d.*
  from dentists d
  join services sv on sv.id = p_service_id and sv.is_active
  where d.is_active
    and d.id <> p_dentist_id
    and public.is_dentist_available(
          d.id,
          p_starts_at,
          p_starts_at + make_interval(mins => sv.duration_minutes)
        );
$$;

create or replace function public.book_appointment(
  p_dentist_id uuid, p_service_id uuid, p_starts_at timestamptz,
  p_notes text default null, p_referred_from_dentist_id uuid default null
)
returns public.appointments
language plpgsql security definer set search_path = public
as $$
declare
  v_dur int; v_end timestamptz; v_row public.appointments;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '28000';
  end if;
  select duration_minutes into v_dur
  from services where id = p_service_id and is_active;
  if v_dur is null then raise exception 'SERVICE_NOT_FOUND'; end if;
  if p_starts_at <= now() then raise exception 'DATE_IN_PAST'; end if;
  v_end := p_starts_at + make_interval(mins => v_dur);
  if not public.is_dentist_available(p_dentist_id, p_starts_at, v_end) then
    raise exception 'DENTIST_UNAVAILABLE';
  end if;
  insert into appointments
    (patient_id, dentist_id, service_id, starts_at, ends_at, notes,
     referred_from_dentist_id, type)
  values
    (auth.uid(), p_dentist_id, p_service_id, p_starts_at, v_end, p_notes,
     p_referred_from_dentist_id, 'online')
  returning * into v_row;
  return v_row;
exception
  when exclusion_violation then
    raise exception 'DENTIST_UNAVAILABLE';
end;
$$;

create or replace function public.confirm_appointment(p_appointment_id uuid)
returns public.appointments
language plpgsql security definer set search_path = public
as $$
declare v_row public.appointments;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '28000';
  end if;
  update appointments
     set status = 'confirmed', confirmed_at = now()
   where id = p_appointment_id
     and patient_id = auth.uid()
     and status = 'pending'
  returning * into v_row;
  if v_row.id is null then
    raise exception 'APPOINTMENT_NOT_FOUND_OR_NOT_PENDING';
  end if;
  return v_row;
end;
$$;

create or replace function public.cancel_appointment(p_appointment_id uuid)
returns public.appointments
language plpgsql security definer set search_path = public
as $$
declare v_row public.appointments;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '28000';
  end if;
  update appointments
     set status = 'cancelled'
   where id = p_appointment_id
     and patient_id = auth.uid()
     and status in ('pending', 'confirmed')
  returning * into v_row;
  if v_row.id is null then
    raise exception 'APPOINTMENT_NOT_FOUND_OR_NOT_CANCELLABLE';
  end if;
  return v_row;
end;
$$;

-- ---------- B1. extended dashboard stats (Main Overview boxes) ----------
-- Old keys are kept unchanged so existing callers keep working.
-- Extra keys mirror the board: completed/appointments completed today,
-- upcoming/pending, walk-ins, registered patients, outstanding bills +
-- value, payments/revenue today, items below minimum stock.
create or replace function public.admin_dashboard_stats()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_today_start timestamptz :=
    date_trunc('day', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila';
  v_low_stock int := 0;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- inventory columns come from this same release; stay green if the
  -- table/columns are not there yet instead of breaking the whole dashboard.
  begin
    select count(*) into v_low_stock
    from public.inventory where quantity <= min_stock_level;
  exception when undefined_table or undefined_column then
    v_low_stock := 0;
  end;
  return jsonb_build_object(
    'total_patients',      (select count(*) from profiles where role = 'patient'),
    'registered_patients', (select count(*) from profiles where role = 'patient'),
    'total_appointments',  (select count(*) from appointments),
    'pending',             (select count(*) from appointments where status = 'pending'),
    'upcoming',            (select count(*) from appointments
                              where status in ('pending','confirmed') and starts_at >= now()),
    'confirmed_upcoming',  (select count(*) from appointments
                              where status = 'confirmed' and starts_at >= now()),
    'completed',           (select count(*) from appointments where status = 'completed'),
    'completed_today',     (select count(*) from appointments
                              where status = 'completed'
                                and starts_at >= v_today_start
                                and starts_at <  v_today_start + interval '1 day'),
    'cancelled',           (select count(*) from appointments where status = 'cancelled'),
    'no_show',             (select count(*) from appointments where status = 'no_show'),
    'today',               (select count(*) from appointments
                              where status in ('pending','confirmed')
                                and starts_at >= v_today_start
                                and starts_at <  v_today_start + interval '1 day'),
    'walk_ins_today',      (select count(*) from appointments
                              where type = 'walk-in'
                                and starts_at >= v_today_start
                                and starts_at <  v_today_start + interval '1 day'),
    'unpaid_bills',        (select count(*) from billing where status = 'unpaid'),
    'outstanding_bills',   (select count(*) from billing where status in ('unpaid', 'partial')),
    'outstanding_amount',  coalesce((select sum(balance) from billing
                              where status in ('unpaid', 'partial')), 0),
    'revenue_today',       coalesce((select sum(amount) from payments
                              where created_at >= v_today_start
                                and created_at <  v_today_start + interval '1 day'), 0),
    'payments_today',      (select count(*) from payments
                              where created_at >= v_today_start
                                and created_at <  v_today_start + interval '1 day'),
    'low_stock_items',     v_low_stock,
    'by_dentist',          coalesce((
        select jsonb_agg(jsonb_build_object(
          'dentist_id', d.id, 'name', d.full_name, 'appointments', x.cnt))
        from dentists d
        left join lateral (
          select count(*) as cnt from appointments a
          where a.dentist_id = d.id and a.status in ('pending','confirmed')
        ) x on true
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------- B2. reports (Peak hours/Analytics) ----------
create or replace function public.admin_reports(p_days int default 30)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_days int := greatest(coalesce(p_days, 30), 1);
  v_from timestamptz := now() - make_interval(days => v_days);
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'appointments_by_day', coalesce((
      select jsonb_agg(jsonb_build_object('day', t.day, 'count', t.n) order by t.day)
      from (select (starts_at at time zone 'Asia/Manila')::date as day, count(*) as n
            from appointments where starts_at >= v_from group by 1) t
    ), '[]'::jsonb),
    'appointments_by_service', coalesce((
      select jsonb_agg(jsonb_build_object(
        'service_id', t.service_id, 'service', t.service, 'count', t.n))
      from (select a.service_id, s.name as service, count(*) as n
            from appointments a join services s on s.id = a.service_id
            where a.starts_at >= v_from group by 1, 2 order by n desc) t
    ), '[]'::jsonb),
    'appointments_by_status', coalesce((
      select jsonb_agg(jsonb_build_object('status', t.status, 'count', t.n))
      from (select status::text as status, count(*) as n
            from appointments where starts_at >= v_from group by 1) t
    ), '[]'::jsonb),
    'peak_hours', coalesce((
      select jsonb_agg(jsonb_build_object('hour', t.hr, 'count', t.n) order by t.hr)
      from (select extract(hour from starts_at at time zone 'Asia/Manila')::int as hr,
                   count(*) as n
            from appointments
            where starts_at >= v_from and status in ('pending','confirmed','completed')
            group by 1) t
    ), '[]'::jsonb),
    'payments_by_day', coalesce((
      select jsonb_agg(jsonb_build_object(
        'day', t.day, 'total', t.total, 'count', t.n) order by t.day)
      from (select (created_at at time zone 'Asia/Manila')::date as day,
                   sum(amount) as total, count(*) as n
            from payments where created_at >= v_from group by 1) t
    ), '[]'::jsonb),
    'total_revenue', coalesce(
      (select sum(amount) from payments where created_at >= v_from), 0)
  );
end;
$$;

-- ---------- B3. today's schedule (Calendar view data) ----------
create or replace function public.admin_today_schedule()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_today_start timestamptz :=
    date_trunc('day', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila';
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(t order by t.starts_at)
    from (select a.id, a.starts_at, a.ends_at, a.status::text as status,
                 a.type, a.priority, a.walk_in_name, a.walk_in_contact, a.notes,
                 coalesce(p.full_name, a.walk_in_name, 'Walk-in') as patient,
                 d.full_name as dentist, s.name as service
          from appointments a
          left join profiles p on p.id = a.patient_id
          join dentists d on d.id = a.dentist_id
          join services s on s.id = a.service_id
          where a.starts_at >= v_today_start
            and a.starts_at <  v_today_start + interval '1 day') t
  ), '[]'::jsonb);
end;
$$;

-- ---------- B4. patient details (Patient Information box) ----------
-- Admins see anyone; a patient sees only their own record.
create or replace function public.get_patient_details(p_patient_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare v_profile jsonb;
begin
  if not (public.is_admin() or auth.uid() = p_patient_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select to_jsonb(p) into v_profile from profiles p where p.id = p_patient_id;
  if v_profile is null then raise exception 'PATIENT_NOT_FOUND'; end if;
  return jsonb_build_object(
    'profile', v_profile,
    'appointments', coalesce((
      select jsonb_agg(t order by t.starts_at desc)
      from (select a.id, a.starts_at, a.ends_at, a.status::text as status,
                   a.type, a.notes, d.full_name as dentist, s.name as service
            from appointments a
            join dentists d on d.id = a.dentist_id
            join services s on s.id = a.service_id
            where a.patient_id = p_patient_id) t
    ), '[]'::jsonb),
    'medical_history', coalesce((
      select jsonb_agg(t order by t.record_date desc)
      from (select m.id, m.diagnosis, m.treatment, m.notes, m.record_date,
                   m.document_url, d.full_name as dentist
            from medical_records m
            left join dentists d on d.id = m.dentist_id
            where m.patient_id = p_patient_id) t
    ), '[]'::jsonb),
    'bills', coalesce((
      select jsonb_agg(t order by t.created_at desc)
      from (select b.id, b.description, b.total_amount, b.amount_paid,
                   b.balance, b.status::text as status, b.created_at,
                   (select coalesce(jsonb_agg(pay order by pay.created_at), '[]'::jsonb)
                    from (select id, amount, payment_method, reference_number, created_at
                          from payments where billing_id = b.id) pay) as payments
            from billing b where b.patient_id = p_patient_id) t
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------- B5. admin appointment action (Confirm/Cancel/Complete/No-show) ----------
-- Works for walk-ins (patient_id NULL), which the patient RPCs cannot touch.
create or replace function public.admin_set_appointment_status(
  p_appointment_id uuid, p_status text
)
returns public.appointments
language plpgsql security definer set search_path = public
as $$
declare v_row public.appointments;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_status not in ('pending','confirmed','cancelled','completed','no_show') then
    raise exception 'INVALID_STATUS';
  end if;
  update appointments
     set status = p_status::public.appointment_status,
         confirmed_at = case
           when p_status = 'confirmed' then coalesce(confirmed_at, now())
           else confirmed_at end
   where id = p_appointment_id
  returning * into v_row;
  if v_row.id is null then raise exception 'APPOINTMENT_NOT_FOUND'; end if;
  return v_row;
end;
$$;

-- ---------- execute permissions ----------
-- Availability is public (About page checks slots before login).
grant execute on function public.is_dentist_available(uuid, timestamptz, timestamptz)
  to anon, authenticated;
grant execute on function public.get_available_slots(uuid, date, uuid)
  to anon, authenticated;
grant execute on function public.suggest_alternative_dentists(uuid, timestamptz, uuid)
  to anon, authenticated;
-- Booking actions need a signed-in user.
grant execute on function public.book_appointment(uuid, uuid, timestamptz, text, uuid)
  to authenticated;
grant execute on function public.confirm_appointment(uuid) to authenticated;
grant execute on function public.cancel_appointment(uuid) to authenticated;
-- Admin-only functions (each also checks is_admin() inside).
grant execute on function public.admin_dashboard_stats() to authenticated;
grant execute on function public.admin_reports(int) to authenticated;
grant execute on function public.admin_today_schedule() to authenticated;
grant execute on function public.get_patient_details(uuid) to authenticated;
grant execute on function public.admin_set_appointment_status(uuid, text) to authenticated;
