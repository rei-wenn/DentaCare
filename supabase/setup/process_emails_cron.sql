-- Run process-emails every minute so queued appointment emails go out automatically.
--
-- Run once in the Supabase SQL Editor, AFTER:
--   1. setting the function secret:  INTERNAL_WEBHOOK_SECRET (see the setup steps)
--   2. replacing PASTE_THE_SAME_SECRET_HERE below with that exact value
--      (in the SQL Editor only; keep this file in the repo with the placeholder).
-- The secret is stored in Supabase Vault, so it never appears in the cron job's text.
-- Safe to re-run: it replaces the stored secret and the job.

-- pg_cron schedules the job; pg_net lets Postgres make the HTTP call.
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 1. Store the secret in Vault (replacing an older copy if there is one).
delete from vault.secrets where name = 'internal_webhook_secret';
select vault.create_secret('PASTE_THE_SAME_SECRET_HERE', 'internal_webhook_secret');

-- 2. Remove older email jobs, then schedule process-emails every minute.
select cron.unschedule(jobid) from cron.job
where jobname in ('send-appointment-emails', 'process-emails');

select cron.schedule(
  'process-emails',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://czlqntzkjtwgysfbyogr.supabase.co/functions/v1/process-emails',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-webhook-secret', (
        select decrypted_secret from vault.decrypted_secrets
        where name = 'internal_webhook_secret'
      )
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000
  );
  $$
);

-- Check the job:            select jobname, schedule, active from cron.job;
-- Did the job fire?         select status, start_time from cron.job_run_details
--                           order by start_time desc limit 5;
-- What did the function say? select status_code, left(content::text, 300), created
--                           from net._http_response order by created desc limit 5;
-- Stop it:                  select cron.unschedule('process-emails');
