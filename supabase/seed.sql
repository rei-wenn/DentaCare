-- Sample data. Matches the frontend (names, services, Mon-Sat hours).
-- Run via `supabase db reset` or paste in the Dashboard SQL Editor.
-- Safe to re-run: each block only fills its table when that table is empty.

insert into public.clinic_info
  (id, name, tagline, intro, background, mission, vision, "values",
   why_choose_us, how_it_works, address, phone, email, clinic_hours, map_lat, map_lng)
values (
  1, 'DentaCare Clinic', 'Gentle Care for Every Smile',
  'Trusted dentists, clear schedules and a clinic that puts you at ease from your very first visit.',
  'DentaCare Clinic is a family dental clinic focused on comfortable treatment and clear communication.',
  'To give every patient safe, gentle and honest dental care, supported by organized records and easy scheduling.',
  'To be the neighborhood clinic families trust for healthy smiles at every age.',
  'Comfort first. Clear records. On-time care.',
  '["Gentle dentists","Easy scheduling","Clear records","Modern clinic"]'::jsonb,
  '["Create an account","Book an appointment","Get confirmed","Visit and pay"]'::jsonb,
  'Batangas, Philippines', '+63 900 000 0000', 'hello@dentacare.example',
  '[{"days":"Mon-Sat","hours":"9:00 AM - 5:00 PM"},{"days":"Sun","hours":"Closed"}]'::jsonb,
  13.7565, 121.0583
) on conflict (id) do nothing;

-- Same 8 services as services.html / appointment.html (frontend matches by name).
insert into public.services (name, description, duration_minutes, price, is_featured)
select * from (values
  ('Check-up and Cleaning',    'Routine exams and professional cleaning to keep problems from starting.', 30, 800,  true),
  ('Fillings and Restoration', 'Repair cavities and damaged teeth so you can chew and smile comfortably.', 45, 1000, true),
  ('Braces and Alignment',     'Straighten your teeth with a plan that fits your age and schedule.',       30, 500,  true),
  ('Teeth Whitening',          'Brighten your smile safely with treatment done by our dentists.',           60, 3500, true),
  ('Tooth Extraction',         'Gentle removal of teeth that are damaged, decayed or crowded.',             45, 1200, false),
  ('Dental X-ray',             'Clear images that show what cannot be seen during an exam.',                30, 600,  false),
  ('Root Canal Treatment',     'Relieve pain and save a tooth with an infected or damaged nerve.',          60, 2500, false),
  ('Dentures and Crowns',      'Replace or protect teeth to restore your bite and your smile.',             60, 4000, false)
) as v(name, description, duration_minutes, price, is_featured)
where not exists (select 1 from public.services);

-- Same 3 dentists as about.html (booking preselect ?dentist=d1/d2/d3 follows this order).
insert into public.dentists (full_name, specialization, bio)
select * from (values
  ('Dr. Rheywen M. De Guzman', 'General Dentist', 'Leads our check-ups, cleanings and fillings with a calm, patient approach that puts nervous patients at ease.'),
  ('Dr. Bianca A. Montalbo',  'Orthodontist',    'Plans and monitors braces and teeth alignment for children, teens and adults.'),
  ('Dr. Jade Jagger M. Casalme',  'Cosmetic and Restorative Dentist', 'Focuses on whitening, crowns and restorations that look natural and last.')
) as v(full_name, specialization, bio)
where not exists (select 1 from public.dentists);

-- Mon-Sat, 9:00-17:00 for every dentist (appointment.html blocks Sundays too).
insert into public.dentist_schedules (dentist_id, day_of_week, start_time, end_time)
select d.id, dow, time '09:00', time '17:00'
from public.dentists d
cross join generate_series(1, 6) as dow
where not exists (select 1 from public.dentist_schedules);
