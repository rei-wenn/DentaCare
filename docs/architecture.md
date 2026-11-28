# Architecture

## Overview

```text
Browser ──► Express server (backend/server.js)
              ├── /        static website (frontend/)
              └── /api/*   REST API (backend/routes/) ─────┐
Browser ──► Supabase Auth (email + Google)                  ▼
Browser ──► Supabase (staff dashboard, account RPCs) ──► Postgres: tables,
                                                         row-level security,
                                                         functions (supabase/migrations/)
            Edge Functions (supabase/functions/): Robi, emails, reminders
```

The Node.js/Express server does two jobs on one port: it serves the
website and it answers the JSON API used for public clinic data, open
times, booking and the contact form. The API checks every request's input,
calls Supabase with the publishable key and answers in JSON.

Security is still enforced in the database: row-level security decides
what each user can read, and every write that matters (booking, cancelling,
choosing a username, staff actions) goes through a database function that
checks the caller first. For booking, the API forwards the patient's own
login token, so the database sees the real patient. Staff dashboard and
account pages call Supabase directly under the same rules.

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
| Staff dashboard | `admin/index.html` | `pages/admin.js`, `pages/admin-billing.js`, `pages/admin-stock.js`, `pages/admin-records.js` | `pages/admin.css`, `components/robi.css` |
| Patient profile (staff) | `admin/patient.html` | `pages/admin.js`, `pages/admin-records.js`, `pages/admin-billing.js` | `pages/admin.css` |
| Not found | `404.html` | `components/site-layout.js`, `components/header-auth.js` | — |

Script and style paths are under `frontend/assets/js/` and `frontend/assets/css/`.
Every page automatically mounts **Robi**, the one AI assistant, via `components/site-layout.js`. See [AI assistant](#ai-assistant-robi) below.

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

## Backend (`backend/`)

| File | Responsibility |
|---|---|
| `server.js` | Reads `.env`, starts the app on `PORT` (default 8080), stops cleanly |
| `app.js` | `createApp()`: middleware, `/api` routes, static website, 404s, error handler |
| `routes/health.js` | `GET /api/health`: server + database status |
| `routes/clinic.js` | `GET /api/clinic`, `/api/clinic/info`, `/api/services`, `/api/dentists` |
| `routes/appointments.js` | `GET /api/slots` (open times), `POST /api/appointments` (login required) |
| `routes/inquiries.js` | `POST /api/inquiries` (contact form, rate limited) |
| `middleware/index.js` | Request log, security headers, rate limit, `requireAuth`, 404s, JSON error handler |
| `lib/validate.js` | Input rules (ids, dates, email, phone, message length) |
| `lib/http-error.js` | `HttpError` and translation of Supabase errors to HTTP status codes |
| `lib/supabase.js` | Public client and per-user client (forwards the login token) |

Request flow: `request → logger → security headers → JSON body parser →
route (validate → Supabase → JSON) → error handler`. Every error is
`{ "error": { "code", "message", "details"? } }` with a matching status
(400 bad input, 401 not logged in, 404 unknown route, 429 too many
requests, 503 database unreachable, 500 unexpected; internals are never
sent to the browser). Database rule errors such as `DENTIST_UNAVAILABLE`
pass through, and `core/errors.js` turns them into plain sentences.

On the website, `core/api.js` is the API client. Its helpers return
`{ data, error }` like the Supabase client, and if the site is opened
without the Express server (a plain static host), they fall back to calling
Supabase directly so the pages keep working.

Tests: `tests/backend/express-api.test.js` runs the app on a random port
with a fake database and covers every route and error path.

## Frontend code (`frontend/assets/js/`)

| Folder / file | Responsibility |
|---|---|
| `core/config.js` | Supabase project URL and publishable key |
| `core/api.js` | Client for the Express API (`/api/*`), with direct-Supabase fallback |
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
| `20261126000000_robi.sql` | `agent_runs`, `agent_steps`, `admin_audit_logs` |
| `20261127000000_cross_plan_alignment.sql` | Cross-plan alignment: `is_dentist_available` 4-arg fix, `email_outbox` & realtime reconciliation, Google OAuth avatar sync |
| `20261129000000_unified_robi.sql` | Renames Den tables to `assistant_conversations` / `assistant_messages`, adds `assistant_role` + `public.assistant_role()`, role-scoped conversation RLS |

Migrations are history: never edit or delete one that has been applied.
Every change is a new, later-dated file (`npx supabase migration new name`).

## Edge Functions (`supabase/functions/`)

| Function | Auth | Purpose |
|---|---|---|
| `robi` | Anyone; role resolved per request from the JWT + `profiles.role` | The one AI assistant. Patient mode (guests, patients): prompt-injection guardrails, rate limits, HMAC confirmation tokens for mutations. Staff mode (admins): Plan → Inspect → Approve runs, idempotent step execution, `admin_audit_logs` |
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
| `admin_dashboard_stats`, `admin_reports`, `admin_today_schedule`, `admin_set_appointment_status`, `admin_bulk_confirm_appointments`, `admin_reschedule_appointment`, `admin_create_walk_in`, `admin_adjust_inventory`, `admin_create_bill`, `admin_record_payment`, `get_patient_details` | admins | Staff dashboard & Robi operational RPCs |

### Privacy note

`check_email_status` lets the forms say "no account uses this email", which
also lets anyone test whether an email is registered (Supabase rate limits
apply). To hide it, make `explainLoginFailure` in `pages/login.js` return
"Email or password is incorrect" for every failure.

## AI assistant (Robi)

DentaCare has one assistant, **Robi**, with one chat interface and one
Edge Function. The signed-in user's Supabase role picks the mode:

| Role | Mode | Can do |
|---|---|---|
| Guest (signed out) | Patient | Services, dentists, hours, open times, send an inquiry; use the public pages for them (show, open, search, sort, close) |
| Patient | Patient | All of the above, plus own appointments, bills and treatment records; book, reschedule, cancel after confirming |
| Admin | Staff | Briefings, dashboard stats, appointments by date/patient/dentist, patient records, billing, revenue, inventory, inquiries; writes only after approval, every one audited |

```text
Browser: components/robi.js (shell: launcher, panel, messages, composer)
         ├─ robi-patient.js   patient mode: copy, starters, slot cards, confirmations
         ├─ robi-staff.js     staff mode: playbooks, plan stepper, approval cards
         ├─ robi-consent.js   "Shall I go ahead?": a spoken yes / no to a waiting change
         ├─ robi-voice.js     voice mode: speech-to-text + text-to-speech (on device)
         └─ robi-client.js    POST /functions/v1/robi (+ JWT, role hint, channel)
                │
Edge Function: supabase/functions/robi/index.ts
         1. verify JWT, read profiles.role  -> guest | patient | admin   (roles.ts)
         2. refuse a claimed role you don't hold (403), stale hint (409 ROLE_CHANGED)
         3. refuse actions/tools outside the role's list
         4. patient/handler.ts  or  admin/handler.ts  (own prompt, tools, rate limit)
                │  all queries use the caller's JWT
Postgres RLS: assistant_conversations / assistant_messages scoped to
              owner AND assistant_role = public.assistant_role();
              agent_runs, agent_steps, admin_audit_logs need is_admin()
```

- **How a reply is made.** Each message runs through a tool loop
  (`robi/agent.ts`): the model gets the conversation so far, today's
  Manila date and the role's tools. It calls tools, the results go back to it
  as native tool-result messages (`_shared/llm.ts`, Gemini or OpenAI), and it
  answers in its own words. That's up to 5 rounds per message, so it can do
  things like search a patient and then open their record. Patient changes
  come back as a Confirm card (only a tap sends the confirmation token, so the
  model can never confirm). Staff write tools become plan steps waiting for
  the admin's yes (said, or the Approve tap). Tool errors go back to the model so it can explain them. If no
  model is configured or the provider fails, the same tools still answer
  common questions from live data (`offlineReply`, `admin/summary.ts`), and
  greetings and small talk get a normal reply.
- **Separate contexts.** Each conversation is stored with the role it was
  created under. The server only continues a conversation for the same owner
  and role; the browser drops the conversation whenever the role changes
  (sign in, sign out, another account).
- **The browser never decides access.** It renders the mode it thinks
  applies, but the server re-resolves the role on every request and RLS
  checks every query.
- **Staff dashboard.** `admin.js` calls `attachStaffWorkspace()` to lend
  Robi its live data (offline answers). Robi has no button or view in the
  top bar: on Today he lives in his own card, and every other view shows the
  floating launcher orb in the corner, as on the public pages
  (`setLauncherHidden`).
- **Called by name.** "Hi Robi" opens the chat and answers out loud, as on
  the front desk, on every dashboard view but Today. There (`answersInPlace`)
  the voice conversation plays out in the Robi card, the chat left closed:
  it shows what was heard, then what Robi says, word by word as he speaks
  (`onCaption`, `onLiveChange`), and the card's mic starts or ends it. The
  conversation is in the chat too (the card's chat button opens it, where
  plans show as cards), and moving to another view carries it on in the
  chat there. "Hi Robi" on its own is a hello, never a command to press a button.
- **Opening it from a page.** Dispatch `dentacare:open-robi` with an
  optional `detail.prompt`; mark the button `data-robi-open`.
- **Text or voice.** A Text / Voice switch above the composer picks how to
  talk (remembered per browser). Voice mode adds a mic (browser speech
  recognition; the transcript is sent like a typed message), reads every
  reply aloud in a bright voice picked from the device's voices (a cheerful
  style for patients, a brisker one for staff), and adds Stop, Mute and a
  Play button on each reply. Replies always show in the chat too. Audio
  never leaves the device: the server receives text with
  `channel: 'voice'`, answers in a short spoken style
  (`robi/voice.ts`), returns a speakable `speech` copy and stores the
  channel on each `assistant_messages` row. Voice never confirms a patient's
  booking (that still needs the Confirm tap). A pause of 0.8 s after a bare
  "Hi Robi" lets a command follow it in the same breath. Browsers
  without speech recognition (e.g. Firefox) keep spoken replies and typing.
- **Using the site for the person (patient mode).** `robi-actions.js`
  does on the visitor's own screen what they could do with a tap on the
  public pages: open a treatment's details, close the window on top, show the
  dentists or one dentist, show / search / sort the treatment list, open the
  clinic photos, open an FAQ question (and read its answer), press a button
  or link by its label. Plain requests ("open the braces details", "show me
  the dentists") are recognised in the browser; anything phrased otherwise
  reaches the model, which can call the `page_action` tool (checked in
  `patient/tools.ts`, carried out in the browser). An action that belongs on
  another page moves there first and finishes on arrival. Robi never presses
  anything that books, confirms, sends, pays, cancels or signs out, never
  leaves the site, and never reads clinic data this way. A signed-in admin
  on the public pages gets the same actions.
- **Using the screen for staff (staff mode).** On the staff pages
  (`isStaffPage`: the dashboard and a patient's profile) a signed-in admin's
  Robi works from what the screen shows (`STAFF_PAGE_ACTIONS`): press a
  button by its label and row ("adjust lidocaine", "open the log for the
  gloves"), pick a filter option ("show low stock", "show unpaid bills"
  switches to Bills first), search ("search patients for Cruz"), sort a
  table, clear the search, close the window or slide-over on top. Clear
  commands run in the browser; a guess from the words alone runs only when
  the screen clearly has it, otherwise it goes on to the assistant. Robi reads
  the whole view, scrolled into sight or not: every row of a table and every
  button (`scanScreen`/`describeControls` with `whole`, up to 6,000
  characters, kept by the server up to 7,200). The assistant sees the same
  list of controls ("Controls Robi can use" in the screen scan) and can call
  its own `page_action` tool (`admin/tools.ts`, screen only: never a plan step
  or an audit entry). Robi never fills a form, and never follows a link off
  the website.
- **Asking first (staff mode).** `robi-consent.js`: staff can work
  hands-free. Nothing that changes the clinic's records runs on Robi's word.
  A plan from the assistant (a restock, a confirmation, a payment) or a button
  that changes records (Confirm, Complete, Mark…, Remove, Save, or any button
  in a window but Close) is described first, and Robi asks "Shall I go
  ahead?". The admin's next message answers it: "yes", "go ahead", "approve
  it", "sige" runs it (a plan through the same `/approve` route as the Approve
  tap, audited the same way); "no" or "cancel" drops it. Anything else lets
  the question go, so a later "okay" never approves anything; "approve it"
  said later, with a plan still waiting, makes Robi ask again. A button that
  opens the page's own "Are you sure?" window is read out ("The screen asks:
  Mark Juan Cruz as no-show? …") and its button is asked about the same way;
  "no" closes the window.
- **Interrupting.** `robi-interrupt.js`: "stop", "wait", "be quiet",
  "stop listening", "say that again", "mute", "switch to text", "new chat"
  are Robi's own controls, run in the browser at once, even mid-answer. While
  Robi talks (or works on an answer in a voice conversation) a small listener
  on desktop Chrome, Edge and Safari hears "stop" or "Robi, …" with a new
  question and cuts in; what Robi is saying is checked against what it hears,
  so his own voice never counts. The send button turns into Stop while an
  answer is coming. A stopped answer is dropped, never shown late.

## Adding a page

1. Copy `pages/contact.html` into the right folder; keep `<base href="../" />`,
   the `header-slot` / `footer-slot` and the two component scripts.
2. Add its address to `core/routes.js` (and to `NAV` in
   `components/site-layout.js` if it belongs in the menu).
3. Put its script in `js/pages/` and its styles in `css/pages/`.
