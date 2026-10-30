-- =====================================================================
-- Functions: auth trigger, availability, booking, confirmation, admin stats
-- Clinic timezone is Asia/Manila (change below if needed)
-- =====================================================================

-- ---------- create a profile automatically on sign up (email OR Google) ----------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, email, avatar_url)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', ''),
    new.email,
    new.raw_user_meta_data->>'avatar_url'
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- admin check (used by RLS + admin functions) ----------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles where id = auth.uid() and role = 'admin'
  );
$$;

-- ---------- "Is the dentist available?" ----------
create or replace function public.is_dentist_available(
  p_dentist_id uuid,
  p_starts_at  timestamptz,
  p_ends_at    timestamptz
)
returns boolean
language sql
stable
security definer
set search_path = public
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

-- ---------- open time slots for a dentist on a given day ----------
create or replace function public.get_available_slots(
  p_dentist_id uuid,
  p_date       date,
  p_service_id uuid
)
returns table (slot_start timestamptz, slot_end timestamptz)
language sql
stable
security definer
set search_path = public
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

-- ---------- "Refer to..." -> other dentists free at that time ----------
create or replace function public.suggest_alternative_dentists(
  p_dentist_id uuid,
  p_starts_at  timestamptz,
  p_service_id uuid
)
returns setof public.dentists
language sql
stable
security definer
set search_path = public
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

-- ---------- "Book an appointment" (creates a PENDING appointment) ----------
create or replace function public.book_appointment(
  p_dentist_id               uuid,
  p_service_id               uuid,
  p_starts_at                timestamptz,
  p_notes                    text default null,
  p_referred_from_dentist_id uuid default null
)
returns public.appointments
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dur  int;
  v_end  timestamptz;
  v_row  public.appointments;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '28000';
  end if;

  select duration_minutes into v_dur
  from services where id = p_service_id and is_active;
  if v_dur is null then
    raise exception 'SERVICE_NOT_FOUND';
  end if;

  if p_starts_at <= now() then
    raise exception 'DATE_IN_PAST';
  end if;

  v_end := p_starts_at + make_interval(mins => v_dur);

  if not public.is_dentist_available(p_dentist_id, p_starts_at, v_end) then
    raise exception 'DENTIST_UNAVAILABLE';
  end if;

  insert into appointments
    (patient_id, dentist_id, service_id, starts_at, ends_at, notes, referred_from_dentist_id)
  values
    (auth.uid(), p_dentist_id, p_service_id, p_starts_at, v_end, p_notes, p_referred_from_dentist_id)
  returning * into v_row;

  return v_row;
exception
  when exclusion_violation then
    raise exception 'DENTIST_UNAVAILABLE';   -- someone booked the same slot a moment ago
end;
$$;

-- ---------- "Confirm appointment" ----------
create or replace function public.confirm_appointment(p_appointment_id uuid)
returns public.appointments
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.appointments;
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

-- ---------- patient cancels own appointment ----------
create or replace function public.cancel_appointment(p_appointment_id uuid)
returns public.appointments
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.appointments;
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

-- ---------- Admin dashboard numbers ----------
create or replace function public.admin_dashboard_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today_start timestamptz := date_trunc('day', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila';
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'total_patients',       (select count(*) from profiles where role = 'patient'),
    'total_appointments',   (select count(*) from appointments),
    'pending',              (select count(*) from appointments where status = 'pending'),
    'confirmed_upcoming',   (select count(*) from appointments where status = 'confirmed' and starts_at >= now()),
    'today',                (select count(*) from appointments
                              where status in ('pending','confirmed')
                                and starts_at >= v_today_start
                                and starts_at <  v_today_start + interval '1 day'),
    'by_dentist',           coalesce((
        select jsonb_agg(jsonb_build_object('dentist_id', d.id, 'name', d.full_name, 'appointments', x.cnt))
        from dentists d
        left join lateral (
          select count(*) as cnt from appointments a
          where a.dentist_id = d.id and a.status in ('pending','confirmed')
        ) x on true
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------- execute permissions ----------
revoke execute on function public.book_appointment(uuid, uuid, timestamptz, text, uuid) from public, anon;
revoke execute on function public.confirm_appointment(uuid)   from public, anon;
revoke execute on function public.cancel_appointment(uuid)    from public, anon;
revoke execute on function public.admin_dashboard_stats()     from public, anon;
grant  execute on function public.book_appointment(uuid, uuid, timestamptz, text, uuid) to authenticated;
grant  execute on function public.confirm_appointment(uuid)   to authenticated;
grant  execute on function public.cancel_appointment(uuid)    to authenticated;
grant  execute on function public.admin_dashboard_stats()     to authenticated;
