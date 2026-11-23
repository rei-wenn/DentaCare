# DentaCare Clinic

Patient website for DentaCare Clinic: clinic information, online
appointment booking, patient accounts (email or Google) and a staff
dashboard. Static HTML/CSS/JavaScript frontend, Supabase backend
(Postgres, authentication, row-level security). No build step.

## Quick start

```powershell
npm install
npm run dev          # http://localhost:8080
```

First time on a new computer or Supabase project? Follow
[docs/setup.md](docs/setup.md).

## Project structure

```text
DentaCare/
├── frontend/                  The website (deploy this folder)
│   ├── index.html             Home
│   ├── 404.html               Not-found fallback (<base href="/" />)
│   ├── pages/                 Public pages: about, services, contact, appointment (booking)
│   ├── account/               Login, sign-up, complete-profile, welcome, reset-password, portal
│   ├── admin/                 Staff dashboard (index.html) & patient profile (patient.html)
│   ├── assets/
│   │   ├── css/               base, layout, components + components/ (AI) + pages/
│   │   ├── js/
│   │   │   ├── core/          Config, Supabase PKCE client, routes, auth, errors, realtime, format
│   │   │   ├── components/    Layout, header-auth, toast, drawer, calendar-export, Dr. Quack (one assistant: patient + staff modes)
│   │   │   └── pages/         Page controllers + modular admin modules (billing, stock, records)
│   │   └── images/            brand/ (logo), photos/ (responsive WebP + JPG sets)
│   └── serve.json             Local dev-server settings
├── supabase/                  Canonical Supabase CLI project
│   ├── config.toml            Local auth, DB, and Edge Function configuration
│   ├── migrations/            Append-only SQL migrations (schema, RLS, RPCs, notifications, AI)
│   ├── seed.sql               Idempotent clinic, service, dentist, and schedule seed data
│   └── functions/             Deno Edge Functions (dr-quack, send-appointment-email, appointment-reminders)
├── src/api/                   Reusable Supabase data/RPC client helpers
├── backend/scripts/           Live Supabase connection & Edge Function health verifier
├── tests/                     Node test suites (frontend contracts, security, CSS, and backend Edge Functions)
├── docs/                      Setup and architecture guides
├── .editorconfig  .env.example  .gitignore
├── package.json               npm scripts
└── README.md
```

## npm scripts

| Command | What it does |
|---|---|
| `npm run dev` | Serve the website at http://localhost:8080 |
| `npm test` | Run all frontend, security, CSS, DOM, and backend Edge Function tests |
| `npm run verify` | Check the live backend has every table, column, RPC, and Edge Function |
| `npm run db:link` | Link this folder to the Supabase project (once per computer) |
| `npm run db:push` | Apply new database migrations in `supabase/migrations/` to the live project |
| `npm run db:status` | Compare local migrations with the live project |
| `npm run fn:serve` | Run Supabase Edge Functions locally |
| `npm run fn:deploy` | Deploy Edge Functions under `supabase/functions/` |

## Documentation

- [docs/setup.md](docs/setup.md): install, connect Supabase, configure sign-in, troubleshooting
- [docs/architecture.md](docs/architecture.md): how the code is organised, page map, account flow, database
