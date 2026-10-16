# DentaCare (Supabase backend + static website)

```text
DentaCare/
  frontend/                 Website (no build step — see frontend/README.md)
    index.html, about.html, services.html, contact.html,
    login.html, signup.html, appointment.html, admin.html (staff only)
    assets/css/             Styling
    assets/js/              Supabase wiring (supabase.js, script.js,
                            account.js, booking.js)
    assets/images/          Site photos (drop them here)
  src/api/                  Backend API helpers (copy into a framework
                            frontend if you ever migrate off static HTML)
    supabaseClient.js       Client init (Vite/Node env vars)
    auth.js                 Sign up / login / Google / profile
    appointments.js         Slots, booking, confirm/cancel, walk-ins, reschedule
    content.js              Clinic info, services, dentists
    admin.js                Dashboard stats, reports, schedules, patients
    billing.js              Bills, payments, outstanding, revenue
    inventory.js            Stock in/out, alerts
    medicalRecords.js       Patient records + documents
  supabase/
    migrations/             Apply in filename order (timestamped):
      20261012000000_tables.sql        Types + base tables
      20261012000001_admin_stats.sql   Functions (booking, availability)
      20261012000002_security_rules.sql  Row-level security
      20261013000000_sync_full_schema.sql  Walk-ins, inventory, billing,
                                           payments, medical records
      20261013000001_new_tables_rls.sql    RLS for the new tables
      20261014000000_flow_alignment.sql    Flowchart extras (reports,
                                           walk-in queue, stock alerts)
    seed.sql                Clinic info, 8 services, 3 dentists, Mon-Sat hours
  scripts/
    verify-connection.mjs   Backend health check (`npm run verify`)
```

## Run the website

```powershell
cd frontend
python -m http.server 8080
# open http://localhost:8080
```

## Backend setup

1. `npm i @supabase/supabase-js` and `npm i -g supabase`
2. `supabase login` -> `supabase init` -> `supabase link --project-ref YOUR_REF`
3. `supabase db push` (applies `supabase/migrations/*` in order), then run
   `supabase/seed.sql` in the Dashboard SQL Editor
4. Dashboard -> Authentication -> Providers: enable Email and Google
   Dashboard -> Authentication -> URL Configuration: add your site URL +
   redirect URLs (for local dev: `http://localhost:8080/appointment.html`)
5. Make yourself admin (SQL Editor, after signing up once):
   update public.profiles set role = 'admin' where email = 'YOUR_EMAIL';
6. Copy `.env.example` to `.env` and fill in your project URL + anon key
7. `npm run verify` to check the connection

## Troubleshooting

- `db push` complains about migrations "to be inserted before the last
  migration on remote": run `npx supabase db push --include-all` instead.
  All migrations in this repo are idempotent, so re-running them is safe.
- Booking still fails with `invalid input value for enum appointment_status`:
  the live enum lost labels during manual edits. Check it with:
  ```sql
  select enumlabel from pg_enum e
  join pg_type t on t.oid = e.enumtypid
  where t.typname = 'appointment_status' order by e.enumsortorder;
  ```
  It must contain pending, confirmed, cancelled, completed, no_show.
  Re-add any missing label with (run alone, outside a transaction):
  `alter type public.appointment_status add value 'confirmed';`
