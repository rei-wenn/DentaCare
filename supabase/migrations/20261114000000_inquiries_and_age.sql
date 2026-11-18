-- =====================================================================
-- DentaCare: support the original design's inquiry form and patient age.
--   * public.inquiries: messages sent from pages/contact.html, read and
--     answered from the admin dashboard.
--   * profiles.age: optional age collected on the sign-up form.
-- Idempotent: safe to re-run.
-- Run: supabase db push (or paste in Dashboard > SQL Editor)
-- =====================================================================

-- ---------- 1. profiles.age ----------
alter table public.profiles
  add column if not exists age int;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_age_range') then
    alter table public.profiles
      add constraint profiles_age_range check (age is null or age between 0 and 120);
  end if;
end
$$;

-- ---------- 2. handle_new_user(): also save the optional age ----------
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_username text := nullif(trim(new.raw_user_meta_data->>'username'), '');
  v_age_text text := nullif(trim(new.raw_user_meta_data->>'age'), '');
  v_age int;
begin
  -- The form only sends digits; clamp instead of failing the whole sign-up.
  if v_age_text ~ '^[0-9]{1,3}$' then
    v_age := least(v_age_text::int, 120);
  end if;

  if v_username is not null and (
       not public.is_valid_username(v_username)
       or exists (select 1 from profiles where lower(username) = lower(v_username))
     ) then
    v_username := null;
  end if;

  insert into public.profiles (id, username, full_name, email, avatar_url, age)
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
    new.raw_user_meta_data->>'avatar_url',
    v_age
  )
  on conflict (id) do nothing;
  return new;
exception
  when unique_violation then
    -- two people grabbed the same username at the same moment
    insert into public.profiles (id, full_name, email, avatar_url, age)
    values (
      new.id,
      coalesce(new.raw_user_meta_data->>'full_name', ''),
      new.email,
      new.raw_user_meta_data->>'avatar_url',
      v_age
    )
    on conflict (id) do nothing;
    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- 3. inquiries ----------
create table if not exists public.inquiries (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  email      text not null,
  message    text not null,
  status     text not null default 'new' check (status in ('new', 'replied')),
  created_at timestamptz not null default now()
);

create index if not exists inquiries_created_idx
  on public.inquiries (created_at desc);

create index if not exists inquiries_status_idx
  on public.inquiries (status);

alter table public.inquiries enable row level security;

-- Anyone (signed in or not) may send a message.
drop policy if exists "inquiries: anyone can send" on public.inquiries;
create policy "inquiries: anyone can send" on public.inquiries
  for insert to anon, authenticated
  with check (true);

-- Only staff may read or answer them.
drop policy if exists "inquiries: admin read" on public.inquiries;
create policy "inquiries: admin read" on public.inquiries
  for select to authenticated using (public.is_admin());

drop policy if exists "inquiries: admin update" on public.inquiries;
create policy "inquiries: admin update" on public.inquiries
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "inquiries: admin delete" on public.inquiries;
create policy "inquiries: admin delete" on public.inquiries
  for delete to authenticated using (public.is_admin());

-- Table privileges (RLS still decides which rows each role may touch).
grant insert on public.inquiries to anon, authenticated;
grant select, update, delete on public.inquiries to authenticated;
