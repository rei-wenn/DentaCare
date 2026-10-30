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
│   ├── pages/                 Public pages: about, services, contact, appointment (booking)
│   ├── account/               Login, sign-up, choose-username, welcome
│   ├── admin/                 Staff dashboard
│   ├── assets/
│   │   ├── css/               base, layout, components + one file per page in pages/
│   │   ├── js/
│   │   │   ├── core/          Config, Supabase client, routes, accounts, errors, validation
│   │   │   ├── components/    Header/footer, signed-in header, service pop-up
│   │   │   └── pages/         One script per page
│   │   └── images/            brand/ (logo), photos/ (site photos)
│   └── serve.json             Local dev-server settings
├── backend/
│   ├── supabase/              Supabase CLI project: config, migrations, seed data
│   └── scripts/               Health check for the live backend
├── docs/                      Setup and architecture guides
├── .editorconfig  .env.example  .gitignore
├── package.json               npm scripts
└── README.md
```

## npm scripts

| Command | What it does |
|---|---|
| `npm run dev` | Serve the website at http://localhost:8080 |
| `npm run verify` | Check the live backend has every table, column and function the site needs |
| `npm run db:link` | Link this folder to the Supabase project (once per computer) |
| `npm run db:push` | Apply new database migrations to the live project |
| `npm run db:status` | Compare local migrations with the live project |

## Documentation

- [docs/setup.md](docs/setup.md): install, connect Supabase, configure sign-in, troubleshooting
- [docs/architecture.md](docs/architecture.md): how the code is organised, page map, account flow, database
