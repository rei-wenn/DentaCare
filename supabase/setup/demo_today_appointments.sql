-- =====================================================================
-- DentaCare: demo data for TODAY ONLY (appointments, walk-ins, bills)
-- =====================================================================
-- Run this right before a demo so the admin dashboard has a realistic
-- "Today" board and a Bills & Payments page with something to show.
--
-- HOW TO RUN
--   1. Supabase Dashboard -> SQL Editor -> New query
--      (or open https://supabase.com/dashboard/project/czlqntzkjtwgysfbyogr/sql/new)
--   2. Paste this whole file and press Run.
--
-- WHAT IT ADDS
--   * 8 demo patient profiles (Maria, Grace, Juan, Ana, Miguel, Liza,
--     Ramon, Paolo) with @dentacare.test emails. They cannot log in;
--     they only exist so names appear on the board, bills and receipts.
--   * 8 appointments dated today in Asia/Manila:
--       - 6 scheduled patients spread around the current time
--       - 2 walk-ins anchored to the current time: one already "in the
--         chair" and one still waiting, so both states look live
--   * 6 bills (paid / partial / unpaid) and 4 payments recorded today.
--
-- SAFE TO RE-RUN
--   * Every row this file creates has a fixed demo ID (a1/b1/c1/d3a
--     prefixes). At the start it deletes only those IDs, so running it
--     again on another day moves the demo to that day instead of
--     duplicating it.
--   * It never touches real appointments, bills, payments or patients.
--   * Times are chosen by looking at the real appointments already in
--     the database and moving 15 minutes at a time until the dentist is
--     free, so the demo rows never collide with real bookings.
--
-- NOTE: appointments.walk_in_age is set only when that column exists in
-- your database (the live DB may still be one migration behind).
--
-- TO REMOVE THE DEMO ROWS: run the cleanup block at the bottom.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 0. Remove any demo rows from a previous run (demo IDs only)
-- ---------------------------------------------------------------------
delete from public.payments where id::text like 'c1000000-0000-4000-8000-%';
delete from public.billing   where id::text like 'b1000000-0000-4000-8000-%';
delete from public.appointments where id::text like 'a1000000-0000-4000-8000-%';
delete from public.profiles  where id::text like 'd3a00000-0000-4000-8000-%';
delete from auth.users       where id::text like 'd3a00000-0000-4000-8000-%';

-- ---------------------------------------------------------------------
-- 1. Demo patient accounts
--    profiles are created by the on_auth_user_created trigger, then we
--    make sure name / phone / age / quiet email settings are right.
-- ---------------------------------------------------------------------
insert into auth.users (
  instance_id, id, aud, role, email, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values
  ('00000000-0000-0000-0000-000000000000', 'd3a00000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'demo.maria.santos@dentacare.test', now(),
   '{"provider":"email","providers":["email"]}'::jsonb,
   '{"full_name":"Maria Santos","age":"34"}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'd3a00000-0000-4000-8000-000000000002',
   'authenticated', 'authenticated', 'demo.grace.lim@dentacare.test', now(),
   '{"provider":"email","providers":["email"]}'::jsonb,
   '{"full_name":"Grace Lim","age":"31"}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'd3a00000-0000-4000-8000-000000000003',
   'authenticated', 'authenticated', 'demo.juan.delacruz@dentacare.test', now(),
   '{"provider":"email","providers":["email"]}'::jsonb,
   '{"full_name":"Juan Dela Cruz","age":"41"}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'd3a00000-0000-4000-8000-000000000004',
   'authenticated', 'authenticated', 'demo.ana.reyes@dentacare.test', now(),
   '{"provider":"email","providers":["email"]}'::jsonb,
   '{"full_name":"Ana Reyes","age":"28"}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'd3a00000-0000-4000-8000-000000000005',
   'authenticated', 'authenticated', 'demo.miguel.bautista@dentacare.test', now(),
   '{"provider":"email","providers":["email"]}'::jsonb,
   '{"full_name":"Miguel Bautista","age":"52"}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'd3a00000-0000-4000-8000-000000000006',
   'authenticated', 'authenticated', 'demo.liza.mendoza@dentacare.test', now(),
   '{"provider":"email","providers":["email"]}'::jsonb,
   '{"full_name":"Liza Mendoza","age":"36"}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'd3a00000-0000-4000-8000-000000000007',
   'authenticated', 'authenticated', 'demo.ramon.villanueva@dentacare.test', now(),
   '{"provider":"email","providers":["email"]}'::jsonb,
   '{"full_name":"Ramon Villanueva","age":"45"}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'd3a00000-0000-4000-8000-000000000008',
   'authenticated', 'authenticated', 'demo.paolo.garcia@dentacare.test', now(),
   '{"provider":"email","providers":["email"]}'::jsonb,
   '{"full_name":"Paolo Garcia","age":"19"}'::jsonb, now(), now());

insert into public.profiles (
  id, full_name, email, phone, age, role,
  email_notifications, reminder_notifications
)
values
  ('d3a00000-0000-4000-8000-000000000001', 'Maria Santos',      'demo.maria.santos@dentacare.test',      '0917 555 0101', 34, 'patient', false, false),
  ('d3a00000-0000-4000-8000-000000000002', 'Grace Lim',         'demo.grace.lim@dentacare.test',         '0918 555 0202', 31, 'patient', false, false),
  ('d3a00000-0000-4000-8000-000000000003', 'Juan Dela Cruz',    'demo.juan.delacruz@dentacare.test',     '0917 555 0303', 41, 'patient', false, false),
  ('d3a00000-0000-4000-8000-000000000004', 'Ana Reyes',         'demo.ana.reyes@dentacare.test',         '0918 555 0404', 28, 'patient', false, false),
  ('d3a00000-0000-4000-8000-000000000005', 'Miguel Bautista',   'demo.miguel.bautista@dentacare.test',   '0917 555 0505', 52, 'patient', false, false),
  ('d3a00000-0000-4000-8000-000000000006', 'Liza Mendoza',      'demo.liza.mendoza@dentacare.test',      '0918 555 0606', 36, 'patient', false, false),
  ('d3a00000-0000-4000-8000-000000000007', 'Ramon Villanueva',  'demo.ramon.villanueva@dentacare.test',  '0917 555 0707', 45, 'patient', false, false),
  ('d3a00000-0000-4000-8000-000000000008', 'Paolo Garcia',      'demo.paolo.garcia@dentacare.test',      '0918 555 0808', 19, 'patient', false, false)
on conflict (id) do update set
  full_name              = excluded.full_name,
  email                  = excluded.email,
  phone                  = excluded.phone,
  age                    = excluded.age,
  email_notifications    = false,
  reminder_notifications = false;

-- ---------------------------------------------------------------------
-- 2. Appointments for today (Asia/Manila)
--    Each row starts at a target time near "now", then moves 15 minutes
--    at a time until the dentist is free. That keeps the demo from
--    colliding with real bookings already in the database.
-- ---------------------------------------------------------------------
do $$
declare
  v_day    date := (now() at time zone 'Asia/Manila')::date;
  v_open   timestamptz := (v_day + time '08:00') at time zone 'Asia/Manila';
  v_close  timestamptz := (v_day + time '21:00') at time zone 'Asia/Manila';
  v_bianca uuid;
  v_jade   uuid;
  v_rheywen uuid;
  r        record;
  v_service_id uuid;
  v_duration   int;
  v_slot       timestamptz;
begin
  select id into v_bianca  from public.dentists where full_name = 'Dr. Bianca A. Montalbo'    and is_active limit 1;
  select id into v_jade    from public.dentists where full_name = 'Dr. Jade Jagger M. Casalme' and is_active limit 1;
  select id into v_rheywen from public.dentists where full_name = 'Dr. Rheywen M. De Guzman'   and is_active limit 1;

  -- Fall back to any active dentist so the script still works if a name was edited.
  if v_bianca  is null then select id into v_bianca  from public.dentists where is_active order by full_name limit 1; end if;
  if v_jade    is null then select id into v_jade    from public.dentists where is_active order by full_name limit 1; end if;
  if v_rheywen is null then select id into v_rheywen from public.dentists where is_active order by full_name limit 1; end if;

  if v_bianca is null then
    raise exception 'No active dentist found. Add a dentist first.';
  end if;

  for r in
    select *
    from (values
      -- id, patient, dentist, service, target time, search step, status, type,
      -- walk-in name, contact, priority, created_at override
      ('a1000000-0000-4000-8000-000000000001'::uuid, 'd3a00000-0000-4000-8000-000000000001'::uuid, v_bianca,
       'Check-up and Cleaning',    now() - interval '4 hours', interval '-15 minutes', 'completed', 'online',
       null::text, null::text, 'normal', null::timestamptz),
      ('a1000000-0000-4000-8000-000000000002'::uuid, 'd3a00000-0000-4000-8000-000000000002'::uuid, v_bianca,
       'Dental X-ray',             now() - interval '3 hours', interval '-15 minutes', 'completed', 'walk-in',
       'Grace Lim', '0918 555 0202', 'normal', null::timestamptz),
      ('a1000000-0000-4000-8000-000000000003'::uuid, 'd3a00000-0000-4000-8000-000000000003'::uuid, v_bianca,
       'Fillings and Restoration', now() - interval '2 hours', interval '-15 minutes', 'completed', 'online',
       null::text, null::text, 'normal', null::timestamptz),
      ('a1000000-0000-4000-8000-000000000004'::uuid, 'd3a00000-0000-4000-8000-000000000004'::uuid, v_bianca,
       'Dental X-ray',             now() - interval '45 minutes', interval '-15 minutes', 'completed', 'online',
       null::text, null::text, 'normal', null::timestamptz),
      ('a1000000-0000-4000-8000-000000000005'::uuid, 'd3a00000-0000-4000-8000-000000000005'::uuid, v_rheywen,
       'Root Canal Treatment',     now() + interval '45 minutes', interval '15 minutes',  'confirmed', 'online',
       null::text, null::text, 'normal', null::timestamptz),
      ('a1000000-0000-4000-8000-000000000006'::uuid, 'd3a00000-0000-4000-8000-000000000006'::uuid, v_bianca,
       'Teeth Whitening',          now() + interval '2 hours',  interval '15 minutes',  'pending',   'online',
       null::text, null::text, 'normal', null::timestamptz),
      ('a1000000-0000-4000-8000-000000000007'::uuid, 'd3a00000-0000-4000-8000-000000000007'::uuid, v_jade,
       'Tooth Extraction',         now() - interval '10 minutes', interval '-15 minutes', 'confirmed', 'walk-in',
       'Ramon Villanueva', '0917 555 0707', 'urgent', now() - interval '25 minutes'),
      ('a1000000-0000-4000-8000-000000000008'::uuid, 'd3a00000-0000-4000-8000-000000000008'::uuid, v_bianca,
       'Dental X-ray',             now() + interval '20 minutes', interval '15 minutes',  'confirmed', 'walk-in',
       'Paolo Garcia', '0918 555 0808', 'urgent', now() - interval '8 minutes')
    ) as v(id, patient_id, dentist_id, service_name, target_at, step, status, type,
           walk_in_name, walk_in_contact, priority, created_at)
  loop
    select s.id, s.duration_minutes
      into v_service_id, v_duration
      from public.services s
     where s.name = r.service_name
     limit 1;

    if v_service_id is null then
      raise exception 'Service not found: %', r.service_name;
    end if;

    v_slot := r.target_at;
    if v_slot < v_open then
      v_slot := v_open;
    end if;
    if v_slot + make_interval(mins => v_duration) > v_close then
      v_slot := v_close - make_interval(mins => v_duration);
    end if;

    while exists (
      select 1
      from public.appointments a
      where a.dentist_id = r.dentist_id
        and a.status not in ('cancelled', 'no_show')
        and tstzrange(a.starts_at, a.ends_at) && tstzrange(v_slot, v_slot + make_interval(mins => v_duration))
    ) loop
      v_slot := v_slot + r.step;

      if v_slot < v_open or v_slot + make_interval(mins => v_duration) > v_close then
        raise exception 'No free slot for % with the selected dentist', r.service_name;
      end if;
    end loop;

    insert into public.appointments (
      id, patient_id, dentist_id, service_id, starts_at, ends_at,
      status, type, notes, confirmed_at, created_at,
      walk_in_name, walk_in_contact, priority
    )
    values (
      r.id,
      r.patient_id,
      r.dentist_id,
      v_service_id,
      v_slot,
      v_slot + make_interval(mins => v_duration),
      r.status::public.appointment_status,
      r.type,
      'DEMO: today demo data (safe to delete)',
      case when r.status in ('confirmed', 'completed') then v_slot else null end,
      coalesce(r.created_at, v_slot - interval '15 minutes'),
      r.walk_in_name,
      r.walk_in_contact,
      r.priority
    );
  end loop;

  -- Nice-to-have: show walk-in ages when the walk_in_age column exists.
  -- Uses EXECUTE so the script still runs on databases one migration behind.
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'appointments'
      and column_name = 'walk_in_age'
  ) then
    execute 'update public.appointments set walk_in_age = 45 where id = ''a1000000-0000-4000-8000-000000000007''';
    execute 'update public.appointments set walk_in_age = 19 where id = ''a1000000-0000-4000-8000-000000000008''';
  end if;
end
$$;

-- ---------------------------------------------------------------------
-- 3. Bills for today
--    paid      -> balance 0
--    partial   -> some money received
--    unpaid    -> nothing received yet
-- ---------------------------------------------------------------------
insert into public.billing (
  id, patient_id, appointment_id, description,
  total_amount, amount_paid, balance, status, created_at
)
values
  ('b1000000-0000-4000-8000-000000000001', 'd3a00000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001',
   'Check-up and Cleaning',    800.00,  800.00,    0.00, 'paid',    now() - interval '2 hours'),
  ('b1000000-0000-4000-8000-000000000002', 'd3a00000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000002',
   'Dental X-ray',             600.00,  600.00,    0.00, 'paid',    now() - interval '90 minutes'),
  ('b1000000-0000-4000-8000-000000000003', 'd3a00000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000003',
   'Fillings and Restoration',1000.00,  500.00,  500.00, 'partial', now() - interval '60 minutes'),
  ('b1000000-0000-4000-8000-000000000004', 'd3a00000-0000-4000-8000-000000000004', 'a1000000-0000-4000-8000-000000000004',
   'Dental X-ray',             600.00,    0.00,  600.00, 'unpaid',  now() - interval '40 minutes'),
  ('b1000000-0000-4000-8000-000000000007', 'd3a00000-0000-4000-8000-000000000007', 'a1000000-0000-4000-8000-000000000007',
   'Tooth Extraction',        1200.00,  600.00,  600.00, 'partial', now() - interval '20 minutes'),
  ('b1000000-0000-4000-8000-000000000008', 'd3a00000-0000-4000-8000-000000000008', 'a1000000-0000-4000-8000-000000000008',
   'Dental X-ray',             600.00,    0.00,  600.00, 'unpaid',  now() - interval '5 minutes');

-- ---------------------------------------------------------------------
-- 4. Payments received today (drives "Collected" and the 7-day chart)
-- ---------------------------------------------------------------------
insert into public.payments (
  id, billing_id, amount, payment_method, reference_number, created_at
)
values
  ('c1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001',  800.00, 'cash',  null,             now() - interval '2 hours'),
  ('c1000000-0000-4000-8000-000000000002', 'b1000000-0000-4000-8000-000000000002',  600.00, 'gcash', 'GC-8841207',     now() - interval '90 minutes'),
  ('c1000000-0000-4000-8000-000000000003', 'b1000000-0000-4000-8000-000000000003',  500.00, 'cash',  null,             now() - interval '60 minutes'),
  ('c1000000-0000-4000-8000-000000000007', 'b1000000-0000-4000-8000-000000000007',  600.00, 'card',  'CARD-3391',      now() - interval '20 minutes');

commit;

-- =====================================================================
-- Cleanup (optional): run this when the demo is over.
-- Uncomment the whole block and press Run.
-- =====================================================================
-- begin;
-- delete from public.payments where id::text like 'c1000000-0000-4000-8000-%';
-- delete from public.billing   where id::text like 'b1000000-0000-4000-8000-%';
-- delete from public.appointments where id::text like 'a1000000-0000-4000-8000-%';
-- delete from public.profiles  where id::text like 'd3a00000-0000-4000-8000-%';
-- delete from auth.users       where id::text like 'd3a00000-0000-4000-8000-%';
-- commit;
