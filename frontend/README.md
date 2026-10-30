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
  index.html             Home (hero video, services, how it works)
  about.html             About + dental team (?dentist=d1/d2/d3 deep-links to booking)
  services.html          All services
  contact.html           Contact + map
  signup.html            Create an account (username, email, password, or Google)
  complete-profile.html  Google users choose a username
  welcome.html           Welcome message after the account is created
  login.html             Log in (email or Google)
  appointment.html       Book + view your appointments (account required)
  admin.html             Staff dashboard (admin only)

  assets/css/style.css   All styling (sections marked with /* ---- Name ---- */)

  assets/js/
    core/                Shared by every page. Change things here once.
      supabase.js        Backend connection (URL + publishable key)
      auth.js            Session, profile, "where to go after login"
      errors.js          EVERY user-facing error message (edit wording here)
      validate.js        Username / email / password rules + email domain check
      form.js            Show field errors, form messages, busy buttons
      format.js          Dates, times, pesos
    layout/              Header + footer on every page
      layout.js          Header nav + footer markup (edit links/address here)
      boot.js            Draws the header/footer first (works even offline)
      header-auth.js     Swaps Sign Up / Log In for "Hi, username" + Log Out
    pages/               One script per page
      home.js            index.html hero video
      service-modal.js   Service details pop-up (index, services)
      signup.js          signup.html
      complete-profile.js complete-profile.html
      welcome.js         welcome.html
      login.js           login.html
      booking.js         appointment.html
      admin.js           admin.html

  assets/images/         Site photos: favicon.jpg, about.jpg, welcome-bg.jpg,
                         checkup.jpg, fillings.jpg, braces.jpg, whitening.jpg,
                         extraction.jpg, xray.jpg, rootcanal.jpg, dentures.jpg,
                         dentist1-3.jpg, clinic1-3.jpg. Missing photos fall
                         back to flat placeholders.
```

Every page loads its scripts the same way, at the bottom of `<body>`:

```html
<script type="module" src="assets/js/layout/boot.js"></script>
<script type="module" src="assets/js/layout/header-auth.js"></script>
<script type="module" src="assets/js/pages/THIS-PAGE.js"></script>
```

## Adding a page

1. Copy `contact.html`, keep the `header-slot`, `footer-slot` and the two
   layout scripts.
2. Put its logic in `assets/js/pages/your-page.js`, importing what it needs
   from `../core/`.
3. Add it to the nav in `assets/js/layout/layout.js` if it should be linked.

## Backend connection

One place: `assets/js/core/supabase.js`. The key is the publishable key, safe
in frontend code; row-level security in `backend/supabase/migrations/` enforces
access. Sign-up and Google sign-in redirect URLs must be allowlisted in
Supabase (see the root README, Backend setup step 5).

## Finding things

Code files are split into numbered `PART` banners. Press Ctrl+F and search
`PART 3` (or any number) to jump there. Examples: `pages/booking.js` PART 4 is
time slots, PART 6 is confirm booking; `core/errors.js` PART 1 is the list of
messages.
