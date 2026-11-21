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
| About | `pages/about.html` | — | `pages/about.css` |
| Services | `pages/services.html` | `components/service-modal.js` | `pages/services.css` |
| Contact | `pages/contact.html` | — | `pages/contact.css` |
| Book an appointment | `pages/appointment.html` | `pages/booking.js` | `pages/booking.css` |
| Log in | `account/login.html` | `pages/login.js` | `pages/account.css` |
| Sign up | `account/signup.html` | `pages/signup.js` | `pages/account.css` |
| Choose a username | `account/complete-profile.html` | `pages/complete-profile.js` | `pages/account.css` |
| Welcome | `account/welcome.html` | `pages/welcome.js` | `pages/account.css` |
| Staff dashboard | `admin/index.html` | `pages/admin.js` | `pages/admin.css` |
| Patient profile (staff) | `admin/patient.html` | `pages/admin.js` | `pages/admin.css` |

Script and style paths are under `frontend/assets/js/` and `frontend/assets/css/`.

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

Migrations are history: never edit or delete one that has been applied.
Every change is a new, later-dated file (`npx supabase migration new name`).

Functions the website calls:

| Function | Who | Purpose |
|---|---|---|
| `get_available_slots` | anyone | Open times for a dentist, day and service |
| `suggest_alternative_dentists` | anyone | Other dentists free at the same time |
| `book_appointment` | patients | Creates a pending appointment |
| `cancel_appointment` | patients | Cancels the caller's own appointment |
| `username_available` | anyone | Sign-up username check |
| `check_email_status` | anyone | Sign-up / login messages (exists, Google-only, confirmed) |
| `set_my_username` | signed in | Google users choose a username |
| `admin_dashboard_stats`, `admin_reports`, `admin_today_schedule`, `admin_set_appointment_status`, `get_patient_details` | admins | Staff dashboard |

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
