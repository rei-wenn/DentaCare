# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Two audiences, treated as equally important:

- **Patients** — prospective and returning patients of a local dental clinic. They are deciding whether to trust the clinic, then creating an account (email or Google) to book, check or cancel a visit, often on a phone.
- **Clinic staff** — front desk and admin. They run the working day from the staff dashboard: overview numbers, today's schedule, appointments, the walk-in queue, patient records, bills and payments, and stock alerts.

## Product Purpose

The clinic's public website plus its patient account system and staff dashboard. Patients can find the clinic, understand its services and dentists, and book and manage visits online. Staff keep the schedule, patient records, payments and stock in one system instead of paper.

Success means all three, equally: fewer manual steps for patients and staff, enough credibility that new patients choose DentaCare, and accurate, easy-to-find clinic records.

## Positioning

Gentle, organized dental care: comfortable treatment and plain-spoken explanations, backed by a booking and account system tied to the same schedule, records and payments the clinic staff actually use. The differentiator is the pairing of a calm patient experience with real clinic operations, not a marketing claim.

## Operating Context

- Appointments are booked against individual dentist schedules, Monday to Saturday by default; Sundays closed. Real opening hours are not confirmed yet.
- The dentist team covers general dentistry, orthodontics, and cosmetic/restorative work.
- Services currently listed: check-up and cleaning, fillings and restoration, braces and alignment, teeth whitening, tooth extraction, dental X-ray, root canal treatment, dentures and crowns.
- Patient workflow: create account → choose a username → book by dentist, service, date and time → clinic confirms and reminds → visit and pay. Payment and balance are recorded after the visit.
- Walk-in patients are tracked in the same system alongside booked appointments.
- Money is shown in Philippine pesos in the current sample data.
- The clinic is in Alangilan, Batangas, Philippines; the map pin (13.78408, 121.07439) is the Batangas State University Alangilan campus.

## Capabilities and Constraints

- No capability is fixed. Everything is still under development and may change; the list below describes what exists today, not a required feature set.
- Present today: a static multi-page HTML/CSS/JavaScript frontend with no build step, and a Supabase backend (Postgres, auth with email and Google, row-level security, database functions).
- Patient accounts use a username; sign-up checks username and email availability, and an email confirmation step.
- Booking, cancellation and staff actions are enforced in the database (row-level security and database functions), not by the frontend alone.
- Terminology in use: "patients"; "Admin dashboard" / "Staff dashboard"; "Sign Up" and "Log In" (not "register" or "sign in"); "Book an appointment".
- Explicitly undecided: the final feature set, the real clinic address, phone, email and opening hours, and whether walk-ins, inventory, medical records and billing remain.

## Brand Commitments

- Name: **DentaCare Clinic**.
- Motto used on the home hero: "Where Healthy Smiles Begin".
- Voice evident in existing copy: warm, plain and reassuring; explains what will happen and what it costs, without clinical jargon or pressure.
- The three dentists named on the About page are the programmers' names used as demo content, not confirmed real staff. Seed data (`supabase/seed.sql`) uses different invented names: Dr. Maria Santos, Dr. Paolo Reyes, Dr. Angela Cruz.

## Evidence on Hand

- Real: the clinic name and motto, and the operating model the site represents (dentists, services, appointments, payments, walk-ins, stock).
- Sample only: dentist names and bios, address, phone, email, opening hours, service prices, and all seed data in `supabase/seed.sql`.
- Absent: real clinic photos (`frontend/assets/images/photos/` holds only a README), any logo or brand asset (the previous favicon is deleted in the working tree), testimonials, patient numbers, certifications, reviews and confirmed pricing.
- Future work must not fabricate any of the absences above or present sample values as facts.

## Product Principles

1. Patients and staff are equal users; a change that helps one must not make the other's day harder.
2. One source of truth: what a patient books must match what staff see in the schedule, records and payments.
3. Say it plainly: name the step, the reason and the cost before anything happens.
4. Stay easy to change while the product is still being shaped; avoid locking in features or content that are still in flux.
5. Never dress up sample data as proof; placeholders must read as placeholders.

## Accessibility & Inclusion

No formal standard has been set. The current build uses semantic HTML, labelled images and controls, and keyboard-operable dialogs; treat that as a convention to preserve rather than an audited commitment.
