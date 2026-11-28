# DentaCare Clinic

Patient website for DentaCare Clinic: clinic information, online
appointment booking, patient accounts (email or Google) and a staff
dashboard.

- **Frontend:** HTML, CSS and JavaScript (ES modules), no build step
- **Backend:** Node.js + Express.js server (`backend/`) that serves the
  website and a JSON REST API under `/api`
- **Database:** Supabase (PostgreSQL, authentication, row-level security,
  database functions, Edge Functions for the Robi assistant and emails)

## Team & Roles

| Member | Role | Responsibilities |
|---|---|---|
| _Rheywen M. De Guzman_ | Team Lead / Backend Developer | Project planning and task assignment; Node.js/Express server and REST API (`backend/`); Edge Functions; integration and testing |
| _Bianca A. Montalbo_ | Frontend Developer | Page layouts and styling (`frontend/`); responsive design; forms, dashboard charts and user interactions |
| _Jade Jagger M. Casalme_ | Database Administrator | Database design and migrations (`supabase/migrations/`); row-level security and database functions; seed data and backups |

## Quick start

```powershell
npm install
npm run dev          # http://localhost:8080  (website + API)
```

Check that the API and database are reachable:
http://localhost:8080/api/health

First time on a new computer or Supabase project? Follow
[docs/setup.md](docs/setup.md).

## How it fits together

```text
Browser ──► Express server (backend/server.js, port 8080)
              ├── /            website files from frontend/
              └── /api/*       REST API (backend/routes/) ──► Supabase Postgres
Browser ──► Supabase Auth      log in / sign up (email or Google)
```

The Express API checks every request (valid ids, dates, email, message
length), calls the database, and answers in JSON. Errors always come back
in one shape: `{ "error": { "code": "...", "message": "..." } }`.

## REST API

| Method | Route | What it does |
|---|---|---|
| GET | `/api/health` | Server and database status |
| GET | `/api/clinic` | Clinic info, services and dentists (with weekly schedules) in one call |
| GET | `/api/clinic/info` | Clinic name, address, phone, hours, map pin |
| GET | `/api/services` | Active services (`?featured=true` for the home page list) |
| GET | `/api/dentists` | Active dentists with their weekly schedules |
| GET | `/api/slots?dentistId=&serviceId=&date=` | Open appointment times for one dentist on one day |
| POST | `/api/appointments` | Book a visit. Needs `Authorization: Bearer <login token>`; body `{ dentistId, serviceId, startsAt, notes? }` |
| POST | `/api/inquiries` | Contact form message; body `{ name, email, phone?, subject?, message }`. Limited to 5 per minute per visitor |

Which pages use it: Home, About, Services and Contact load clinic data
from `/api/clinic`; the booking page loads dentists, services and open
times and books through the API; the contact form posts to
`/api/inquiries`. Staff dashboard actions go straight to Supabase, where
row-level security checks the staff role.

## Project structure

```text
DentaCare/
├── backend/                   Node.js + Express.js server
│   ├── server.js              Starts the server (reads PORT from .env)
│   ├── app.js                 Builds the Express app: middleware, /api routes, static website
│   ├── routes/                health, clinic (info/services/dentists), appointments (slots/booking), inquiries
│   ├── middleware/            Request log, security headers, rate limit, login check, 404s, error handler
│   ├── lib/                   Supabase clients, input validation, HttpError
│   └── scripts/               Live Supabase connection & Edge Function health verifier
├── frontend/                  The website (served by Express)
│   ├── index.html             Home
│   ├── 404.html               Not-found page
│   ├── pages/                 Public pages: about, services, contact, appointment (booking)
│   ├── account/               Login, sign-up, complete-profile, welcome, reset-password, portal
│   ├── admin/                 Staff dashboard (index.html) & patient profile (patient.html)
│   └── assets/
│       ├── css/               base, layout, components + components/ (AI) + pages/
│       ├── js/
│       │   ├── core/          Config, API client (api.js), Supabase client, routes, auth, errors, format
│       │   ├── components/    Layout, header-auth, toast, drawer, calendar-export, Robi assistant
│       │   └── pages/         Page controllers + admin modules (billing, stock, records, analytics)
│       └── images/            brand/ (logo), photos/
├── supabase/                  Supabase CLI project
│   ├── migrations/            SQL migrations (schema, RLS, RPCs, notifications, AI)
│   ├── seed.sql               Sample clinic, service, dentist and schedule data
│   └── functions/             Deno Edge Functions (robi, send-appointment-email, appointment-reminders)
├── src/api/                   Reusable Supabase data/RPC client helpers
├── tests/                     Node test suites (API, frontend contracts, security, CSS, Edge Functions)
├── docs/                      Setup and architecture guides
├── .env.example               Optional settings (PORT, Supabase URL/key)
└── package.json               npm scripts and dependencies
```

## npm scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the Express server at http://localhost:8080, restarting when `backend/` changes |
| `npm start` | Start the Express server (no auto-restart) |
| `npm test` | Run all API, frontend, security, CSS, DOM, and Edge Function tests |
| `npm run verify` | Check the live backend has every table, column, RPC, and Edge Function |
| `npm run db:link` | Link this folder to the Supabase project (once per computer) |
| `npm run db:push` | Apply new database migrations in `supabase/migrations/` to the live project |
| `npm run db:status` | Compare local migrations with the live project |
| `npm run fn:serve` | Run Supabase Edge Functions locally |
| `npm run fn:deploy` | Deploy Edge Functions under `supabase/functions/` |

## Documentation

- [docs/setup.md](docs/setup.md): install, connect Supabase, configure sign-in, troubleshooting
- [docs/architecture.md](docs/architecture.md): how the code is organised, page map, API, account flow, database
