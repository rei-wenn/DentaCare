-- =====================================================================
-- Inquiries: optional phone number and subject from the contact form.
--   * phone:   optional, so the front desk can call back.
--   * subject: optional topic picked on pages/contact.html.
-- Both columns are nullable, so older rows and older forms keep working.
-- Idempotent: safe to re-run.
-- Run: supabase db push (or paste in Dashboard > SQL Editor)
-- =====================================================================

alter table public.inquiries
  add column if not exists phone text,
  add column if not exists subject text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.inquiries'::regclass
      and conname = 'inquiries_phone_length'
  ) then
    alter table public.inquiries
      add constraint inquiries_phone_length check (phone is null or char_length(phone) <= 32);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.inquiries'::regclass
      and conname = 'inquiries_subject_length'
  ) then
    alter table public.inquiries
      add constraint inquiries_subject_length check (subject is null or char_length(subject) <= 80);
  end if;
end
$$;
