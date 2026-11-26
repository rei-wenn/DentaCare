# DentaCare website (frontend)

Static site with no build step. Serve the folder over HTTP and open it.

## Run it

```powershell
npm run dev          # from the repo root (serves this folder on port 8080)
# or: cd frontend; python -m http.server 8080
# open http://localhost:8080
```

> Open via `http://localhost:…`, not `file://`. ES modules and Google
> sign-in do not work from `file://`.

## Layout

```text
frontend/
  index.html             Home (3D tooth hero, services, how it works)
  account/
    signup.html          Create an account (username, email, password, or Google)
    complete-profile.html Google users choose a username
    welcome.html         Welcome message after the account is created
    login.html           Log in (email or Google)
  pages/
    about.html           About + dental team (?dentist=d1/d2/d3 deep-links to booking)
    services.html        All services
    contact.html         Contact + map
    appointment.html     Book + view your appointments (account required)
  admin/
    index.html           Staff dashboard (admin only)
    patient.html         Patient profile for staff (admin only)

  assets/css/
    base.css             Tokens, reset, typography, buttons and form controls
    layout.css           Header, footer, page heroes and responsive rules
    components.css       Service cards, photo pop-up, about block and messages
    pages/               One stylesheet per page (home, about, account, ...)

  assets/js/
    core/                Shared by every page. Change things here once.
      config.js          Public site configuration
      supabase.js        Backend connection (URL + publishable key)
      auth.js            Session, profile, "where to go after login"
      routes.js          Every page address in one place
      errors.js          EVERY user-facing error message (edit wording here)
      validate.js        Username / email / password rules + email domain check
      form.js            Show field errors, form messages, busy buttons
      format.js          Dates, times, pesos
    components/          Shared across pages
      site-layout.js     Header nav + footer markup (edit links/address here)
      header-auth.js     Swaps Sign Up / Log In for "Hi, username" + Log Out
      service-modal.js   Service details pop-up (index, services)
      clinic-map.js      Contact page map: Leaflet + "Locate me" route to the clinic
    pages/               One script per page
      home.js            index.html hero tooth, services, dentists
      signup.js          account/signup.html
      complete-profile.js account/complete-profile.html
      welcome.js         account/welcome.html
      login.js           account/login.html
      booking.js         pages/appointment.html
      admin.js           admin/index.html and admin/patient.html (staff gate,
                         analytics, records, stock and patient profile)

  assets/images/
    brand/favicon.jpg    Browser tab icon
    photos/              Site photos with a replace-in-place README
```

Pages in `account/`, `pages/` and `admin/` set `<base href="../" />`, so every
link and asset path is written relative to the site root. They load the layout
first, then the page script, at the bottom of `<body>`:

```html
<script type="module" src="assets/js/components/site-layout.js"></script>
<script type="module" src="assets/js/components/header-auth.js"></script>
<script type="module" src="assets/js/pages/THIS-PAGE.js"></script>
```

## Adding a page

1. Copy `pages/contact.html`, keep its `<base>` tag, `header-slot`,
   `footer-slot` and the two layout scripts.
2. Put its logic in `assets/js/pages/your-page.js`, importing what it needs
   from `../core/`.
3. Add its address to `assets/js/core/routes.js` and its link to
   `assets/js/components/site-layout.js`.

## Backend connection

One place: `assets/js/core/supabase.js`. The key is the publishable key, safe
in frontend code; row-level security in `supabase/migrations/` enforces
access. Sign-up and Google sign-in redirect URLs must be allowlisted in
Supabase (see the root README, Backend setup step 5).

## Finding things

Code files are split into numbered `PART` banners. Press Ctrl+F and search
`PART 3` (or any number) to jump there. Examples: `pages/booking.js` PART 4 is
time slots, PART 6 is confirm booking; `core/errors.js` PART 1 is the list of
messages.
