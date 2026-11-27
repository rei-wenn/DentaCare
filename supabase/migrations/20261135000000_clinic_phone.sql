-- =====================================================================
-- Clinic phone: the placeholder +63 900 000 0000 becomes the clinic's
-- real number, 0910 879 1234 (the footer, the Contact page and Robi all
-- read clinic_info.phone).
--   * Only the placeholder is replaced: a number staff already changed stays.
-- Idempotent: safe to re-run.
-- Run: supabase db push (or paste in Dashboard > SQL Editor)
-- =====================================================================

update public.clinic_info
set phone = '0910 879 1234'
where phone = '+63 900 000 0000';
