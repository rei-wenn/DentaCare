-- Sample data. Edit names/text, then run via `supabase db reset` or paste in SQL Editor.

insert into public.clinic_info
  (id, name, tagline, intro, background, mission, vision, "values",
   why_choose_us, how_it_works, address, phone, email, clinic_hours, map_lat, map_lng)
values (
  1, 'DentaCare Clinic', 'Your smile, our care',
  'Gentle, modern dental care for the whole family.',
  'Replace with your clinic background.',
  'Replace with your mission.', 'Replace with your vision.', 'Replace with your values.',
  '["Experienced dentists","Modern equipment","Affordable care"]'::jsonb,
  '["Create an account","Choose a dentist and time","Confirm your appointment"]'::jsonb,
  'Batangas, Philippines', '+63 900 000 0000', 'hello@dentacare.example',
  '[{"days":"Mon-Sat","hours":"9:00 AM - 5:00 PM"},{"days":"Sun","hours":"Closed"}]'::jsonb,
  13.7565, 121.0583
) on conflict (id) do nothing;

insert into public.services (name, description, duration_minutes, price, is_featured) values
  ('Dental Check-up & Cleaning', 'Routine exam and professional cleaning', 30, 800, true),
  ('Tooth Extraction',           'Safe and gentle tooth removal',          45, 1200, true),
  ('Dental Filling',             'Restore cavities',                       45, 1000, true),
  ('Teeth Whitening',            'Brighter smile',                         60, 3500, false),
  ('Braces Consultation',        'Orthodontic evaluation',                 30, 500,  false);

insert into public.dentists (full_name, specialization, bio) values
  ('Dr. Dentist 1', 'General Dentistry', 'Replace with bio.'),
  ('Dr. Dentist 2', 'Orthodontics',      'Replace with bio.');

-- Mon-Sat, 9:00-17:00 for every dentist
insert into public.dentist_schedules (dentist_id, day_of_week, start_time, end_time)
select d.id, dow, time '09:00', time '17:00'
from public.dentists d
cross join generate_series(1, 6) as dow;
