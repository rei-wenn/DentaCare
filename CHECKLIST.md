# DentaCare Frontend Implementation Checklist

> Generated from [`frontend.md`](./frontend.md) and completed across all 7 phases.
>
> **Legend:**
> - `[x]` Done
> - `[ ]` To do
> - **`create`** — new file(s) to create
> - **`change`** — existing file(s) to edit

---

## Status Summary

All **Phases 0–7** are implemented and verified (`npm test` passing across DOM contracts, CSS quality `>= 0.75rem`, asset integrity/case-sensitivity & `< 180 KB` responsive variants, security/zero-native-dialog checks, and unit tests).

> [!NOTE]
> **Backend RPC dependencies to coordinate:** Frontend modules gracefully fall back when optional future RPCs (`patient_reschedule_appointment`, `admin_reschedule_appointment`, `adjust_inventory_stock`) or `profiles` email preference columns are not yet migrated in `supabase/migrations/`.

---

## Phase 0 — Existing Foundation (Already Implemented on `master`)

- [x] **`change`** Core static multi-page HTML/CSS/ESM architecture with zero build step (`frontend/index.html`, `frontend/pages/*`, `frontend/account/*`, `frontend/admin/*`)
- [x] **`change`** Baseline mint-and-teal palette, `Bricolage Grotesque` + `Figtree` typography, `:focus-visible` outline ring, and base `prefers-reduced-motion` rules (`frontend/assets/css/base.css`, `frontend/assets/css/layout.css`)
- [x] **`change`** Asia/Manila timezone-safe formatting helpers (`fmtDate`, `fmtTime`, `todayInManila`, `dayOfWeek`, `peso`) (`frontend/assets/js/core/format.js`)
- [x] **`change`** Centralized route map and query helper (`frontend/assets/js/core/routes.js`)
- [x] **`change`** Shared header/footer layout injector and signed-in header auth state (`frontend/assets/js/components/site-layout.js`, `frontend/assets/js/components/header-auth.js`)
- [x] **`change`** Home hero looping clinic video with `hero-rise` animation (`frontend/index.html`, `frontend/assets/css/pages/home.css`, `frontend/assets/js/pages/home.js`)
- [x] **`change`** Baseline `<dialog id="serviceModal">` service detail popup (`frontend/index.html`, `frontend/pages/services.html`, `frontend/assets/js/components/service-modal.js`)
- [x] **`change`** Contact inquiry form saving to `public.inquiries` with signed-in user prefill (`frontend/pages/contact.html`, `frontend/assets/js/pages/contact.js`)
- [x] **`change`** Core patient booking flow (auth gate, live dentists/services, `get_available_slots`, review step, `book_appointment`, `suggest_alternative_dentists`, 20-item appointment sidebar with cancel) (`frontend/pages/appointment.html`, `frontend/assets/js/pages/booking.js`)
- [x] **`change`** Email & Google authentication pages (login, signup with username/age/domain checks, complete-profile username setup, welcome page) (`frontend/account/login.html`, `signup.html`, `complete-profile.html`, `welcome.html`, `frontend/assets/js/core/auth.js`)
- [x] **`change`** Baseline `.status-pill` classes shared by booking and admin (`frontend/assets/css/components.css`)
- [x] **`change`** Admin dashboard shell with 7 sidebar views (`Overview`, `Analytics`, `Appointments`, `Patients`, `Bills & payments`, `Stock`, `Inquiries`), KPI grid, today's schedule, walk-in queue display, stock alerts, charts, and patient profile page (`frontend/admin/index.html`, `frontend/admin/patient.html`, `frontend/assets/js/pages/admin.js`, `frontend/assets/css/pages/admin.css`)

---

## Phase 1 — Design System, Shared Components & Core Infrastructure

### Design Tokens, Surfaces, Motion & Accessibility
- [x] **`change`** Upgrade palette & 4-tier semantic surface hierarchy tokens (`--teal: #0e7c82`, `--teal-dark: #095d62`, `--ink: #0a333c`, `--mint: #d9f0ed`, `--surface: #f7fbfb`, `--bg-canvas`, `--bg-card`, `--bg-elevated`, `--bg-tinted`), subtle 1px teal-tinted borders, and frosted glass overlay utility (`backdrop-filter: blur(12px)`) (`frontend/assets/css/base.css`, `frontend/assets/css/layout.css`)
- [x] **`change`** Add motion tokens (`--ease-out-expo`), `[data-reveal]` scroll reveal animations, slot selection ripple transitions, animated stepper progress bar, toast slide-ins, and drawer transitions wrapped in `@media (prefers-reduced-motion: reduce)` (`frontend/assets/css/base.css`, `frontend/assets/css/components.css`)
- [x] **`change`** Add animated shimmer `.skeleton` placeholder classes matching card, KPI, slot-pill, and table row shapes to prevent CLS (`frontend/assets/css/base.css`, `frontend/assets/css/components.css`)
- [x] **`change`** Upgrade `.status-pill` into unified semantic pills with leading status dot + icon (`Pending` amber, `Confirmed` teal, `Completed` green, `Cancelled` rose, `No-show` slate) (`frontend/assets/css/components.css`)
- [x] **`change`** Enforce `>= 0.75rem` minimum font size across all stylesheets (`frontend/assets/css/components.css`, `frontend/assets/css/pages/booking.css`, `frontend/assets/css/pages/admin.css`)
- [x] **`change`** Enforce `>= 44×44px` touch targets on desktop & mobile action controls, add a keyboard skip-to-content link in the shared layout, and add `aria-live="polite"` regions for dynamic slots/filters/chat (`frontend/assets/css/base.css`, `frontend/assets/css/layout.css`, `frontend/assets/css/components.css`, `frontend/assets/js/components/site-layout.js`)

### Shared UI Components & Core JS Modules
- [x] **`create`** Build global reusable Toast + 5-second Undo queue + inline per-section Retry banner helper (`frontend/assets/js/components/toast.js`)
- [x] **`change`** Add CSS styles for toast stack, Undo action button, inline Retry banners, accessible overflow menu (`⋯`), stepper progress bar, and `<dialog id="confirmDialog">` (`frontend/assets/css/components.css`)
- [x] **`create`** Build accessible slide-over Drawer controller with focus trap, Escape/backdrop close, and return-focus restoration (`frontend/assets/js/components/drawer.js`)
- [x] **`change`** Add slide-over drawer and portal shell layout styles (`frontend/assets/css/layout.css`)
- [x] **`create`** Build cached public database loader (`clinic_info`, active `services`, active `dentists` + schedules) with 5-minute `sessionStorage` TTL and graceful static offline fallback (`frontend/assets/js/core/clinic-data.js`)
- [x] **`create`** Build scoped Supabase Realtime subscription helper with clean teardown (`frontend/assets/js/core/realtime.js`)
- [x] **`change`** Add `portal` and `resetPassword` entries to `ROUTES` (`frontend/assets/js/core/routes.js`)
- [x] **`change`** Add `waitForOAuthSession()` and linked auth provider helpers (Email / Google) (`frontend/assets/js/core/auth.js`, `frontend/assets/js/core/auth-helpers.js`)
- [x] **`create`** Create branded 404 fallback page (`frontend/404.html`)

---

## Phase 2 — Media & Performance Overhaul

- [x] **`create`** Batch-convert all 15 photos in `frontend/assets/images/photos/` into responsive WebP + fallback JPEG sets (`480w`, `960w`, `1440w`, `< 180 KB` per hero/card image) (`frontend/assets/images/photos/*-{480,960,1440}.{webp,jpg}`)
- [x] **`change`** Delete legacy 897 KB `frontend/assets/images/brand/favicon.jpg` and switch all HTML pages to a lightweight SVG favicon (`frontend/assets/images/brand/favicon.svg`, `frontend/index.html`, `frontend/404.html`, `frontend/pages/*.html`, `frontend/account/*.html`, `frontend/admin/*.html`)
- [x] **`change`** Replace CSS `background-image` content photos with semantic `<picture><source type="image/webp"><img loading="lazy" decoding="async" width="..." height="..." alt="..."></picture>` and remove the unused `.s-*`/`.d*`/`.g*`/`.about-photo` background rules (fixing the `rootCanal.jpg` casing bug) (`frontend/index.html`, `frontend/pages/about.html`, `frontend/pages/services.html`, `frontend/assets/css/components.css`, `frontend/assets/css/pages/about.css`, `frontend/assets/css/pages/services.css`)
- [x] **`create`** Generate a lightweight local fallback poster image for the Home hero video (`frontend/assets/images/photos/hero-poster.webp`, `frontend/assets/images/photos/hero-poster.jpg`)
- [x] **`change`** Wire the local fallback poster onto the Home hero `<video>` so low-bandwidth mobile users do not stall on external Pexels streaming (`frontend/index.html`)

---

## Phase 3 — Public Marketing Pages (Trust, Credibility & Live Data)

### Unified Placeholder Labeling
- [x] **`change`** Add consistent `"Sample fee"` and `"Sample clinic hours"` placeholder badges per `PRODUCT.md` until real clinic details are confirmed (`frontend/index.html`, `frontend/pages/services.html`, `frontend/pages/about.html`, `frontend/pages/contact.html`)

### Home (`index.html`)
- [x] **`change`** Add smooth sticky header elevation on scroll (`frontend/assets/css/layout.css`, `frontend/assets/js/components/site-layout.js`)
- [x] **`change`** Add interactive **"Quick Availability Peek"** widget inside the hero card (select service → fetch next available day/slot live from `get_available_slots` with 1-click deep link to `pages/appointment.html`), hydrate featured services from `clinic-data.js`, and add interactive **"Before Your First Visit"** timeline (`frontend/index.html`, `frontend/assets/css/pages/home.css`, `frontend/assets/js/pages/home.js`)

### Services (`pages/services.html`)
- [x] **`create`** Create Services page script to hydrate service catalog via `clinic-data.js`, handle Sort controls (Duration, Sample Fee, Popular), power Side-by-Side Service Drawer / Estimator, and deep-link `"Not sure which treatment fits? Ask Den"` into the Den bot with service context (`frontend/assets/js/pages/services.js`)
- [x] **`change`** Add Sort toolbar, Side-by-Side Service Drawer / Estimator markup, and `"Ask Den"` button to Services page (`frontend/pages/services.html`, `frontend/assets/css/pages/services.css`)
- [x] **`change`** Enrich `<dialog id="serviceModal">` to display typical steps, duration, sample fee badge, and next 3 open slots across dentists via `get_available_slots` (`frontend/assets/js/components/service-modal.js`, `frontend/index.html`, `frontend/pages/services.html`, `frontend/assets/css/components.css`)

### About (`pages/about.html`)
- [x] **`create`** Create About page script to hydrate dentist cards from `clinic-data.js` (specialization tags, schedule summary badges like `Mon–Sat`, direct `"Book with Dr. ..."` CTA) and run a keyboard-navigable gallery lightbox (Left/Right arrows, `2 / 3` image counter, mobile swipe gestures) (`frontend/assets/js/pages/about.js`)
- [x] **`change`** Update About page markup and styles for hydrated dentist badges and accessible gallery lightbox (`frontend/pages/about.html`, `frontend/assets/css/pages/about.css`)

### Contact (`pages/contact.html`)
- [x] **`change`** Drive live Open/Closed status badge in Asia/Manila from `clinic_info.clinic_hours` via `clinic-data.js` (replacing hardcoded `9–4` hours) and render a **"Message received"** confirmation card with reference number and inquiry copy summary after submit (`frontend/pages/contact.html`, `frontend/assets/css/pages/contact.css`, `frontend/assets/js/pages/contact.js`)

---

## Phase 4 — Account Flows, Upgraded Booking & New Patient Portal

### Password Reset Flow
- [x] **`create`** Create Forgot / Reset Password page (`frontend/account/reset-password.html`)
- [x] **`create`** Create Forgot / Reset Password controller handling email reset request and recovery link password update (`frontend/assets/js/pages/reset-password.js`)
- [x] **`change`** Add `"Forgot password?"` link on Login page pointing to `account/reset-password.html` (`frontend/account/login.html`, `frontend/assets/js/pages/login.js`)

### Calendar Export Utility
- [x] **`create`** Build client-side `.ics` file generator and Google Calendar link generator (`frontend/assets/js/components/calendar-export.js`)

### Upgraded Booking Flow (`pages/appointment.html`)
- [x] **`change`** Add animated stepper progress bar (`Details → Review → Done`) and 14-day horizontal scrollable interactive calendar strip (highlighting Sundays closed, today, and open-slot dates) synced with native `<input type="date">` (`frontend/pages/appointment.html`, `frontend/assets/css/pages/booking.css`, `frontend/assets/js/pages/booking.js`)
- [x] **`change`** Replace `<select id="time">` with grouped interactive time-slot pills (**Morning 9:00–11:30 AM**, **Afternoon 1:00–5:30 PM**), shimmer skeleton loading state, selection ripple, and instant duration badge (`Ends at 10:30 AM`) (`frontend/pages/appointment.html`, `frontend/assets/css/pages/booking.css`, `frontend/assets/js/pages/booking.js`)
- [x] **`change`** Add 1-click Reschedule mode (`?reschedule=<appointment_id>`): pre-fill dentist, service, and notes; show old vs. new time comparison before confirming; call atomic `patient_reschedule_appointment` RPC (`frontend/pages/appointment.html`, `frontend/assets/js/pages/booking.js`)
- [x] **`change`** Upgrade **Done** confirmation step with semantic status badge, `"Email confirmation sent to <email>"` indicator, **Add to Google Calendar** link, **Download `.ics`** button, and **"View in My Appointments"** link (`frontend/pages/appointment.html`, `frontend/assets/js/pages/booking.js`)
- [x] **`change`** Replace native `confirm()` on appointment cancellation with accessible `<dialog>` + Toast feedback (`frontend/pages/appointment.html`, `frontend/assets/js/pages/booking.js`)

### Dedicated Patient Portal (`account/portal.html`)
- [x] **`change`** Add `"My Portal"` navigation link and avatar pill for signed-in patients in header (`frontend/assets/js/components/header-auth.js`, `frontend/assets/css/layout.css`)
- [x] **`create`** Create Patient Portal HTML shell with 4 focused tabs (`My Appointments`, `Treatment History`, `Bills & Receipts`, `Profile & Preferences`) (`frontend/account/portal.html`)
- [x] **`create`** Create Patient Portal stylesheet (`frontend/assets/css/pages/portal.css`)
- [x] **`create`** Create Patient Portal controller implementing all 4 tabs (`frontend/assets/js/pages/portal.js`):
  - [x] **`create`** **My Appointments:** Upcoming (live progress tracker *Requested → Confirmed → Reminder Sent → Completed*, 1-click Reschedule & Cancel) + Past & Cancelled (`Book again` shortcut) + Supabase Realtime subscription (`postgres_changes` on `appointments` for `patient_id = auth.uid()`)
  - [x] **`create`** **Treatment History:** Read-only timeline of `medical_records` (visit date, dentist, diagnosis, treatment, clinical notes, downloadable attachments)
  - [x] **`create`** **Bills & Receipts:** `billing` & `payments` history with Total / Paid / Remaining Balance breakdown in PHP (`₱`)
  - [x] **`create`** **Profile & Preferences:** Edit `full_name`, `phone`, `age`, avatar preview, linked auth provider badges (Email / Google), and Email Notification Preferences toggles (status updates, 24h reminders)

---

## Phase 5 — Admin Staff Workspace Overhaul & Modularization

### Refactoring & Shared State Store
- [x] **`create`** Extract Bills & Payments controller module from `admin.js` (`frontend/assets/js/pages/admin-billing.js`)
- [x] **`create`** Extract Stock & Inventory Movement controller module from `admin.js` (`frontend/assets/js/pages/admin-stock.js`)
- [x] **`create`** Extract Patient Profile & Medical Records controller module from `admin.js` (`frontend/assets/js/pages/admin-records.js`)
- [x] **`change`** Refactor `admin.js` around a single-fetch shared `adminStore` (replacing duplicate queries across `initDashboard()` and `loadExtras()`), remove all `alert()`, `confirm()`, and `.innerHTML =` calls, and retire unused legacy `admin-nav.js` (`frontend/assets/js/pages/admin.js`)

### Operational Polish & Critique Fixes
- [x] **`change`** Add Today's Schedule **"Now"** indicator highlighting current Manila time slot and auto-badging the immediate next patient (`frontend/assets/js/pages/admin.js`, `frontend/assets/css/pages/admin.css`)
- [x] **`change`** Upgrade Appointment row action ergonomics: single prominent `44px` contextual primary button (`Confirm` for pending, `Complete` for confirmed), accessible overflow menu (`⋯`) for `Cancel`/`No-show`, and `<dialog id="confirmDialog">` with optional cancellation reason input (`frontend/admin/index.html`, `frontend/assets/js/pages/admin.js`, `frontend/assets/css/pages/admin.css`)
- [x] **`change`** Wire 5-second Undo Toast (`"Marked confirmed — Email queued [Undo]"`) for reversible status transitions (`frontend/assets/js/pages/admin.js`)
- [x] **`change`** Add power-user productivity controls: bulk-select checkboxes + `"Confirm Selected"` for pending visits, column sorting, pagination (`Load more` / page controls replacing 50/100 caps), keyboard shortcuts (`/` search, `R` refresh, `Q` Dr. Quack drawer), shimmer loading skeletons, and inline Retry banners (`frontend/admin/index.html`, `frontend/assets/js/pages/admin.js`, `frontend/assets/css/pages/admin.css`)
- [x] **`change`** Add email delivery status icon/tooltip on each appointment row (`Sent HH:MM` / `Queued`) (`frontend/assets/js/pages/admin.js`, `frontend/assets/css/pages/admin.css`)

### Missing Operational Modules Wired to Atomic RPCs
- [x] **`change`** **Overview / Walk-ins:** Add `"+ Register Walk-In"` slide-over drawer (patient name, contact, dentist, service, priority `Normal`/`Urgent`, instant queue insertion) + live wait-time counter (`Waiting 14m`) (`frontend/admin/index.html`, `frontend/assets/js/pages/admin.js`, `frontend/assets/css/pages/admin.css`)
- [x] **`change`** **Appointments:** Add Reschedule modal (new date/dentist + live slot pills via `get_available_slots`, calling `admin_reschedule_appointment`), status audit history popover, and Cancel-with-Reason dialog (`frontend/admin/index.html`, `frontend/assets/js/pages/admin.js`, `frontend/assets/css/pages/admin.css`)
- [x] **`change`** **Patients (`admin/patient.html`):** Add **Clinical Notes / Medical Records** tab (add/view `medical_records`), **Patient Billing Ledger** tab (driven by real `billing` + `payments` tables instead of `PRICES` fallback), and `"Book / Add Walk-in for Patient"` button (`frontend/admin/patient.html`, `frontend/assets/css/pages/admin.css`, `frontend/assets/js/pages/admin-records.js`, `frontend/assets/js/pages/admin-billing.js`)
- [x] **`change`** **Bills & Payments (`#bills`):** Add `"+ Create Bill"` slide-over drawer (linked to patient/appointment), `"Record Payment"` modal (Cash / GCash / Card / Bank Transfer + reference number), status filter (`Unpaid` / `Partial` / `Paid` / `Cancelled`), and printable receipt view (`frontend/admin/index.html`, `frontend/assets/css/pages/admin.css`, `frontend/assets/js/pages/admin-billing.js`)
- [x] **`change`** **Stock (`#stock`):** Move Add/Edit item form into a slide-over drawer with `expiry_date`, `category`, and `supplier` inputs; adjust quantity via atomic RPC with reason/action (`stock_in`, `stock_out`, `waste`, `adjustment`); add expandable **Stock Movement Log** (`inventory_logs`) (`frontend/admin/index.html`, `frontend/assets/css/pages/admin.css`, `frontend/assets/js/pages/admin-stock.js`)
- [x] **`change`** **Analytics (`#analytics`):** Switch revenue charts from estimated `PRICES` fallback to real `payments` & `billing` aggregates via `admin_reports` RPC and add CSV export button (`frontend/admin/index.html`, `frontend/assets/js/pages/admin.js`)

---

## Phase 6 — AI Assistant Frontend Integration (Den & Dr. Quack)

### Den (Patient AI Assistant)
- [x] **`create`** Create Den floating panel & interactive card stylesheet (`frontend/assets/css/components/den-widget.css`)
- [x] **`create`** Create Den patient AI assistant controller supporting service-context deep links, XSS-safe DOM rendering, and `aria-live="polite"` announcements (`frontend/assets/js/components/den-bot.js`)
- [x] **`change`** Auto-mount Den on all non-admin pages via shared site layout (`frontend/assets/js/components/site-layout.js`)

### Dr. Quack (Admin White Duck Agent)
- [x] **`create`** Create Dr. Quack white duck mascot & agent drawer stylesheet (`frontend/assets/css/components/dr-quack.css`)
- [x] **`create`** Create Dr. Quack admin agent controller reading live `adminStore` context with XSS-safe rendering (`frontend/assets/js/components/dr-quack.js`)
- [x] **`change`** Add `.admin-top-tools` with persistent `"Ask Dr. Quack"` white duck button (opening right-hand slide-over drawer, `Q` shortcut) and full-screen `#view-dr-quack` sidebar view (`frontend/admin/index.html`, `frontend/assets/js/pages/admin.js`, `frontend/assets/css/pages/admin.css`)

---

## Phase 7 — Automated Verification & Quality Guardrails

- [x] **`change`** Add Node test runner script (`npm test`) to `package.json` (`package.json`)
- [x] **`create`** Create DOM contract test suite verifying required IDs/elements across all public pages, `account/portal.html`, `account/reset-password.html`, and new admin drawers/dialogs (`tests/dom-contract.test.js`)
- [x] **`create`** Create CSS quality test suite enforcing `>= 0.75rem` typography floor, reduced-motion coverage, and token compliance (`tests/css-quality.test.js`)
- [x] **`create`** Create API & security test suite enforcing zero `alert`/`confirm`, zero `.innerHTML =` in admin/AI renderers, and valid case-exact image asset paths (`tests/api-and-security.test.js`)
- [x] **`create`** Create unit tests for `.ics` / Google Calendar generator (`tests/calendar-export.test.js`)
- [x] **`create`** Create unit tests for Toast + 5-second Undo queue (`tests/toast.test.js`)
- [x] **`create`** Create unit tests for OAuth redirect / PKCE / `safeNext` helpers (`tests/auth-helpers.test.js`)
