# Setup

## Requirements

- Node.js 22 or newer (runs the Express server, `npm` scripts and tests)
- A Supabase project (current project ref: `czlqntzkjtwgysfbyogr`)

## 1. Install and run the website

```powershell
npm install
npm run dev
# open http://localhost:8080
# API check: http://localhost:8080/api/health
```

`npm run dev` starts the Node.js/Express server (`backend/server.js`),
which serves the website and the `/api` routes on one port. To use another
port or Supabase project, copy `.env.example` to `.env` and fill it in.

Always open the site through `http://localhost:…`, not by double-clicking
an HTML file: JavaScript modules and Google sign-in do not work from `file://`.

## 2. Connect the database

```powershell
npx supabase login
npm run db:link        # asks for the database password
npm run db:push        # applies supabase/migrations/ in order
```

Then run `supabase/seed.sql` once in Dashboard -> SQL Editor to add
the clinic info, services, dentists and opening hours.

## 3. Configure sign-in (Supabase Dashboard)

1. **Authentication -> Sign In / Providers**
   - Email: turn **Confirm email** ON, minimum password length **8**
   - Google: enable it, paste the client ID and secret from Google Cloud Console
2. **Authentication -> URL Configuration**
   - Site URL: `http://localhost:8080` (your real domain when you go live)
   - Redirect URLs: add `http://localhost:8080/**`
     (and `https://YOUR-DOMAIN/**` when you go live)
3. Optional: **Authentication -> Emails -> Confirm signup**: set the subject
   to "Confirm your DentaCare account"

## 4. Make yourself an admin

Sign up once on the website, then in SQL Editor:

```sql
update public.profiles set role = 'admin' where email = 'YOUR_EMAIL';
```

## 5. Deploy Edge Functions & secrets (optional for AI & email automation)

Configure secrets in Supabase (`supabase secrets set ...` or Dashboard -> Edge Functions -> Secrets):

- `RESEND_API_KEY` & `EMAIL_FROM` (for `send-appointment-email`)
- `INTERNAL_WEBHOOK_SECRET` (for `send-appointment-email` and `appointment-reminders` cron triggers)
- `LLM_API_KEY` (needed for Robi's full conversational mode. A Gemini key by default. `GEMINI_API_KEY` or `OPENAI_API_KEY` also work. Without one, Robi still answers common questions from live clinic data, but it can't hold a free-form conversation)
- `LLM_PROVIDER=openai` and optionally `LLM_BASE_URL` (to use OpenAI or an OpenAI-compatible endpoint; `gpt-*` model names pick OpenAI automatically)
- `LLM_MODEL_PATIENT` / `LLM_MODEL_ADMIN` / `LLM_MODEL` (optional model overrides; both modes default to `gemini-3.8-flash`. The old `LLM_MODEL_DEN` / `LLM_MODEL_QUACK` names still work)
- `LLM_FALLBACK_MODEL` (optional, comma-separated. Gemini models to try when the main one is busy or retired. Defaults to Google's `gemini-flash-lite-latest,gemini-flash-latest` aliases; `none` turns backups off)
- `LLM_THINKING` (optional. How much Gemini reasons before replying: `minimal` (default), `low`, `medium`, `high`, or `default` to leave it to Google. Lower is faster; raise it only if answers get careless. A model that refuses `minimal` is stepped down to `low` automatically)
- `LLM_HEDGE_MS` (optional, default `6000`. If the main model hasn't answered after this many milliseconds, the first backup model is asked as well and whichever answers first is used. `0` turns it off)
- `ROBI_TTS_VOICE` / `ROBI_TTS_MODEL` / `ROBI_STT_MODEL` (optional voice overrides; the old `DR_QUACK_*` names still work. Robi's voice is a refined British AI butler: male, received-pronunciation accent, slightly low pitch, measured and formal, using Gemini voice `Charon` on `gemini-3.8-flash-tts` by default, or `onyx` on `gpt-4o-mini-tts` with OpenAI. Try `Iapetus` or `Orus` with Gemini for a different timbre. Transcription uses the chat model. The same `LLM_API_KEY` powers both. Without a key, the browser's own speech engines are used: an Irish or British female voice when the device has one)
- `ALLOWED_ORIGINS` (comma-separated origins, e.g. `http://localhost:8080,https://YOUR-DOMAIN`)

Then deploy or run locally:

```powershell
npm run fn:serve       # run supabase/functions/ locally
npm run fn:deploy      # deploy all Edge Functions to Supabase
```

## 6. Check everything

Copy `.env.example` to `.env`, paste your project URL and publishable key
(Dashboard -> Project Settings -> API), then:

```powershell
npm test
npm run verify
```

`.env` is only read by this check. The website's own connection settings
are in `frontend/assets/js/core/config.js`.

## Deploying

Upload the contents of `frontend/` to any static host (Netlify, Vercel,
GitHub Pages, cPanel). Add the live address to the Supabase Site URL and
Redirect URLs (step 3).

## Troubleshooting

| Symptom | Fix |
|---|---|
| Sign-up says "This feature isn't ready yet" | The account migration isn't applied: `npm run db:push`, then `npm run verify` |
| "This confirmation link didn't work" | The link expired or was used. Log in and choose "Resend confirmation email" |
| Google sign-in skips the username step | Add `http://localhost:8080/**` to Redirect URLs (step 3) |
| `db:push` says a migration would be "inserted before the last migration" | `npx supabase db push --include-all` (all migrations are safe to re-run) |
| Booking fails with `invalid input value for enum appointment_status` | See below |

The `appointment_status` type must contain pending, confirmed, cancelled,
completed and no_show. Check it in SQL Editor:

```sql
select enumlabel from pg_enum e
join pg_type t on t.oid = e.enumtypid
where t.typname = 'appointment_status' order by e.enumsortorder;
```

Re-add a missing value on its own, outside a transaction:
`alter type public.appointment_status add value 'confirmed';`
