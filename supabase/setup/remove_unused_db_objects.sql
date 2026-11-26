-- =====================================================================
-- DentaCare: remove database objects nothing uses anymore
-- Paste into Supabase Dashboard > SQL Editor. Run ONE STEP AT A TIME.
--
-- Never touches profiles, auth.users, appointments or any patient data.
-- =====================================================================


-- ---------------------------------------------------------------------
-- STEP 1 (read-only, safe): confirm what the live database has.
-- ---------------------------------------------------------------------

-- 1a. Every table, with its row count.
select table_name,
       (xpath('/row/c/text()', query_to_xml('select count(*) as c from public.' || table_name, false, true, '')))[1]::text::int as row_count
from information_schema.tables
where table_schema = 'public' and table_type = 'BASE TABLE'
order by table_name;

-- 1b. Is the unused confirm_appointment function there?
select p.oid::regprocedure as function_signature
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'confirm_appointment';


-- ---------------------------------------------------------------------
-- STEP 2: drop the unused confirm_appointment function.
--
-- Nothing in the website, Dr. Quack or other database functions calls it:
-- confirming appointments goes through admin_bulk_confirm_appointments.
-- Logged-in users could still call it directly, so removing it also
-- closes an unused door. Safe to run even if it is already gone.
-- ---------------------------------------------------------------------
drop function if exists public.confirm_appointment(uuid);


-- ---------------------------------------------------------------------
-- STEP 3: drop the old "Den" chat tables.
--
-- The website no longer uses them: Dr. Quack replaced Den. Only the old
-- den-chat Edge Function reads them, and nothing on the site calls it.
-- This PERMANENTLY deletes the old Den chat history inside them.
-- den_messages goes first because it points at den_conversations.
-- ---------------------------------------------------------------------

-- 3a. (read-only) See how many old chat rows you are about to delete.
select (select count(*) from public.den_conversations) as den_conversations_rows,
       (select count(*) from public.den_messages)      as den_messages_rows;

-- 3b. Delete the two tables.
drop table if exists public.den_messages;
drop table if exists public.den_conversations;


-- ---------------------------------------------------------------------
-- DO NOT DROP these, even though they look old or empty:
--   dentist_time_off   -> empty, but get_available_slots (booking page,
--       home page, admin, Dr. Quack), is_dentist_available and the
--       reschedule functions read it. Dropping it breaks booking.
--   appointment_events -> history log written by the admin email Retry button.
--   ai_rate_limits     -> stops people spamming Dr. Quack.
-- ---------------------------------------------------------------------
