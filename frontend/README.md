# DentaCare website (frontend)

Static site — no build step. Just serve the folder over HTTP and open it.

## Run it

```powershell
cd frontend
python -m http.server 8080
# open http://localhost:8080
```

Or from the repo root: `npm run web` (uses `npx serve`).

> Open via `http://localhost:…`, not `file://` — ES modules and Google
> sign-in do not work from `file://`.

## Layout

```text
frontend/
  index.html        Home
  about.html        About + dental team (?dentist=d1/d2/d3 deep-links to booking)
  services.html     All services
  contact.html      Contact + map
  login.html        Log in (email or Google)
  signup.html       Create account
  appointment.html  Book + view your appointments (login required)
  admin.html        Staff dashboard (admin login required)
  assets/
    css/style.css   All styling
    js/supabase.js  Backend connection (URL + publishable key) and auth helpers
    js/layout.js    Shared header (nav + Sign Up / Log In buttons) and footer,
                    injected into every page — edit buttons/nav/copy here once
    js/layout-boot.js Dependency-free bootstrap that renders layout.js first,
                    so nav/buttons survive even a Supabase CDN outage
    js/script.js    Service modal + header sign-in state
    js/account.js   login.html / signup.html forms (no account → signup
                    prompt; admin → admin.html, patient → appointment.html)
    js/booking.js   appointment.html: dentists, services, slots, booking, list
    js/admin-page.js admin.html: stats, schedule, appointments + actions,
                    walk-ins, patients, bills, stock alerts
    images/         Site photos (frontend/assets/images/): favicon.jpg
                    (your tooth-shield logo, shown on browser tabs),
                    hero.jpg, about.jpg, welcome-bg.jpg (Welcome section
                    backdrop), checkup.jpg, fillings.jpg, braces.jpg,
                    whitening.jpg, extraction.jpg, xray.jpg, rootcanal.jpg,
                    dentures.jpg, dentist1-3.jpg, clinic1-3.jpg.
                    Missing photos fall back to flat placeholders.
```

## Backend connection

One place: `assets/js/supabase.js` (`SUPABASE_URL`, `SUPABASE_ANON_KEY`).
The key is the publishable key — safe in frontend code; row-level security
in `supabase/migrations/` enforces access.

Google sign-in needs its return URL allowlisted once:
Supabase Dashboard → Authentication → URL Configuration → add
`http://localhost:8080/appointment.html` (plus your hosted domain later).

## Finding things

Every code file is split into numbered `PART` banners. Press Ctrl+F and
search `PART 3` (or any number) to jump straight there. Examples:
`assets/js/booking.js` → PART 4 is time slots, PART 6 is confirm booking;
`src/api/admin.js` → PART 1 is dashboard stats, PART 7 is dentists.
HTML pages use `PART 1/2/3` for header slot, footer slot, scripts.
