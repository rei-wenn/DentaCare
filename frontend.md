# Plan 02 — Professional Interactive UI/UX & Frontend Plan

> [!NOTE]
> Preserves DentaCare's core strengths from `master`: calm clinical mint-and-teal visual identity, zero-build static HTML/CSS/ESM architecture, Asia/Manila timezone safety (`format.js`), strict XSS-safe DOM construction, and the 41-test contract/CSS/security suite.

---

## 1. Visual Identity & Interactive Design System Upgrade

### Design Direction: "Calm Clinical Precision"
Build on the existing palette (`--teal: #0e7c82`, `--teal-dark: #095d62`, `--ink: #0a333c`, `--mint: #d9f0ed`, `--surface: #f7fbfb`) and typography (`Bricolage Grotesque` + `Figtree`) while elevating depth, feedback, and responsiveness:

| Layer | Current State on `master` | Planned Upgrade |
|---|---|---|
| **Surface Hierarchy** | Flat white + `--surface` tint; generic shadows | 4-tier semantic surface tokens (`--bg-canvas`, `--bg-card`, `--bg-elevated`, `--bg-tinted`), subtle 1px teal-tinted borders, frosted glass overlays (`backdrop-filter: blur(12px)`) for sticky bars & drawers |
| **Motion & Micro-interactions** | Hero rise + `[data-reveal]` fade; instant DOM swaps | Spring-eased state transitions (`--ease-out-expo`), interactive slot selection ripples, animated stepper progress bar, toast slide-ins, slide-over drawer transitions — all wrapped in `@media (prefers-reduced-motion: reduce)` |
| **Loading States** | Plain `"Loading…"` text | Animated shimmer `.skeleton` placeholders matching card, KPI, slot-pill, and table row shapes (prevents Cumulative Layout Shift) |
| **Status Language** | Consistent badges in admin; mixed cues elsewhere | Unified semantic pill system with leading status dot + icon (`Pending` amber, `Confirmed` teal, `Completed` green, `Cancelled` rose, `No-show` slate) shared across Patient Portal, Booking, and Admin |
| **Feedback & Recovery** | Toast in admin only; no Undo; inline form messages | Global reusable **Toast + Action** system (`assets/js/components/toast.js`) supporting 5-second **Undo** actions (e.g., Undo status change or cancel) and inline per-section Retry banners |
| **Accessibility** | Strong baseline (`>= 0.75rem`, focus ring, skip link, `<dialog>`) | Enforce `>= 44×44px` touch targets on desktop & mobile action controls, focus-trap helper for custom slide-over drawers, `aria-live="polite"` on dynamic slots/filters/chat, proper `<img>` with `alt` instead of CSS `background-image` for content photos |

### Media & Performance Overhaul
- **Problem found in scan:** The 15 JPEGs in `frontend/assets/images/photos/` weigh **1.88–2.95 MB each (~36 MB total)** and are loaded via CSS `background-image` (blocking native lazy loading and `srcset`). Legacy 918 KB `Favicon.jpg` is still sitting in `brand/`.
- **Plan:**
  1. Batch-convert all 15 photos to responsive **WebP + fallback JPEG** (`480w`, `960w`, `1440w`, `< 180 KB` per hero/card image) and delete unused `Favicon.jpg`.
  2. Replace content CSS `background-image` cards (`services.html`, `about.html`, `index.html`) with semantic `<picture><source type="image/webp"><img loading="lazy" decoding="async" width="..." height="..." alt="..."></picture>`.
  3. Add a lightweight local fallback poster for the Home hero video so low-bandwidth mobile users do not stall on external Pexels streaming.

---

## 2. Public Marketing Pages (Trust, Credibility & Live Data)

### One Source of Truth (Database-Hydrated Public Content)
- **Current Gap:** Services, fees, dentist profiles, and clinic hours are hardcoded in HTML and diverge from `supabase/seed.sql` and `contact.js`.
- **Plan:**
  - Create `frontend/assets/js/core/clinic-data.js` to fetch and session-cache (`sessionStorage`, 5-min TTL) `clinic_info`, active `services`, and active `dentists` from Supabase, with graceful static HTML fallbacks if offline.
  - Unify placeholder labeling per `PRODUCT.md` ("Sample fee", "Sample clinic hours" badges until real clinic details are confirmed).

### Page-by-Page Interactive Enhancements
| Page | Planned Interactive Upgrades |
|---|---|
| **Home (`index.html`)** | Interactive **"Quick Availability Peek"** widget inside the hero card (select service → shows next available day/slot live from `get_available_slots` with 1-click deep link to `pages/appointment.html`), live featured services hydrated from Supabase, interactive "Before Your First Visit" timeline, smooth sticky header elevation on scroll. |
| **Services (`pages/services.html`)** | Add **Sort** (Duration, Sample Fee, Popular) + **Side-by-Side Service Drawer / Estimator** ("Not sure which treatment fits? Ask Den" button deep-linking into the Den bot with service context), enriched `<dialog id="serviceModal">` showing typical steps, duration, sample fee, and next 3 open slots across dentists. |
| **About (`pages/about.html`)** | Hydrate dentist cards from `dentists` table (specialization tags, schedule summary badges like `Mon–Sat`, direct `"Book with Dr. ..."` CTA), keyboard-navigable gallery lightbox (Left/Right arrows + image counter `2 / 3` + swipe on mobile). |
| **Contact (`pages/contact.html`)** | Drive live Open/Closed status badge from `clinic_info.clinic_hours` (Asia/Manila) instead of hardcoded `9–4`, add "Message received" confirmation card with reference number and inquiry copy summary. |

---

## 3. Patient Experience: Booking Flow & New Patient Portal

### A. Upgraded Booking Flow (`pages/appointment.html`)
1. **Interactive Calendar Strip + Date Picker:** Show a 14-day horizontal scrollable date strip (highlighting Sundays closed, today, and dates with open slots) synced with the native date input.
2. **Grouped Time-Slot Pills:** Group slots into **Morning (9:00–11:30 AM)** and **Afternoon (1:00–5:30 PM)** with skeleton loading states and instant duration badge (`Ends at 10:30 AM`).
3. **1-Click Reschedule Mode (`?reschedule=<appointment_id>`):** Pre-fills dentist, service, and notes; calls atomic `patient_reschedule_appointment` RPC (excluding the old appointment's time range from conflicts) and shows old vs. new time comparison before confirming.
4. **Confirmation & Calendar Export:** On the **Done** step, display:
   - Status badge + `"Email confirmation sent to <email>"` indicator.
   - **Add to Google Calendar** link + client-side **Download `.ics`** button.
   - Quick link to **"View in My Appointments"**.

### B. New Dedicated Patient Portal (`account/portal.html`)
Currently, patients only see a 20-item sidebar list on `appointment.html` with no profile editor, billing view, or treatment history.

- **Navigation:** Add `"My Portal"` / `"My Visits"` link in `header-auth.js` for signed-in patients (distinct from `"Book"`).
- **4 Focused Tabs:**
  1. **My Appointments:** Split into **Upcoming** (with live status progress tracker: *Requested → Confirmed → Reminder Sent → Completed*, plus 1-click **Reschedule** and **Cancel** buttons) and **Past & Cancelled** (with `"Book again"` shortcut). Subscribes to **Supabase Realtime** (`postgres_changes` on `appointments` for `patient_id = auth.uid()`) so status pills flip live when staff confirms.
  2. **Treatment History:** Read-only timeline of caller's `medical_records` (visit date, dentist, diagnosis, treatment, clinical notes, downloadable attachments if present).
  3. **Bills & Receipts:** Caller's `billing` and `payments` history with clear Total / Paid / Remaining Balance breakdown (in PHP `₱`).
  4. **Profile & Preferences:** Edit `full_name`, `phone`, `age`, avatar preview, linked auth providers (Email / Google badge), and **Email Notification Preferences** toggles (status updates, 24h reminders).

---

## 4. Admin Staff Workspace Overhaul (`admin/index.html` & `admin/patient.html`)

Completes the remaining `.impeccable` critique items and exposes full clinic operations currently missing from `admin.js`:

### Operational Polish & Remaining Critique Fixes
- **Today's Schedule "Now" Indicator:** Highlight the current Manila time slot in Today's Schedule and auto-badge the immediate next patient.
- **Safer Action Ergonomics:** Make the single contextual primary transition (`Confirm` for pending, `Complete` for confirmed) a prominent `44px` button; place destructive actions (`Cancel`, `No-show`) inside an accessible overflow menu (`⋯`) + `<dialog id="confirmDialog">` with an optional **cancellation reason** input (included in the patient's email!).
- **5-Second Undo Toast:** After non-terminal or reversible transitions, show `"Marked confirmed — Email queued [Undo]"` (delays email dispatch by 5s or sends update cleanly on undo).
- **Power-User Productivity:** Bulk-select checkboxes + `"Confirm Selected"` action for pending visits; column sorting; pagination (`Load more` / page controls instead of hardcoded 50/100 caps); keyboard shortcuts (`/` to search, `R` to refresh, `Q` to toggle Dr. Quack drawer).
- **Email Delivery Visibility:** Small status icon/tooltip on each appointment row (`Email sent 09:12` / `Delivery failed — Retry`).

### Missing Operational Modules Wired to Atomic RPCs
| Admin View | New Interactive Capability |
|---|---|
| **Overview / Walk-ins** | **"+ Register Walk-In"** slide-over drawer (patient name, contact, dentist, service, priority `Normal`/`Urgent`, instant queue insertion + live wait-time counter `Waiting 14m`). |
| **Appointments** | **Reschedule Modal** (picks new date/dentist + live slot pills via `get_available_slots`, calls `admin_reschedule_appointment`), status audit history popover, and **Cancel with Reason** dialog. |
| **Patients (`admin/patient.html`)** | Add **Clinical Notes / Medical Records** tab (add/view `medical_records`), **Patient Billing Ledger** tab (driven by real `billing` + `payments` tables instead of `FALLBACK_PRICES`), and `"Book / Add Walk-in for Patient"` button. |
| **Bills & Payments (`#bills`)** | **"+ Create Bill"** drawer (linked to patient/appointment), **"Record Payment"** modal (Cash / GCash / Card / Bank Transfer + reference number), filter by `Unpaid` / `Partial` / `Paid` / `Cancelled`, printable receipt view. |
| **Stock (`#stock`)** | Add **`expiry_date`**, **`category`**, and **`supplier`** inputs to the Add/Edit item drawer; adjust quantity via atomic RPC with **reason/action** (`stock_in`, `stock_out`, `waste`, `adjustment`) and an expandable **Stock Movement Log** (`inventory_logs`). |
| **Analytics (`#analytics`)** | Switch revenue charts from estimated `FALLBACK_PRICES` to real `payments` & `billing` aggregates (via `admin_reports` RPC), add CSV export button. |
| **Dr. Quack Integration** | Persistent **"Ask Dr. Quack"** white duck button in `.admin-top-tools` opening a right-hand slide-over drawer + full-screen `#view-dr-quack` sidebar view (detailed in Plan 06). |

---

## 5. Frontend Module & File Structure

```text
frontend/
├── index.html
├── 404.html
├── pages/
│   ├── about.html
│   ├── services.html
│   ├── contact.html
│   └── appointment.html
├── account/
│   ├── login.html
│   ├── signup.html
│   ├── complete-profile.html
│   ├── welcome.html
│   ├── reset-password.html          [NEW] Forgot/reset password flow
│   └── portal.html                  [NEW] Patient portal (visits, records, bills, prefs)
├── admin/
│   ├── index.html                   [UPDATED] Full ops drawers + Dr. Quack trigger/view
│   └── patient.html                 [UPDATED] Medical records + real billing ledger
└── assets/
    ├── css/
    │   ├── base.css                 [UPDATED] Elevation, skeleton, motion tokens
    │   ├── layout.css               [UPDATED] Drawer & portal shells
    │   ├── components.css           [UPDATED] Toast, overflow menu, stepper, badges
    │   ├── components/
    │   │   ├── den-widget.css       [NEW] Patient AI bot floating panel & cards
    │   │   └── dr-quack.css         [NEW] Admin white duck mascot & agent drawer
    │   └── pages/
    │       ├── portal.css           [NEW]
    │       └── ...existing page CSS
    └── js/
        ├── core/
        │   ├── auth.js              [UPDATED] waitForOAuthSession(), provider helpers
        │   ├── clinic-data.js       [NEW] Cached public DB loader + fallback
        │   ├── routes.js            [UPDATED] Add portal, resetPassword routes
        │   ├── realtime.js          [NEW] Scoped Supabase Realtime subscriptions
        │   └── ...existing core modules
        ├── components/
        │   ├── site-layout.js       [UPDATED] Auto-mounts Den on non-admin pages
        │   ├── header-auth.js       [UPDATED] Patient Portal link + avatar pill
        │   ├── toast.js             [NEW] Global toast + Undo queue
        │   ├── drawer.js            [NEW] Accessible slide-over panel with focus trap
        │   ├── calendar-export.js   [NEW] .ics + Google Calendar link generator
        │   ├── den-bot.js           [NEW] Patient AI assistant controller
        │   └── dr-quack.js          [NEW] Admin white duck agent controller
        └── pages/
            ├── portal.js            [NEW]
            ├── reset-password.js    [NEW]
            ├── admin-billing.js     [NEW] Split out from growing admin.js
            ├── admin-stock.js       [NEW] Split out from growing admin.js
            ├── admin-records.js     [NEW] Split out from growing admin.js
            └── ...existing page scripts
```

### Refactoring & Test Guardrails
- **Split `admin.js`:** `admin.js` is already ~1,900 lines; extract billing, stock, walk-in, and patient-record controllers into dedicated ES modules (`admin-billing.js`, `admin-stock.js`, `admin-records.js`) imported by `admin.js`.
- **Single-Fetch State Store in Admin:** Replace duplicate queries in `initDashboard()` + `loadExtras()` with a lightweight shared `adminStore` so Overview, Appointments, Patients, and Dr. Quack share fresh data without redundant round-trips.
- **Automated Verification (`tests/`):**
  - Extend `tests/dom-contract.test.js` for `portal.html`, `reset-password.html`, and new admin drawers.
  - Maintain `tests/css-quality.test.js` (`>= 0.75rem`) and `tests/api-and-security.test.js` (zero `alert`/`confirm`, zero `.innerHTML =` in admin/AI renderers, verified image paths).
  - Add unit tests for `calendar-export.js`, `toast.js`, and OAuth redirect/PKCE helpers.
