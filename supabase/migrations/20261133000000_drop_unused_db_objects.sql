-- Remove database objects nothing uses anymore.

-- confirm_appointment(uuid) is no longer called by the website, Dr. Quack or any
-- other SQL function: confirming goes through admin_bulk_confirm_appointments.
-- It was still executable by every logged-in user, so drop it.
drop function if exists public.confirm_appointment(uuid);

-- The old Den chat tables. Dr. Quack replaced Den; on a database where
-- 20261129000000 already renamed them to assistant_*, these are no-ops.
drop table if exists public.den_messages;
drop table if exists public.den_conversations;
