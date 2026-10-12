# DentaCare backend (Supabase)

1. `npm i @supabase/supabase-js` and `npm i -g supabase`
2. `supabase login` -> `supabase init` -> `supabase link --project-ref YOUR_REF`
3. Copy `supabase/migrations/*` and `supabase/seed.sql` into your project's `supabase/` folder
4. `supabase db push`   (then run seed.sql in the Dashboard SQL Editor)
5. Dashboard -> Authentication -> Providers: enable Email and Google
   Dashboard -> Authentication -> URL Configuration: add your site URL + redirect URLs
6. Make yourself admin (SQL Editor, after signing up once):
   update public.profiles set role = 'admin' where email = 'YOUR_EMAIL';
7. Copy `src/api/*` into your frontend and fill `.env` from `.env.example`
