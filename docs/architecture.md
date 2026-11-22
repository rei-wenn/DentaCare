# Architecture

## Overview

```text
Browser ── HTML pages (frontend/)
             │  assets/js/core/supabase.js
             ▼
        Supabase ── Auth (email + Google)
                 ── Postgres: tables, row-level security, functions
                    (supabase/migrations/)
                 ── Edge Functions (supabase/functions/)
```

The website talks to Supabase directly with the publishable key. Security is
enforced in the database: row-level security decides what each user can
read, and every write that matters (booking, cancelling, choosing a
username, staff actions) goes through a database function that checks the
caller first.

## Pages

| Page | File | Script | Page styles |
|---|---|---|---|
| Home | `index.html` | `pages/home.js`, `components/service-modal.js` | `pages/home.css` |
| About | `pages/about.html` | `pages/about.js` | `pages/about.css` |
| Services | `pages/services.html` | `pages/services.js`, `components/service-modal.js` | `pages/services.css` |
| Contact | `pages/contact.html` | `pages/contact.js` | `pages/contact.css` |
| Book an appointment | `pages/appointment.html` | `pages/booking.js` | `pages/booking.css` |
| Log in | `account/login.html` | `pages/login.js` | `pages/account.css` |
| Sign up | `account/signup.html` | `pages/signup.js` | `pages/account.css` |
| Choose a username | `account/complete-profile.html` | `pages/complete-profile.js` | `pages/account.css` |
| Welcome | `account/welcome.html` | `pages/welcome.js` | `pages/account.css` |
| Reset password | `account/reset-password.html` | `pages/reset-password.js` | `pages/account.css` |
| Patient portal | `account/portal.html` | `pages/portal.js` | `pages/portal.css` |
| Staff dashboard | `admin/index.html` | `pages/admin.js`, `pages/admin-billing.js`, `pages/admin-stock.js`, `pages/admin-records.js`, `components/dr-quack.js` | `pages/admin.css`, `components/dr-quack.css` |
| Patient profile (staff) | `admin/patient.html` | `pages/admin.js`, `pages/admin-records.js`, `pages/admin-billing.js` | `pages/admin.css` |
| Not found | `404.html` | `components/site-layout.js`, `components/header-auth.js` | — |

Script and style paths are under `frontend/assets/js/` and `frontend/assets/css/`.
Every non-admin page automatically mounts the **Den** patient assistant (`components/den-bot.js` + `components/den-widget.css`) via `components/site-layout.js`.

Every page also loads:

- `css/base.css`: colours, fonts, buttons, form controls
- `css/layout.css`: header, footer, page banner, shared sections
- `css/components.css`: pieces used on several pages (service cards, pop-up, panels)
- `js/components/site-layout.js`: draws the header and footer (no backend needed)
- `js/components/header-auth.js`: shows "Hi, name" / Log Out when signed in

## Links and paths

All page addresses live in `assets/js/core/routes.js`:

```js
ROUTES.book      // 'pages/appointment.html'
ROUTES.login     // 'account/login.html'
route(ROUTES.login, { next: ROUTES.book })  // 'account/login.html?next=pages%2Fappointment.html'
```

Pages inside `pages/`, `account/` and `admin/` start with
`<base href="../" />`, so every link, image and script path is written from
the site root on every page (`assets/css/base.css`, `pages/about.html`). To
move or rename a page, move the file and update `routes.js`.

## Frontend code (`frontend/assets/js/`)

| Folder / file | Responsibility |
|---|---|
| `core/config.js` | Supabase project URL and publishable key |
| `core/supabase.js` | The one shared Supabase client |
| `core/routes.js` | Page addresses |
| `core/auth.js` | Session, profile, where to go after login |
| `core/errors.js` | Every user-facing error message, and translation of Supabase errors |
| `core/validate.js` | Username, email and password rules, email-domain check |
| `core/form.js` | Field messages, form status messages, busy buttons |
| `core/format.js` | Dates, times, pesos |
| `components/` | Pieces used on many pages |
| `pages/` | One script per page |

Scripts are split into numbered `PART` sections; search for `PART 3` to jump.

## Patient account flow

```text
Sign up (email)   username + email + password
                  -> username free? email unused? email domain receives mail?
                  -> Supabase sends a confirmation email
                  -> link opens account/welcome.html
Sign up (Google)  Google -> account/complete-profile.html (choose username)
                  -> account/welcome.html
Welcome           "Welcome, <username>! You may now book an appointment."
                  [Book an appointment] [Continue to Home]
Log in            specific messages: no account / wrong password /
                  Google-only account / email not confirmed (+ resend)
Booking           signed out -> "You need an account to book"
                  no username -> account/complete-profile.html
                  database refuses too (PROFILE_INCOMPLETE)
```

After login: no username -> choose username; admin -> staff dashboard;
patient -> the page they were going to (default: booking).

## Database (`supabase/`)

| Migration | Adds |
|---|---|
| `20261012000000_tables.sql` | Types and base tables: profiles, clinic info, services, dentists, schedules, appointments |
| `20261012000001_admin_stats.sql` | Availability, booking and dashboard functions |
| `20261012000002_security_rules.sql` | Row-level security for the base tables |
| `20261013000000_sync_full_schema.sql` | Walk-ins, inventory, billing, payments, medical records |
| `20261013000001_new_tables_rls.sql` | Row-level security for those tables |
| `20261014000000_flow_alignment.sql` | Reports, walk-in queue, stock alerts, appointment status actions |
| `20261017000000_accounts_usernames.sql` | Usernames, sign-up/login checks, booking requires a username |
| `20261017000001_appointments_reconcile.sql` | Appointment status enum & booking reconciliation |
| `20261103000000_fix_booking_appointment_date.sql` | Manila date handling in booking RPC |
| `20261114000000_inquiries_and_age.sql` | Contact inquiries table & patient age profile column |
| `20261114000001_restore_rls_and_integrity.sql` | RLS hardening and referential integrity constraints |
| `20261116000000_profiles_age_grant.sql` | Profile age column grants |
| `20261122000000_hardening.sql` | Anti-double-booking exclusion index, status transition trigger, search_path hardening |
| `20261122000001_recreate_inventory_logs.sql` | Inventory audit log columns (`change_amount`, `old_quantity`, `new_quantity`) |
| `20261123000000_operational_rpcs.sql` | Atomic RPCs (`admin_create_bill`, `admin_record_payment`, `admin_adjust_inventory`, `admin_bulk_confirm_appointments`, `admin_create_walk_in`, reschedule RPCs) |
| `20261124000000_notifications.sql` | `appointment_events`, `email_outbox`, notification preference flags, outbox trigger |
| `20261125000000_den_ai.sql` | `den_conversations`, `den_messages`, `ai_rate_limits` |
| `20261126000000_dr_quack.sql` | `agent_runs`, `agent_steps`, `admin_audit_logs` |
| `20261127000000_cross_plan_alignment.sql` | Cross-plan alignment: `is_dentist_available` 4-arg fix, `email_outbox` & realtime reconciliation, Google OAuth avatar sync |

Migrations are history: never edit or delete one that has been applied.
Every change is a new, later-dated file (`npx supabase migration new name`).

## Edge Functions (`supabase/functions/`)

| Function | Auth | Purpose |
|---|---|---|
| `den-chat` | Public / Patient JWT (RLS) | Patient AI assistant ("Den") with prompt-injection guardrails, sliding-window rate limits, and HMAC confirmation tokens for mutations |
| `dr-quack-agent` | Admin JWT (`is_admin()`) | Multi-step staff copilot ("Dr. Quack") with Plan → Inspect → Approve workflow, idempotent step execution, and `admin_audit_logs` |
| `send-appointment-email` | Webhook secret or Admin JWT | Processes `email_outbox` via Resend with Asia/Manila templates, RFC 5545 `.ics` attachments, retry caps, and explicit admin manual retries |
| `appointment-reminders` | Webhook secret (`pg_cron`) | Scans upcoming confirmed visits in the 23h–25h window and enqueues 24-hour reminder emails |

Functions the website calls:

| Function | Who | Purpose |
|---|---|---|
| `get_available_slots` | anyone | Open times for a dentist, day and service |
| `suggest_alternative_dentists` | anyone | Other dentists free at the same time |
| `book_appointment` | patients | Creates a pending appointment |
| `patient_reschedule_appointment` | patients | Moves caller's own upcoming appointment atomically |
| `cancel_appointment` | patients | Cancels the caller's own appointment |
| `username_available` | anyone | Sign-up username check |
| `check_email_status` | anyone | Sign-up / login messages (exists, Google-only, confirmed) |
| `set_my_username` | signed in | Google users choose a username |
| `admin_dashboard_stats`, `admin_reports`, `admin_today_schedule`, `admin_set_appointment_status`, `admin_bulk_confirm_appointments`, `admin_reschedule_appointment`, `admin_create_walk_in`, `admin_adjust_inventory`, `admin_create_bill`, `admin_record_payment`, `get_patient_details` | admins | Staff dashboard & Dr. Quack operational RPCs |

### Privacy note

`check_email_status` lets the forms say "no account uses this email", which
also lets anyone test whether an email is registered (Supabase rate limits
apply). To hide it, make `explainLoginFailure` in `pages/login.js` return
"Email or password is incorrect" for every failure.

## Adding a page

1. Copy `pages/contact.html` into the right folder; keep `<base href="../" />`,
   the `header-slot` / `footer-slot` and the two component scripts.
2. Add its address to `core/routes.js` (and to `NAV` in
   `components/site-layout.js` if it belongs in the menu).
3. Put its script in `js/pages/` and its styles in `css/pages/`.
