-- =====================================================================
-- DentaCare: patient accounts (usernames, sign-up checks, booking gate)
-- Idempotent: safe to re-run. Apply with `supabase db push` or paste in
-- Dashboard > SQL Editor.
--
-- Flow this supports:
--   Sign up (email)  : username + email + password -> email checked ->
--                      confirmation email -> welcome page
--   Sign up (Google) : Google -> "choose a username" -> welcome page
--   Log in           : clear errors (no account / wrong password /
--                      Google-only account / email not confirmed)
--   Booking          : only for signed-in patients with a username
--
-- 1. profiles.username (unique, case-insensitive)
-- 2. handle_new_user(): saves the username from sign-up
-- 3. username_available()  - sign-up form check        (visitors)
-- 4. check_email_status()  - sign-up / login messages  (visitors)
-- 5. set_my_username()     - Google users pick a name  (signed in)
-- 6. book_appointment()    - now requires a username   (signed in)
-- =====================================================================

-- ---------- 1. profiles.username ----------
alter table public.profiles
  add column if not exists username text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_username_format') then
    alter table public.profiles
      add constraint profiles_username_format
      check (username is null or username ~ '^[A-Za-z0-9_]{3,20}$');
  end if;
end
$$;

create unique index if not exists profiles_username_lower_idx
  on public.profiles (lower(username));

-- Shared rule used by every function below (3-20 letters, numbers, _ ;
-- a few names are reserved for the clinic).
create or replace function public.is_valid_username(p_username text)
returns boolean
language sql immutable
as $$
  select p_username ~ '^[A-Za-z0-9_]{3,20}$'
     and lower(p_username) not in ('admin', 'administrator', 'dentacare', 'support', 'staff', 'root');
$$;

-- ---------- 2. auto-profile on sign-up (email OR Google) ----------
-- Email sign-ups send { username } in user metadata. Google sign-ups have
-- no username yet, so it stays NULL and the site asks for one.
-- A taken/invalid username never blocks the sign-up itself; the person is
-- simply asked to choose another one on their first visit.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_username text := nullif(trim(new.raw_user_meta_data->>'username'), '');
begin
  if v_username is not null and (
       not public.is_valid_username(v_username)
       or exists (select 1 from profiles where lower(username) = lower(v_username))
     ) then
    v_username := null;
  end if;

  insert into public.profiles (id, username, full_name, email, avatar_url)
  values (
    new.id,
    v_username,
    coalesce(
      nullif(new.raw_user_meta_data->>'full_name', ''),
      nullif(new.raw_user_meta_data->>'name', ''),
      v_username,
      ''
    ),
    new.email,
    new.raw_user_meta_data->>'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
exception
  when unique_violation then
    -- two people grabbed the same username at the same moment
    insert into public.profiles (id, full_name, email, avatar_url)
    values (new.id, coalesce(new.raw_user_meta_data->>'full_name', ''), new.email,
            new.raw_user_meta_data->>'avatar_url')
    on conflict (id) do nothing;
    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- 3. is this username free? ----------
create or replace function public.username_available(p_username text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_valid_username(p_username)
     and not exists (
       select 1 from profiles
       where lower(username) = lower(p_username)
         and id is distinct from auth.uid()
     );
$$;

-- ---------- 4. does this email have an account, and how do they log in? ----------
-- Returns { exists, providers: ['email' | 'google' ...], confirmed }.
-- Lets the site say "no account with this email" or "use Google instead".
-- Note: this reveals whether an email is registered (by design, so the
-- forms can give clear messages). Supabase's built-in rate limits apply.
create or replace function public.check_email_status(p_email text)
returns jsonb
language sql stable security definer set search_path = public, auth
as $$
  select coalesce(
    (
      select jsonb_build_object(
        'exists', true,
        'confirmed', u.email_confirmed_at is not null,
        'providers', coalesce(
          (select jsonb_agg(distinct i.provider) from auth.identities i where i.user_id = u.id),
          '[]'::jsonb)
      )
      from auth.users u
      where lower(u.email) = lower(trim(p_email))
      limit 1
    ),
    jsonb_build_object('exists', false, 'confirmed', false, 'providers', '[]'::jsonb)
  );
$$;

-- ---------- 5. signed-in user chooses / changes their username ----------
create or replace function public.set_my_username(p_username text)
returns public.profiles
language plpgsql security definer set search_path = public
as $$
declare
  v_name text := trim(p_username);
  v_row  public.profiles;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '28000';
  end if;
  if not public.is_valid_username(v_name) then
    raise exception 'USERNAME_INVALID';
  end if;
  if exists (select 1 from profiles where lower(username) = lower(v_name) and id <> auth.uid()) then
    raise exception 'USERNAME_TAKEN';
  end if;

  update profiles
     set username  = v_name,
         full_name = case when coalesce(full_name, '') = '' then v_name else full_name end
   where id = auth.uid()
  returning * into v_row;

  if v_row.id is null then
    raise exception 'PROFILE_NOT_FOUND';
  end if;
  return v_row;
exception
  when unique_violation then
    raise exception 'USERNAME_TAKEN';
end;
$$;

-- ---------- 6. booking: account must be complete ----------
create or replace function public.book_appointment(
  p_dentist_id uuid, p_service_id uuid, p_starts_at timestamptz,
  p_notes text default null, p_referred_from_dentist_id uuid default null
)
returns public.appointments
language plpgsql security definer set search_path = public
as $$
declare
  v_dur int; v_end timestamptz; v_row public.appointments;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '28000';
  end if;
  if not exists (select 1 from profiles where id = auth.uid() and username is not null) then
    raise exception 'PROFILE_INCOMPLETE';
  end if;
  select duration_minutes into v_dur
  from services where id = p_service_id and is_active;
  if v_dur is null then raise exception 'SERVICE_NOT_FOUND'; end if;
  if p_starts_at <= now() then raise exception 'DATE_IN_PAST'; end if;
  v_end := p_starts_at + make_interval(mins => v_dur);
  if not public.is_dentist_available(p_dentist_id, p_starts_at, v_end) then
    raise exception 'DENTIST_UNAVAILABLE';
  end if;
  insert into appointments
    (patient_id, dentist_id, service_id, starts_at, ends_at, notes,
     referred_from_dentist_id, type)
  values
    (auth.uid(), p_dentist_id, p_service_id, p_starts_at, v_end, p_notes,
     p_referred_from_dentist_id, 'online')
  returning * into v_row;
  return v_row;
exception
  when exclusion_violation then
    raise exception 'DENTIST_UNAVAILABLE';
end;
$$;

-- ---------- execute permissions ----------
revoke execute on function public.username_available(text)  from public;
revoke execute on function public.check_email_status(text)  from public;
revoke execute on function public.set_my_username(text)     from public, anon;
grant  execute on function public.is_valid_username(text)   to anon, authenticated;
grant  execute on function public.username_available(text)  to anon, authenticated;
grant  execute on function public.check_email_status(text)  to anon, authenticated;
grant  execute on function public.set_my_username(text)     to authenticated;
revoke execute on function public.book_appointment(uuid, uuid, timestamptz, text, uuid) from public, anon;
grant  execute on function public.book_appointment(uuid, uuid, timestamptz, text, uuid) to authenticated;
