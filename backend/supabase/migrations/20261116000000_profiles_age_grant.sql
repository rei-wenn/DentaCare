-- =====================================================================
-- Let a signed-in user edit their age, and let staff edit it from the
-- patient profile page (admin/patient.html). Row-level security still
-- limits a patient to their own row; admins keep full access.
-- Idempotent: safe to re-run.
-- Run: supabase db push (or paste in Dashboard > SQL Editor)
-- =====================================================================

grant update (age) on public.profiles to authenticated;
