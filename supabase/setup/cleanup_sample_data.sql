-- =====================================================================
-- DentaCare: review and clean up seeded "sample" rows
-- Paste into Supabase Dashboard > SQL Editor. Run ONE STEP AT A TIME.
--
-- This script never touches public.profiles or auth.users, so your
-- Admin account and Patient1 account cannot be deleted by it.
-- =====================================================================


-- ---------------------------------------------------------------------
-- STEP 1 (read-only, safe): see what is in the database right now.
-- ---------------------------------------------------------------------

-- 1a. Dentists, and how many appointments each one has.
select d.id, d.full_name, d.specialization, d.is_active,
       count(a.id) as appointment_count
from public.dentists d
left join public.appointments a on a.dentist_id = d.id
group by d.id
order by d.full_name;

-- 1b. Services, and how many appointments use each one.
select s.id, s.name, s.price, s.is_active,
       count(a.id) as appointment_count
from public.services s
left join public.appointments a on a.service_id = s.id
group by s.id
order by s.name;

-- 1c. Clinic contact details (seed.sql put placeholder phone/email here).
select id, name, address, phone, email from public.clinic_info;


-- ---------------------------------------------------------------------
-- STEP 2 (optional): remove dentists your team decides are NOT real.
--
-- Put the exact full_name of each dentist to remove in the list below
-- (copy it from Step 1a). Leave the list as-is to change nothing.
--
-- Dentists with NO appointments are deleted (their schedules go too).
-- Dentists WITH appointments are only hidden (is_active = false), so
-- patients' appointment history is never broken.
-- ---------------------------------------------------------------------
begin;

with to_remove as (
  select id from public.dentists
  where full_name in (
    'PUT_EXACT_DENTIST_NAME_HERE'          -- <-- replace; add more names separated by commas
  )
),
hidden as (
  update public.dentists d set is_active = false
  from to_remove r
  where d.id = r.id
    and exists (select 1 from public.appointments a
                where a.dentist_id = d.id or a.referred_from_dentist_id = d.id)
  returning d.full_name, 'hidden (has appointments)' as result
),
deleted as (
  delete from public.dentists d
  using to_remove r
  where d.id = r.id
    and not exists (select 1 from public.appointments a
                    where a.dentist_id = d.id or a.referred_from_dentist_id = d.id)
  returning d.full_name, 'deleted' as result
)
select * from hidden
union all
select * from deleted;

-- Check the result above. If it is what you expected, run:   commit;
-- If anything looks wrong, run:                              rollback;


-- ---------------------------------------------------------------------
-- STEP 3: set the clinic's real contact email (shown on the Contact page).
-- ---------------------------------------------------------------------
update public.clinic_info
set email = 'dentacare.clinic01@gmail.com'
where id = 1;

-- Optional: replace the placeholder phone too. Put the real number in,
-- then remove the "--" at the start of the next three lines.
-- update public.clinic_info
-- set phone = '+63 XXX XXX XXXX'             -- <-- real clinic phone
-- where id = 1;
