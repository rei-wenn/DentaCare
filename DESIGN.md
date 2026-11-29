---
name: DentaCare Clinic
description: One calm porcelain-and-spruce world for a dental clinic's public site, patient account and staff dashboard, with an apothecary-editorial homepage scoped to body.home-ap.
colors:
  calm-canvas: "#F2F8F7"
  calm-card: "#FFFFFF"
  calm-mist: "#E8F3F1"
  support-surface: "#D4ECE7"
  support-mid: "#B5DFD7"
  support-border: "#BBD7D2"
  support-muted: "#355453"
  support-deep: "#132E31"
  spruce-night: "#0F2629"
  accent-primary: "#0E7C82"
  accent-deep: "#095D62"
  accent-bright: "#22A6B3"
  accent-wash: "#C5EEF2"
  accent-focus: "#F0A23B"
  needs-bg: "#FFF4E2"
  needs-ink: "#7A4A06"
  danger: "#B3261E"
  danger-deep: "#8C1D18"
  status-pending-bg: "#FDF5E6"
  status-pending-fg: "#8C530C"
  status-confirmed-bg: "#E6F1F0"
  status-confirmed-fg: "#1E4D4B"
  status-completed-bg: "#EAF4EE"
  status-completed-fg: "#1B6338"
  status-cancelled-bg: "#FDECEB"
  status-cancelled-fg: "#B3261E"
  status-noshow-bg: "#F0F3F3"
  status-noshow-fg: "#4F6B68"
  ap-stone: "#EEF2F0"
  ap-white: "#FFFFFF"
  ap-mist: "#E1EAE6"
  ap-rule: "#C6D3CE"
  ap-ink: "#132E31"
  ap-ink-2: "#3D5654"
  ap-spruce: "#0F2629"
  ap-on-dark: "#E9F1EE"
  ap-on-dark-2: "#B5CBC6"
  ap-teal: "#0E7C82"
  ap-teal-deep: "#095D62"
typography:
  display:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "3.75rem"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "2.25rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.015em"
  view-title:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.015em"
  title:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.35
  body:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  body-sm:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.45
  button:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.5
  label:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.35
  board-time:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.02em"
    fontFeature: "tnum"
  table-head:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 700
    lineHeight: 1.4
    letterSpacing: "0.04em"
  ap-display:
    fontFamily: "Marcellus, Times New Roman, serif"
    fontSize: "6rem"
    fontWeight: 400
    lineHeight: 1.02
    letterSpacing: "-0.015em"
  ap-close:
    fontFamily: "Marcellus, Times New Roman, serif"
    fontSize: "5.25rem"
    fontWeight: 400
    lineHeight: 1.04
    letterSpacing: "-0.015em"
  ap-statement:
    fontFamily: "Marcellus, Times New Roman, serif"
    fontSize: "4rem"
    fontWeight: 400
    lineHeight: 1.12
    letterSpacing: "-0.01em"
  ap-headline:
    fontFamily: "Marcellus, Times New Roman, serif"
    fontSize: "3.75rem"
    fontWeight: 400
    lineHeight: 1.04
    letterSpacing: "-0.01em"
  ap-numeral:
    fontFamily: "Marcellus, Times New Roman, serif"
    fontSize: "3.75rem"
    fontWeight: 400
    lineHeight: 1
  ap-index-name:
    fontFamily: "Marcellus, Times New Roman, serif"
    fontSize: "2.25rem"
    fontWeight: 400
    lineHeight: 1.1
  ap-title:
    fontFamily: "Marcellus, Times New Roman, serif"
    fontSize: "1.5rem"
    fontWeight: 400
    lineHeight: 1.2
  ap-question:
    fontFamily: "Marcellus, Times New Roman, serif"
    fontSize: "1.3125rem"
    fontWeight: 400
    lineHeight: 1.3
  ap-lead:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1.6
  ap-body:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.6
  ap-button:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1
  ap-caption:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: "0.04em"
rounded:
  sm: "2px"
  DEFAULT: "4px"
  md: "6px"
  lg: "8px"
  xl: "12px"
  2xl: "16px"
  3xl: "24px"
  full: "9999px"
spacing:
  "25": "2px"
  "50": "4px"
  "75": "8px"
  "100": "12px"
  "200": "16px"
  "300": "24px"
  "400": "32px"
  "500": "40px"
  "600": "48px"
  "700": "64px"
  "800": "80px"
  "900": "96px"
components:
  button-solid:
    backgroundColor: "{colors.accent-primary}"
    textColor: "{colors.calm-card}"
    typography: "{typography.button}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
    height: "44px"
  button-solid-hover:
    backgroundColor: "{colors.accent-deep}"
    textColor: "{colors.calm-card}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.support-deep}"
    typography: "{typography.button}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
    height: "44px"
  button-ghost-hover:
    backgroundColor: "{colors.support-mid}"
    textColor: "{colors.support-deep}"
  button-cta:
    backgroundColor: "{colors.calm-card}"
    textColor: "{colors.support-deep}"
    typography: "{typography.button}"
    rounded: "{rounded.lg}"
    padding: "8px 16px"
  button-cta-hover:
    backgroundColor: "{colors.support-mid}"
  input:
    backgroundColor: "{colors.calm-card}"
    textColor: "{colors.support-deep}"
    typography: "{typography.body}"
    rounded: "{rounded.lg}"
    padding: "10.4px 12.8px"
  nav-link:
    backgroundColor: "transparent"
    textColor: "#3D5654"
    typography: "{typography.body-sm}"
    rounded: "0px"
    padding: "0 4px"
    height: "44px"
  nav-link-active:
    backgroundColor: "transparent"
    textColor: "{colors.support-deep}"
  status-pill-pending:
    backgroundColor: "{colors.status-pending-bg}"
    textColor: "{colors.status-pending-fg}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "3.5px 10.4px"
  status-pill-confirmed:
    backgroundColor: "{colors.status-confirmed-bg}"
    textColor: "{colors.status-confirmed-fg}"
    rounded: "{rounded.full}"
  status-pill-completed:
    backgroundColor: "{colors.status-completed-bg}"
    textColor: "{colors.status-completed-fg}"
    rounded: "{rounded.full}"
  status-pill-cancelled:
    backgroundColor: "{colors.status-cancelled-bg}"
    textColor: "{colors.status-cancelled-fg}"
    rounded: "{rounded.full}"
  card-public:
    backgroundColor: "{colors.calm-card}"
    rounded: "{rounded.2xl}"
    padding: "24px"
  card-staff:
    backgroundColor: "{colors.calm-card}"
    rounded: "{rounded.2xl}"
    padding: "18px 20px 20px"
  staff-canvas:
    backgroundColor: "#E8EFF8"
  staff-nav:
    backgroundColor: "{colors.calm-card}"
    rounded: "{rounded.full}"
    padding: "4px"
  staff-nav-link-active:
    backgroundColor: "{colors.accent-primary}"
    textColor: "{colors.calm-card}"
    rounded: "{rounded.full}"
    height: "38px"
  staff-nav-count:
    backgroundColor: "{colors.accent-focus}"
    textColor: "#2B1A02"
    rounded: "{rounded.full}"
    height: "1.25rem"
  staff-robi-card:
    backgroundColor: "{colors.accent-deep}"
    textColor: "{colors.calm-card}"
    rounded: "{rounded.2xl}"
  glance-count-on:
    textColor: "{colors.needs-ink}"
  board-row-needs:
    backgroundColor: "{colors.needs-bg}"
    textColor: "#5E3A07"
  board-row-now:
    backgroundColor: "{colors.accent-wash}"
    textColor: "#10393D"
  change-tag:
    backgroundColor: "{colors.calm-card}"
    textColor: "{colors.needs-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "0 8.8px"
    height: "1.5rem"
  row-action-primary:
    backgroundColor: "{colors.calm-card}"
    textColor: "{colors.accent-deep}"
    rounded: "{rounded.md}"
    padding: "6.4px 12px"
    height: "44px"
  ap-button-primary:
    backgroundColor: "{colors.ap-teal}"
    textColor: "{colors.ap-white}"
    typography: "{typography.ap-button}"
    rounded: "{rounded.full}"
    padding: "0 28px"
    height: "52px"
  ap-button-primary-hover:
    backgroundColor: "{colors.ap-teal-deep}"
    textColor: "{colors.ap-white}"
  ap-link:
    backgroundColor: "transparent"
    textColor: "{colors.ap-ink}"
    typography: "{typography.ap-button}"
    height: "44px"
  ap-link-hover:
    textColor: "{colors.ap-teal-deep}"
  ap-link-on-dark:
    backgroundColor: "transparent"
    textColor: "{colors.ap-on-dark}"
    typography: "{typography.ap-button}"
    height: "44px"
  ap-hero-ledger:
    backgroundColor: "transparent"
    textColor: "{colors.ap-ink}"
    width: "34rem"
  ap-film-toggle:
    backgroundColor: "rgba(15, 38, 41, 0.55)"
    textColor: "#FFFFFF"
    rounded: "{rounded.full}"
    size: "44px"
  ap-plate:
    backgroundColor: "{colors.ap-mist}"
    textColor: "{colors.ap-ink-2}"
    typography: "{typography.ap-caption}"
    rounded: "{rounded.sm}"
  ap-index-row:
    backgroundColor: "transparent"
    textColor: "{colors.ap-ink}"
    typography: "{typography.ap-index-name}"
    padding: "24px 0"
    height: "6.5rem"
  ap-index-go-hover:
    backgroundColor: "{colors.ap-teal}"
    textColor: "{colors.ap-white}"
    rounded: "{rounded.full}"
    size: "2.5rem"
  ap-faq-item:
    backgroundColor: "transparent"
    textColor: "{colors.ap-ink}"
    typography: "{typography.ap-question}"
    padding: "20px 0"
    height: "4.5rem"
  ap-section-mist:
    backgroundColor: "{colors.ap-mist}"
    textColor: "{colors.ap-ink}"
  ap-close-band:
    backgroundColor: "{colors.ap-spruce}"
    textColor: "{colors.ap-on-dark}"
---

# Design System: DentaCare Clinic

## Overview

**Creative North Star: "The Calm Front Desk"**

DentaCare is one visual world with two rooms. The public site is the waiting room: a porcelain ground (`calm-canvas`), white reading cards, sage and mint support bands, deep spruce anchors for the footer and call-to-action bands, and a clinical teal that only ever marks the thing to press. The staff dashboard is the desk behind the counter: the same porcelain, the same teal, the same Manrope, but framed by a fixed deep spruce side rail and lit by a single warm signal colour, amber, that means "this needs you".

The palette is organised by proportion, and the code says so in its own comments: roughly 60% calm surfaces (porcelain, white, mist), 30% support surfaces and ink (sage, mint, hairline, slate, spruce), and a small accent tier (teal, deep teal, chair cyan, cyan wash, warm focus amber). Depth is mostly tonal and hairline-bordered; shadows are soft spruce-tinted and appear mainly on hover, on floating chrome (the pill header, popovers, toasts) and on dialogs. Motion is one decelerating curve used everywhere, at 200 to 700ms, and every animated surface has a reduced-motion fallback.

The staff dashboard does not use the public header or footer: `body.staff-app` hides both, and a top bar carries the brand, every section as a pill with its count, and the tools. Its room is **"The Clinic Desk"**: a pale clinic-blue canvas (`--desk-canvas` #E8EFF8, a little deeper at the top) under white rounded cards, the current section and every primary action in teal, amber held for what needs a person, and one deep-teal card for Robi. It is an operating tool, so it is denser (base size 15px) and opens on a greeting that already says what needs you.

The homepage is the shop window and runs its own scoped world, **"The Apothecary Window"**, under `body.home-ap` (tokens prefixed `ap-`, defined in `home.css`). It presents the clinic like a premium apothecary or skincare house: a cool porcelain stone ground, deep spruce ink, sage-mist plates, hairline rules instead of cards, a carved-label serif (Marcellus) at large sizes, and the clinic's own rooms cropped as captioned editorial plates. It shares the site's spruce, teal and Manrope, so it reads as the same house, but it does not use the cards, shadows, amber focus ring or one-family rule of the site-wide system.

The same Apothecary Editorial system extends to the rest of the public site and the account pages under `body.ap-page`: **About, Services, Contact, Book an appointment, Log in, Sign up, Reset password, Complete profile, Welcome, Privacy, Terms and 404**. Their tokens and primitives (`--ap-*`, `.ap-wrap`, `.ap-page-head`, `.ap-h1/h2/h3`, `.ap-lead`, `.ap-section`, `.ap-btn--primary/--outline`, `.ap-link`, `.ap-plate`, `.ap-ledger`, `.ap-close`, the `.path` step path) live in `assets/css/editorial.css`, with the same values as the homepage; `.ap-scope` opts a single region of another page into the world (the signed-out Patient Portal gate). The signed-in Patient Portal (`portal.html`) and the staff dashboard (`body.staff-app`) keep the site-wide porcelain/Manrope system. Homepage and editorial-page rules are marked as such in each section.

**Key Characteristics:**
- Porcelain ground, white working surfaces, 1px sage hairlines (`support-border`).
- Clinical teal is the only action colour; deep teal is its hover and its accent text.
- Deep spruce is the anchor plane: footer, CTA bands, the veil over the opened hero arch and the close band, primary ink. The staff desk has no dark plane; its one deep surface is the teal Robi card.
- Amber has two jobs only: the keyboard focus ring, and (in the staff app) "needs you" and "changed since you last looked".
- Manrope throughout, semibold headings with slight negative tracking, tabular figures for every number staff compare.
- Status is always pill + dot + label, never colour alone.
- Homepage only: Marcellus display over Manrope text, hairline-ruled lists, captioned photographic plates, a local film framed in an arch that opens to full bleed as the visitor scrolls.

## Colors

A cool, mineral palette of porcelain, sage and spruce, with clinical teal for action and a single warm amber held back for attention.

### Primary
- **Clinical Teal** (`accent-primary`): solid buttons, the current section pill in the staff top bar, pressed range tabs, done visit marks, selected booking slots, stepper progress, toast and info accents.
- **Deep Teal** (`accent-deep`): hover and pressed state of every teal control; accent text on light surfaces (link buttons, ghost staff buttons, "View details" cues, primary row actions).

### Secondary
- **Chair Cyan** (`accent-bright`): live dots, the Now line, sparklines, chair time booked ahead, the top rule on CTA bands, dark-surface highlights.
- **Cyan Wash** (`accent-wash`): icon badges, duration and sample badges, and in the staff board the tint of the visit in the chair now (`--now-bg`).

### Tertiary
- **Warm Focus Amber** (`accent-focus`): the focus ring on every link, button and field (3px, 3px offset on the public site; 2px, 2px offset in the staff top bar and desk). The homepage is the exception: its ring is 2px Action Teal at 3px offset, white on spruce for the primary button. In the staff app the same value is `--needs`: the border of lit "needs you" tiles, the rail count badges, and the outline of New/Changed tags.
- **Amber Paper** (`needs-bg`) and **Amber Ink** (`needs-ink`): the background and text of anything that needs staff action. Rows that need action use darker body ink (#5E3A07) so secondary text is tinted from the amber, never grey.

### Neutral
- **Porcelain** (`calm-canvas`): page background everywhere except the staff desk, which sits on **Desk Blue** (`--desk-canvas` #E8EFF8, `--desk-canvas-top` #D8E4F3) with **Desk Pale** (#EEF3FA / #DCE6F2) for wells, idle bars, initials and hover fills.
- **White** (`calm-card`): cards, dialogs, form fields, staff working surfaces.
- **Mist** (`calm-mist`): staff table header band and row dividers; quiet hover fills.
- **Sage** (`support-surface`): tinted section bands, page heroes on inner pages, panels, the walk-in tag.
- **Mint** (`support-mid`): ghost-button hover, selection highlight, image placeholders, stepper track.
- **Hairline Sage** (`support-border`): the default 1px border and divider.
- **Muted Slate** (`support-muted`): secondary copy; holds at least 6:1 on every light surface.
- **Deep Spruce** (`support-deep`): primary ink, footer, CTA bands, final CTA card.
- **Spruce Night** (`spruce-night`): the wordmark and a few data marks (pressed range tabs, horizontal bar fills) in staff analytics. The same value is the homepage's `ap-spruce`.

### Status
Five fixed status families, each with background, border, foreground and dot (`--status-{pending|confirmed|completed|cancelled|noshow}-*` in base.css): pending is amber-brown, confirmed is spruce-teal, completed is green, cancelled is red (`danger`), no-show is grey-green. Destructive buttons use `danger` with `danger-deep` on hover.

### Dark theme (whole site)
Every page has a dark version, and anyone can switch: the switch sits in the site header (signed in or not) and in the staff dashboard's top bar. `core/theme.js` (a classic script in every page's `<head>`) sets `html[data-theme="dark"]` before first paint from `localStorage` (`dc-theme`, light by default), cross-fades the change through the same root view transition as a page move, and follows other tabs. The dark values sit beside the light ones: base tokens in `base.css`, the desk in `admin.css`, the header in `layout.css`, Robi's glass in `robi.css`. Roles do not change, only values: canvas `#0E1C1E` (desk `#0D1A1C`, `#112427` at the top), cards `#15282B`, wells and hovers `#1D3437`, hairlines `#253B3E` / `#2C474A`, ink `#E2EDEB`, muted `#9AB2AF`, accent text `#6FCDD4`. Deep teal splits: `--color-accent-deep` is accent text (light in dark), `--color-accent-deep-fill` stays dark behind white type. Teal fills, amber attention and the status families keep their jobs with night tints (pending `#33280F`/`#F2C06E`, confirmed `#183337`/`#A9DCE0`, completed `#15301F`/`#8FD6A6`, cancelled `#3A1A18`/`#F4A39C`). Shadows deepen to black alpha instead of tinting blue. Charts take `--chart-ink` (`#1F3B3D` light, `#A9CFCB` dark), and where spruce marks the strongest bar on paper, the lightest marks it at night. Robi keeps his frosted glass, tinted spruce. The editorial pages remap their `--ap-*` world the same way (stone `#0E1C1E`, plates `#15282B`, mist `#1C3437`, ink `#E2EDEB`, secondary `#A9C0BC`, bands `#132E31`), and the homepage its `--hp-*` world (stone `#0D1B1E`, mist `#162A2E`, porcelain `#122529`, ink `#E6F0F2`, accent mint `#7FD9B5`); the homepage's spruce fields and the film-veil header keep their own values. Where ink fills a control (outline button hover, selection, the alternate-slot buttons), its words take the dark ground. Photographs and the contact map stay as they are. In the app pages every text pair holds at least 6.3:1; a scripted audit of every public page finds no text under 4.5:1 (3:1 for large) in dark.

### Named Rules
**The Teal Means Press Rule.** Clinical teal fills only things that act or show the current location (solid buttons, active nav, selected slot, progress). Decorative teal is not used.

**The Amber Is Attention Rule.** Amber marks focus (everywhere but the homepage) and, in the staff app, things that need a person: lit glance counts, nav counts, rows needing action, New/Changed tags. It is never a decorative or brand colour.

**The Spruce Anchor Rule.** Dark spruce planes frame the experience (footer, CTA band, the opened hero arch's veil and the close); content itself sits on porcelain, stone and white.

### Homepage (`body.home-ap`)
The porcelain-and-spruce palette of the editorial pages, pushed cooler and lighter on the homepage (tokens prefixed `hp-` in `home.css`): blue-leaning stone and mist, a brighter sage, and mid-spruce fields instead of near-black ones. Roles are tokens (`--hp-ground`, `--hp-ink`, `--hp-accent` and so on); spruce fields remap them to on-dark values, so one set of rules serves both grounds.
- **Porcelain Stone** (`hp-stone` #EBF1F3): the page ground, never cream; also the scrollbar track and the translucent header wash.
- **Cool Mist** (`hp-mist` #DCE7EB): the alternate band (promises, FAQ), the active timeline tab and the pause control's hover.
- **Lifted Porcelain** (`hp-porcelain` #F7FAFB): treatment cards on stone, edged with a 1px rule, and the care-promise band.
- **Hairline Sage-Grey** (`hp-rule` #C3D1D6, strong #98AFB5): row rules, card edges, circle controls.
- **Spruce Ink** (`hp-ink` #122C33, 12.8:1 on stone): headings and body; selection is spruce with stone text. **Quiet Ink** (`hp-ink-2` #3A5459) for lead copy and descriptions; `hp-ink-3` #476469 for captions (5:1 on mist).
- **Bright Sage** (`hp-accent` #1E7A5C, 4.6:1 on stone, 5:1 on cards): numerals and small uppercase labels, including the eyebrow. **Display Sage** (`hp-accent-display` #2A8C68, 3.6:1, large text only) colours the second line of the hero headline. On spruce both become bright mint #9EE6C8 (6.9:1), which also colours "next visit?" in the close.
- **Mid Spruce Field** (`hp-spruce` #1C4A4C): the tooth's arch niche, the first-visit panel, and the close, which runs on into the footer. On it, text is #EEF5F7 (8.9:1), quiet text #BFD6DA (6.5:1), captions #9DBFC3 (5:1), rules on-dark at 20 and 42%.
- **Action Teal** (`hp-teal` #0E7C82) and **Deep Action Teal** (`hp-teal-deep` #095D62): the fill of the Book pills on light ground (white text, 5:1) and their hover. On a spruce field teal would sit at 2:1 against the ground, so the Book pill there turns light: #EEF5F7 fill with deep-teal text (6.8:1), white on hover. Teal also marks what is current or in motion: the focus ring, the selected dentist's 2px roster underline, the steps progress line, the active timeline dot, the live next-open-time dot and the treatment arrow's hover fill. Deep teal is the link hover on light ground; on spruce the hover is sage.
- **Gold** appears only in the 3D tooth's kintsugi veins, never in the page's CSS.

**The One Teal Rule (homepage).** Teal fills only the Book pills on light ground (and the treatment arrow on hover); on spruce the Book pill is light. Links underline in their own text colour; bands are stone, mist or spruce, never teal. The header keeps the site-wide outlined spruce Book pill.

## Typography

**Display Font:** Manrope (with system-ui, sans-serif)
**Body Font:** Manrope (with system-ui, sans-serif)
**Label/Mono Font:** Manrope; numbers use `font-variant-numeric: tabular-nums` where compared.

**Character:** A single geometric-humanist sans in four weights (400, 500, 600, 700), loaded from Google Fonts on every page except the homepage, which self-hosts it. Headings are semibold with slight negative tracking and balanced wrapping; body copy uses `text-wrap: pretty`. Warm and plain rather than clinical.

### Hierarchy
The named styles live in base.css as `heading-1` to `heading-6`, `title-1` to `title-5`, `body-1` to `body-6`, `button-lg` to `button-xsm` and `caption-1` to `caption-5`, built on a Tailwind-sized scale (0.75 to 3.75rem).
- **Display** (heading-1): the homepage hero title only; drops to 2.25rem under 760px.
- **Headline** (heading-2 at 3rem and heading-3): section titles; heading-2 drops to 1.875rem and heading-3 to 1.5rem under 760px.
- **View title** (staff): the "Today" heading and each dashboard view title; 1.5rem under 560px.
- **Title** (heading-5/6, title-1 to title-3): card and modal titles, feature names.
- **Body** (body-3; body-6 for small): reading copy. Inner-page intro copy caps at about 38rem.
- **Label** (caption-3/4, badge and pill text): pills, tags, chips, meta lines.
- **Desk figures** (staff): the greeting is Manrope 500, fluid 1.75–2.625rem, -0.03em; glance counts, the day's takings and the board count are 2.125rem/600 tabular; trend values 1.5rem/600; visit times 700 tabular inside the meta line. Nothing in the staff app goes below 0.75rem.
- **Table head** (staff): uppercase, 0.04em tracking, muted, on the mist band. This is the only uppercase label pattern in the staff app.

### Named Rules
**The Tabular Numbers Rule.** Every number a person compares (board times, need counts, day totals, table cells, chart axes, money) is set in tabular figures.

**The One Family Rule.** Outside the homepage and the editorial pages (`body.ap-page`), Manrope is the only typeface; hierarchy comes from size and weight, not from a second family.

### Homepage (`body.home-ap`)
**Display Font:** Marcellus 400 (with Times New Roman, serif), self-hosted from `assets/fonts/marcellus-400-latin*.woff2`.
**Body Font:** Manrope variable 200 to 800 (with system-ui, sans-serif), self-hosted from `assets/fonts/manrope-latin*.woff2`; the homepage loads no Google Fonts.

**Character:** A carved-label classical capital face, used only at size, set against plain Manrope for everything that is read or pressed. Like the engraved name on an apothecary jar beside a printed instruction leaflet.

- **Display** (`ap-display`): the three-line hero headline (one phrase per line, never wrapping on wide screens), fluid from 3rem to 5.5rem at 0.98 line height, Deep Ink on stone; 2.75rem to 4rem under 760px. The arch line that appears as the arch opens uses the same face, white, fluid from 2.5rem to 5rem.
- **Close** (`ap-close`): the closing band headline, fluid from 2.5rem to 5.25rem, max 14ch.
- **Statement** (`ap-statement`): the word-by-word promise sentence, fluid from 2rem to 4rem.
- **Headline** (`ap-headline`): section heads, fluid from 2.25rem to 3.75rem, max 16ch, balanced. A smaller Marcellus subhead runs 1.75 to 2.5rem.
- **Numeral** (`ap-numeral`): the 1, 2, 3 of "How online booking works"; 2.75rem under 760px.
- **Index name** (`ap-index-name`): treatment names in the index, fluid from 1.5rem to 2.25rem.
- **Title** (`ap-title`): step and timeline-panel titles; promise titles at 1.375rem; timeline tab labels at 1.25rem; the next-open-time value at 1.375rem.
- **Question** (`ap-question`): FAQ questions; 1.1875rem under 760px.
- **Lead** (`ap-lead`) and **Body** (`ap-body`): Manrope in Quiet Ink, max 44 to 46ch for leads and 60ch for FAQ answers; FAQ and timeline copy runs 1.0625rem/1.65.
- **Button** (`ap-button`): Manrope 600 for the primary pill and underline links.
- **Caption** (`ap-caption`): plate captions and the arch caption under the static arch (0.8125rem); the wide plate's caption is 0.9375rem.

Figures are tabular across the homepage (`font-variant-numeric: tabular-nums` on the body).

**The Carved Label Rule (homepage and editorial pages).** Marcellus is set only at 1.125rem and above, only in weight 400, and only for headings, names, numerals, questions, the next-open-time value and the close motto. Running text, links, buttons and captions are always Manrope.

### Editorial pages (`body.ap-page`)
The homepage faces and scale, self-hosted through `editorial.css` (no Google Fonts). The page title (`ap-h1`) is Marcellus, fluid from 2.75rem to 4.75rem, max 16ch, left-aligned over a 1px Spruce Ink rule. Section heads use `ap-h2` (2.25 to 3.75rem) and `ap-h3` (1.75 to 2.5rem); dentist, treatment and value names are Marcellus at 1.375 to 2.125rem; the values ledger numerals (01 to 03) run 2.75 to 4rem. Eyebrow and caption text is never below 0.8125rem.

## Layout

The spacing scale is fixed in base.css ("only these values"): 2, 4, 8, 12, 16, 24, 32, 40, 48, 64, 80, 96px (`--space-25` to `--space-900`). Touch targets are at least 44px (`--touch-min`), which every button, nav link, rail link, slot pill and row action honours.

**Public pages.** Operational inner pages use 5vw side padding. The header is a flat, full-width bar (68px, 5vw side padding, solid page ground, no blur or shadow) that gains a hairline rule when scrolled; on the homepage and the editorial pages its ground is stone and its edges sit on the 1360px editorial column. Grids collapse 4 → 2 → 1 columns at 1000px and 760px.

**Editorial pages (`body.ap-page`).** The homepage column (1360px, `clamp(16px, 5vw, 72px)` gutter) and section rhythm (`clamp(72px, 9vw, 144px)`), alternating stone and mist bands and ending on the spruce close. About: page head; story beside a 4:5 plate (1.05 : 1); mission and vision as a ruled two-column band; dentists as 3:4 portrait plates in three columns; clinic spaces as three captioned plates; values as a ruled three-column ledger. Services: page head; a flat ruled filter strip; a catalog of treatment entries four to a row (three under 1100px, two under 820px, thumbnail rows under 600px); a three-column "Before treatment begins" strip; the close. Contact: page head with the live Manila status pill at its right; the clinic ledger beside a hairline-framed map (0.95 : 1.05); the inquiry (sticky guidance 0.75 : form 1.25) on mist. Log in and Sign up: a 1120px split shell, the spruce panel (cropped plate, Marcellus line, three ruled highlights, motto) beside a flat white form card; under 900px the form comes first and the panel follows as a compact band without its photo. Splits stack at 900px; three-column grids go to two at 1000px and one at 760px. Breakpoints in use: 1100, 1024, 1000, 980, 900, 820, 760, 600, 560px.

**Homepage (`body.home-ap`).** An editorial column of up to 1360px with a fluid gutter (`clamp(16px, 5vw, 72px)`); the promise sentence narrows to 1200px. Sections breathe in fluid padding rather than the fixed scale: `clamp(80px, 10vw, 160px)` for ordinary sections, `clamp(96px, 14vw, 200px)` for the promise and `clamp(96px, 13vw, 200px)` for the close. The order is: arch hero (full viewport up to 62.5rem, pulled up under the header): headline, sub copy, actions and the ruled ledger in a 1.5fr column, the film in a tall arch in a 0.72fr column standing on the floor of the viewport; from 1024px with motion allowed the hero holds through 230svh of scroll while the arch opens to the full viewport; the promise sentence; a tall plate beside the ruled promises (split 1 : 1.05); the treatments index on a mist band; a full-bleed wide plate (`clamp(420px, 72vh, 820px)` tall); three ruled steps and the visit timeline (tabs | panel | plate); FAQ with a sticky head on the left; the spruce close. Section heads pair the headline with its lead on one baseline (1 : 0.8). It collapses at 1100px (index loses its description column, the timeline drops its plate), 900px (hero, splits, section heads and FAQ stack; the tall plate goes 4:3) and 760px (steps stack with rules between, ledger labels narrow to 7.5rem and the film control sits at the arch's lower left, the wide plate is 56vh).

**Staff dashboard.** A top bar (brand pill | section pills in one white pill group, right-aligned | search, Refresh, light/dark switch, account menu) over a working area capped at 1680px (padding 28px top, clamp(1rem, 2.4vw, 2rem) sides). The search field shows from 1600px; narrower, a round button opens Appointments search. Under 1240px the pills drop to a second row that scrolls sideways. Today stacks: the greeting with the four Needs-you counts under it and the date chip, Sales report and Register walk-in on the right; four week figures; then a 12-column desk grid: Day so far (4), Today's visits (5), Robi (3); Chair time today (6), Treatments (3), Stock alerts (3). From 1240px a long board scrolls inside its card (30rem). Between 761 and 1239px the grid is two columns with the board first and full width; under 761px one column. Every other view follows one grouping rule: the page head holds the title and actions; a labelled toolbar (Period, Show as) holds controls that change the whole view; search and filters sit in a toolbar inside the table card they act on; related cards sit under a group title.

## Elevation & Depth

A hybrid: tonal layering and 1px hairlines carry structure; soft spruce-tinted shadows mark floating chrome and respond to hover. In the staff desk, white cards lift off the pale blue canvas with one soft shadow (`--desk-shadow`: 0 1px 2px at 5% plus 0 10px 28px -16px at 18%, navy-tinted) and no border.

### Shadow Vocabulary
- **Rest** (`0 2px 4px rgba(19,46,49,0.06), 0 1px 2px rgba(19,46,49,0.04)`): slot-pill hover.
- **Lift** (`0 8px 22px rgba(19,46,49,0.09), 0 2px 6px rgba(19,46,49,0.05)`): button and panel hover, popovers, toasts, tooltips. The public header carries no shadow; a hairline marks it once the page scrolls.
- **Dialog** (`0 20px 50px rgba(19,46,49,0.16), 0 4px 12px rgba(19,46,49,0.08)`): modals, confirm dialogs, the slide-over drawer.

Dialog backdrops are spruce at 62% with a 4px blur; the drawer backdrop is spruce at 48%.

### Named Rules
**The One Lift Rule (staff).** Every staff surface (cards, figure cards, the top bar pills, buttons, the date chip) declares its elevation once: the desk shadow, never a border as well. Inside a card, rows separate by spacing and hover fills, and lists by a 1px `--desk-line` hairline.

Note on the shipped staff stylesheet: admin.css still carries older rules from before the desk; the "Clinic desk" layer at its end overrides them. Remaining drift: stock low/out bars on the Stock view use one-off amber and red values (#D7962C, #C05247); and `.badge` and `.link-btn` are redefined there with slightly different fills from components.css and base.css. These are recorded as drift, not as rules to copy.

**The Lift On Hover Rule.** On the public inner pages, shadows and a 2 to 3px rise appear as a response to hover, not at rest (buttons, panels, service cards).

### Homepage (`body.home-ap`)
Flat. The homepage has no shadows and no cards: depth comes from the film in its arch, from spruce and mist bands against stone, and from photographs. Structure is drawn with 1px rules. The arch veil is a flat `rgba(15, 38, 41, 0.58)` (no gradient) that rises from nothing to 90% of that strength only as the arch opens. The service modal and shared header keep their site-wide treatment.

**The Hairline Ledger Rule (homepage).** Lists are ledgers, not card grids: a 1px Spruce Ink rule opens the index, the steps, the timeline tabs and the FAQ, and 1px Hairline Sage-Grey rules separate their rows. On spruce, rules are on-dark at 28 to 35%.

## Shapes

Radii come from a Tailwind scale in base.css: 2, 4, 6, 8, 12, 16, 24px and full. In practice: inputs' staff variants use 6px (`radius-sm`); staff buttons, nav pills, row actions and chips are fully round; form fields use 8px; popovers, toasts and panels' inner items use 12px (`radius-md`); public cards, panels, the final CTA card and dialogs use 16px; pills, tags, badges, the public header and its nav links are fully round. Borders are 1px hairline by default, 1.5px on form fields and slot pills, 2px on public buttons. Photos are clipped to their card radius with an 8px inner crop inside 16px service cards.

**Homepage.** Two shapes: the full pill (the primary button) and the circle (the 44px tooth pause control and the 2.5rem treatment arrow). Everything else is square-edged: rules are straight 1px lines, and the FAQ mark is a plus drawn from two 1.5px strokes.

## Components

### Buttons
Confident and soft-cornered, with a small lift on hover.
- **Shape:** gently rounded (6px), 2px border, 44px minimum height, 600 weight.
- **Solid:** teal fill, white text, hover to deep teal.
- **Ghost:** transparent with a 28% spruce border; hover fills mint with a teal border.
- **CTA (on spruce):** white fill, spruce text, 8px radius; hover to mint.
- **Danger:** `danger` fill, `danger-deep` on hover.
- **Hover / Focus:** rise 2px with the Lift shadow, trailing icon nudges 3px right, press scales to 0.98; focus is a 3px amber outline at 3px offset. Disabled is 65% opacity with a progress cursor.
- **Staff variant:** inside the dashboard buttons drop to 1.5px borders and 0.85rem text; ghost text is deep teal.

### Chips and Pills
- **Status pill:** fully round, 1px border in the status border colour, a 0.45rem dot before the label, 0.78rem/600 text.
- **Slot pill (booking):** white, 1.5px border, 44px tall; selected fills teal with white text and a one-time ripple.
- **Badge:** cyan wash or mint fill with deep-teal text. The Sample badge marks placeholder content.
- **Walk-in tag (staff):** sage fill, spruce text, 700 weight.

### Cards / Containers
- **Corner Style:** 16px public and staff (`--desk-radius`); visit and dentist rows 12px.
- **Background:** white on porcelain; panels use sage.
- **Shadow Strategy:** see Elevation (lift on hover public; one desk shadow in staff).
- **Border:** 1px hairline sage.
- **Internal Padding:** 24px public cards, 32px panels (20px on phones), 18/20px staff cards with the title in the card's own flow.

### Inputs / Fields
- **Style:** white, 1.5px hairline border, 8px radius, teal caret; staff search and filter fields use a 1px strong border, 6px radius and 44px height.
- **Focus:** 3px amber outline, 1px offset.
- **Error:** `danger` border on a #FFF8F7 field, with a reserved-height message line in `danger` so layout never jumps.

### Navigation
- **Public header:** flat full-width bar in the homepage's apothecary-editorial manner, shared by every public page. Brand left; links follow it as plain 0.875rem/500 text in `#3D5654` with a 1px underline drawn in on hover (rule colour) and held in spruce ink for the current page (underline plus ink, never colour alone). Right: "Log in" as a text link and one outlined spruce pill, "Book an appointment", that fills with ink on hover; signed in, patients get My Portal (text link) and Book (the pill), admins get Dashboard (the pill). After those comes the light/dark switch, on every page for everyone: a 44px round hairline button in header ink, moon offering dark and sun offering light. Signed in, the account comes last, at the far right: a solid initials disc in the header's own ink (spruce with porcelain initials; light with spruce initials on the film's veil and in dark), the name and a chevron. It opens a small card on its own surface (card, hairline, lift) with the disc, name, role (Clinic staff or Patient) and Log out; Escape or a click outside closes it. In the phone menu the switch becomes a labelled row ("Switch to dark theme") and the account shows as the card itself, centred, with Log out as a full-width outlined row. No teal fill anywhere in the bar. On the homepage, once the opened film reaches the top (`body.hero-under`), the bar turns light-on-veil over a flat 42% spruce tint. Under 980px it folds into a two-bar toggle that rotates into a cross, opening a full-height panel on the page ground with links set as a hairline-ruled ledger (1.5rem/500) and a filled spruce "Book an appointment" at the foot.
- **Staff top bar:** a white brand pill (teal round logo, "DentaCare"), then one white pill group holding every section as a 38px pill in 0.8125rem/600 ink; hover fills Desk Pale; the current section is a teal pill with white text that glides between sections (the gooey pill). Amber count badges sit inside their pill. Tools are 44px white rounds: search, Refresh (R), the light/dark switch, and the account initials, which open a `details` menu (name and role, View website, Log out) closed by Escape or an outside click. The initials sit in a solid teal disc with white type and a 2px ring in the card colour (the menu opener acts, so it may wear teal); open, a second teal ring shows. Register walk-in lives on Today as the one solid action, with N as its shortcut; the top bar has no separate add button. Under 1240px the pills move to their own row and scroll sideways, keeping the current one in view; under 600px the brand shows only its logo.

### Greeting and Needs You (staff)
Today opens on "Good morning, Ana" (Manila time of day and the staff member's first name). Under it, four counts read as one line: bookings to confirm, walk-ins waiting, the unpaid total (with the bill count), and stock alerts. Each is a button to its queue; a large tabular count over a small icon and label. A count with something in it turns amber ink with an amber icon; the unpaid total stays neutral because it is a standing ledger, not today's queue.

### Week Figures (staff)
Four white cards compare the last 7 Manila days with the 7 before: collected, visits (cancelled and no-show left out), new patients and the average bill. Label and icon top left, a 72px chair-cyan sparkline of the 7 days top right (a day with no bills breaks the average's line), the value bottom left, and the change bottom right in deep teal (up), red (down) or muted ("New this week", "Same as last week").

### Today's Visits (signature, staff)
A time-ordered list of today's visits and walk-ins. Each row: initials in a round, the name (700 ink) with its tags, a meta line "time · treatment · dentist", the status pill, and its one action (a round teal-bordered Confirm or Complete). A row that needs staff is tinted amber paper with amber-tinted ink; the visit in the chair now is tinted cyan wash and tagged "In the chair" in deep teal; the next upcoming visit gets a small "Next" chip. Finished visits fold behind a "Show finished visits" link and render muted. Above the list: the count on the board, then Upcoming, Walk-ins and Patients split by hairlines.

### Changed-Since-Seen Tag (signature, staff)
A row that is new, or whose status changed, since the staff member last marked it seen carries a white, amber-outlined, full-round "New" or "Changed" tag next to the patient name, and the row flashes amber once (1.6s) when rendered. The tag is a button: pressing it marks the row seen (stored per Manila day in the browser) and removes it. The persistent signal is the tag; the row tint itself only stays amber if the visit also needs action.

### Now Line (signature, staff)
The visit list carries a live rule between visits that have started and those still to come: a chair-cyan dot, "Now" and the Manila time in deep teal, then a 2px chair-cyan line. It sits after the visit in the chair and before the Next visit, and at the end of the list once every visit has started.

### Day So Far (staff)
Collected today large, billed today beside it after a hairline; then "Visits done" as one 18px mark per plannable visit, teal when done and hatched Desk Pale when not (a single bar past 24 visits); then the last 7 days as rounded bars in pale wells, today's bar teal with its figure in a deep-teal chip.

### Robi Card (staff)
The desk's one deep surface: a deep-teal gradient with a soft cyan glow behind Robi's tooth orb, a white molar in a ring of glowing blue light that turns faster while he works or talks. A suggested question in white 1.125rem/600 asks it on click; under it a chat button, a white 56px voice button and a "suggest another" button. The orb breathes while Robi listens or speaks.

### Robi Page Move
When Robi takes the person to another page, a circle of his light spreads out from his orb (the chat's header avatar, or the launcher) and covers the page in 700ms: spruce night inside, a lit rim of near white to cyan to electric blue (#E8F6FF, #4FB3FF, #1E6BFF), a blue bloom at his spot. What he said ("Opening the Services page…") sits in the middle in #E9F1EE 1.125rem/500 over a 140px track with a running light; with the chat open on the right it centres in the room beside it. The cover sits under Robi's launcher and chat (z-index 84), so the conversation stays readable, and the page waits under it (clicks are blocked). The next page opens under the same cover (a classic script in every page's `<head>`, `core/robi-arrival.js`, sets it before the first frame), holds it 140ms, then draws it back into Robi's spot in 500ms, fading as it shrinks. These moves skip the site's cross-fade, and Robi's arrival skips the homepage intro. Under reduced motion nothing is drawn.

### Chair Time (staff)
How today's clinic hours (8 AM – 6 PM, stretched to whole hours around any visit outside them) are used across the active dentists: one bar split into used so far (deep teal), booked ahead (chair cyan) and free (hatched), with a legend of percentages; then one row per dentist with visits, what comes next, % booked and an hour meter (one cell per hour, teal when it holds a visit).

### Group Titles (staff)
Sets of related cards (Visits and Money & supplies in Analytics; Where it comes from in Revenue) open with a 1.0625rem/700 title.

### Footer
One Deep Spruce (`#0F2629`) footer on every public page, inside the 1360px column: brand with the Marcellus motto ("Where Healthy Smiles Begin", falling back to Manrope on pages without Marcellus), a one-line summary and an underline "Book an appointment"; a Clinic column (Home, About, Services, Contact); a Patient account column (Log in, Sign up, Patient Portal, Reset password); and Visit and hours as hairline-ruled rows (location, phone, hours) carrying a "Sample details" pill. A bottom bar under a 14% on-dark rule holds the copyright and the only Privacy Policy and Terms of Care links. Text is `#E9F1EE` and `#B5CBC6` (9:1); focus is a 2px white outline. Columns go 1.5 : 0.9 : 1 : 1.2, two columns at 980px and one at 640px. The staff app hides it.

### Toasts, Dialogs, Drawer
Toasts are porcelain glass (90% with 12px blur) with a coloured left edge per type and a 3px teal countdown bar; undo actions sit inline. Dialogs are 16px white with the Dialog shadow and pop in from 95% scale. The slide-over drawer (walk-in registration) uses a sage head and porcelain foot.

### Homepage components (`body.home-ap`)
Unhurried and exact: one pill, underline links, ruled lists, captioned plates.
- **Primary button:** full pill, 52px tall, 0 1.75rem padding, Action Teal fill, white Manrope 600, trailing arrow that slides 4px right on hover; hover to Deep Action Teal; press scales to 0.98. On spruce its focus outline turns white. It is the only filled button on the homepage and only ever says "Book an appointment".
- **Underline link:** the secondary action ("Explore treatments", "See every open time", "Contact the clinic desk"). Manrope 600, 44px target, 1px underline in the text's own colour at a 6px offset that tightens to 3px on hover; on stone it hovers to Deep Action Teal, on spruce it uses on-dark text and hovers to white.
- **Hero arch:** the local film (`object-fit: cover`) inside an arch whose crown radius is half its width, over a mist ground carrying the poster frame, with a small caption beneath when static. It plays only while on screen and never plays under reduced motion or Save-Data (the poster stays). A 44px round control (spruce at 55%, white glyph) at the arch's lower left pauses and resumes it (`aria-pressed`, label swaps between Pause and Play); it tracks the arch's edge while it opens and stays clear of the Robi chat bubble.
- **Hero ledger:** a 34rem definition list under a 1px ink rule, rows split by Rule hairlines, labels in Quiet Ink 0.875rem (9.5rem column) and values in Manrope 1rem. The first row is live: the next open time from the clinic schedule in Marcellus 1.375rem (`aria-live`). The labels are data labels, not section eyebrows.
- **Arch opening:** from 1024px with motion allowed (script adds `.is-live`), scroll progress p drives a `clip-path: inset(... round r r 0 0)` from the arch slot to the full viewport, the copy fades by p × 2.2 and lifts, the veil deepens and the line "Nothing starts until you have agreed to the plan." fades in after p 0.62. The film starts offset so the patient's face sits in the closed arch and drifts back to its true frame as it opens. Transforms, opacity and clip-path only.
- **Treatments index:** rows of name (Marcellus), description, duration (right-aligned, Manrope 600) and a 2.5rem circular arrow, 6.5rem minimum height. Each row is a button that opens the service modal; on hover or focus the name slides 0.5rem right and the arrow fills teal.
- **Plates:** photographs as `figure` + caption. Tall (4:5, 2px corner, 4:3 under 900px), wide (full bleed, `clamp(420px, 72vh, 820px)`), and panel (4:5, beside the visit timeline, hidden under 1100px). Captions sit 0.85 to 1.25rem below in Quiet Ink caption type. No borders, no shadows.
- **Promises:** a ruled two-column list (Marcellus title | Manrope text) beside the tall plate; one column under 900px.
- **Dentist profile:** the chosen dentist's portrait as a 4:5 plate (2px corner, full height of the profile from 1100px down, square under 760px) beside a ruled profile. Above the profile, the roster is the tab list: a 48px round face, the short name and the practice, over a hairline with a 2px teal underline on the chosen dentist. Then the name in Marcellus 3rem, the bio, a days and hours ledger under a Spruce Ink rule and the Book pill. A new choice wipes its portrait up over the last (800ms clip) while the profile fades through.
- **Steps:** three columns under a Spruce Ink rule, divided by vertical hairlines, each led by a large Marcellus numeral.
- **Visit timeline:** ruled tab list in Marcellus 1.25rem; the active tab darkens to Spruce Ink and indents 1rem; panels fade in (500ms).
- **FAQ:** native `details` rows under a Spruce Ink rule, Marcellus questions, 4.5rem minimum row, and a 14px plus mark whose vertical stroke rotates flat (400ms) when open.
- **Close band:** full spruce, the largest Marcellus line after the hero, quiet lead, the primary button and an underline link, then the motto in Marcellus 1.125rem; the homepage footer continues the same spruce under a 14% on-dark rule.

### Editorial page components (`body.ap-page`)
The homepage's pill, underline link, plates and close band (shared through `editorial.css`), plus:
- **Outline pill:** 52px spruce-outlined pill that fills with ink on hover; for secondary guidance that must not compete with booking ("Not sure? Ask Robi"). Teal stays on "Book an appointment" and the form submit.
- **Ledger:** `dl` rows (label 10rem | value) under a Spruce Ink rule, split by Rule hairlines; Sample pills sit beside the label. One column under 600px.
- **Treatment entry (Services):** 3:2 plate button (opens the service modal), Marcellus name (1.375 to 1.625rem) with a right-aligned tabular duration, description, then "View details" and "Book" as underline links; entries are separated by a bottom hairline, no card. Entries in a row share subgrid rows, so names, descriptions and links line up. Under 600px each entry is a row: a 6.5rem square thumbnail beside its text.
- **Sample pill:** a quiet hairline pill (Rule border, Quiet Ink, 0.75rem/600) so placeholder clinic details stay honest without shouting.
- **Fields:** white, 1px `#7A938E` outline (3.2:1 on white), 4px radius, 48px tall, 2px teal focus ring. The inquiry form sits in a flat white panel with a Rule border; the sign-in card is the same at 12px radius, no shadow.
- **Google button:** hairline pill with the Google mark drawn in CSS so it survives busy-label swaps.
- **Lightbox (About):** Deep Spruce with a Marcellus caption and hairline pill controls.
- **Step path:** an ordered list of 3rem round nodes (Marcellus numerals, 1px Rule border on stone) joined by a 1px Rule spine, each step a Marcellus title over Manrope text. The current step's node is filled teal and may carry a mist "You are here" tag. On the booking gate the path is scroll-linked (`assets/js/components/scroll-path.js`): a reading line at 72% of the viewport lights each node it passes (border and numeral to ink) and fills the connector after it in a 2px teal line, both ways as the visitor scrolls; under reduced motion every node is lit and nothing fills. The Welcome card uses the same path at 2.5rem, statically, with "Create your account" done and its connector drawn once after the check mark.
- **Booking (`body.booking-page`):** signed out, the gate pairs "Start with a free patient account" (one teal pill, an underline link to log in, a ruled "Contact the clinic desk" line, a captioned plate) with the step path. Signed in, a flat white form card (12px, Rule border) holds the three-step progress (2px mist track, teal fill), then ruled fieldsets with Marcellus legends: Who and what, Day (4px-cornered day chips with Marcellus dates; selected teal, Sundays dashed), Time (hairline slot pills, selected teal), and a note. Review and Done use a ruled `dt | dd` ledger. "Your appointments" is a sticky ruled list on stone, not a card. Each step pane rises 12px and fades in over 500ms.
- **Ledgers for reading and wayfinding:** Privacy and Terms set each section as a ruled row (Marcellus heading | 1.125rem text at 60ch) under a Spruce Ink rule, ending on cross-links. The 404 page lists four destinations as index rows like the homepage treatments index (Marcellus name, description, circular arrow that fills teal on hover). The signed-out Patient Portal lists its four tabs the same way.

### Homepage motion
One curve, `cubic-bezier(0.22, 1, 0.36, 1)` (`--ap-ease`), as site-wide. The hero opens with a once-per-load intro (`assets/js/components/home-intro.js`, about 6 seconds, Web Animations throughout): the DentaCare lockup writes itself in at the centre and docks into the header; the clinic exterior photo opens upward from the bottom edge under the tagline title card; the molar then travels in true perspective (`perspective(1200px)` with translateZ) from the back of the scene, small and faint at the clinic entrance, to the front and middle of the screen while the title gives way and the photo dims; finally it glides to its stage beside the copy as the photo settles under the veil and the copy, callout and ledger rise in. Skip, Escape or scrolling away freezes the current frame and eases to the settled hero in 460ms; `?nointro` skips it, `?intro` forces it, and an anchor link or reduced motion never arms it. The promise sentence reveals word by word as it scrolls through the viewport, each word moving from 24% to full ink over 600ms, and each of its three sage promises gains a mint marker wash (55% #9EE6C8, the lower 0.36em) that draws in over 700ms once its last word lights. The sentence sits on lifted porcelain, the first light field after the nocturnal hero, closed by a hairline; the script arms this, so without script the sentence is fully visible. Hovers run 300 to 500ms. Under reduced motion every animation is removed, transitions drop to 1ms, every word is lit and the film does not play.

### Homepage media
The hero backdrop is the clinic's own exterior photo (`about-960/1440/1920`, WebP with JPEG fallback), full bleed under a spruce veil that is near solid behind the copy and lighter behind the tooth; besides it the homepage shows the three dentist portraits (`dentist1-3`, WebP at 480 and 960w), all served from the site itself. The hero's centrepiece is a WebGL porcelain molar with gold kintsugi veins on a grey stone slab, standing in a spruce arch niche lit by a warm key and a cool sage rim (`assets/js/components/hero-tooth.js`, three.js 0.170.0 from jsDelivr via the import map): it turns slowly, can be dragged to spin, pauses from the 44px round control, renders only while on screen and holds still under reduced motion. If WebGL is unavailable the stage stays empty and the copy carries the hero. The clinic films and room photos stay in `assets/` for the inner pages. Provenance and licence for each photo lives in `frontend/assets/images/photos/README.md`.

## Do's and Don'ts

### Do:
- **Do** set every page on porcelain (`calm-canvas`) with white working surfaces and 1px `support-border` hairlines.
- **Do** keep clinical teal for actions and current location only, with deep teal on hover.
- **Do** use the base.css spacing scale (2 to 96px) and keep touch targets at least 44px.
- **Do** show status as pill + dot + label using the five status families.
- **Do** use tabular figures for times, counts and money.
- **Do** reserve amber for focus (outside the homepage) and, in the staff app, for "needs you" and New/Changed.
- **Do** use the single motion curve `cubic-bezier(0.22, 1, 0.36, 1)` at the duration tokens, and provide a reduced-motion fallback for every transition and animation.
- **Do** mark placeholder content with the Sample badge rather than presenting it as fact.
- **Do** scope homepage styling to `body.home-ap`, and editorial-page styling to `body.ap-page` through `editorial.css`; operational pages keep the site-wide system.
- **Do** set homepage headings, names, numerals and questions in Marcellus 400 at 1.125rem and above, and everything read or pressed in Manrope.
- **Do** give every homepage photograph a caption and record every homepage photo or video in `frontend/assets/images/photos/README.md`, served locally.
- **Do** separate homepage rows with 1px hairlines, opening each list with a Spruce Ink rule.

### Don't:
- **Don't** use amber as decoration, a brand accent, or a generic warning tint outside its attention roles.
- **Don't** give a staff card both a border and the desk shadow; it declares its lift once.
- **Don't** bring the public header or footer into the staff app, or a dark shell or black fill into the light desk; the top bar is its chrome and teal its strongest colour. The person's own dark theme is the one night version, and it is spruce, never black.
- **Don't** convey status by colour alone.
- **Don't** introduce a second typeface outside the homepage and editorial pages, or browser-default easing anywhere.
- **Don't** use Marcellus outside `body.home-ap` and `body.ap-page` (the footer motto falls back to Manrope elsewhere), or in bold, small sizes, body copy or controls.
- **Don't** repeat legal links in the footer menu, or use ALL-CAPS button labels on public pages.
- **Don't** fill anything teal on the homepage except the "Book an appointment" pill (and the treatment arrow on hover).
- **Don't** add cards, shadows, gradients or glass panels to the homepage; the veil is flat and the ledger is ruled.
- **Don't** hotlink homepage media or autoplay the film under reduced motion or Save-Data.
