-- Google OAuth: complete_patient_profile no longer fails when the profile row is missing.
--
-- A Google user normally gets a profiles row from the handle_new_user trigger.
-- If that row is missing (trigger added after the account existed, a failed
-- insert), the old UPDATE ... IF NOT FOUND raised PROFILE_NOT_FOUND, even
-- though the browser had already shown the complete-profile form. This
-- version inserts the row when it is missing and updates it otherwise, in
-- one statement. Email and avatar come from auth.users, never from the
-- caller; role is left to its column default ('patient') on insert and is
-- never changed here.
--
-- Idempotent: CREATE OR REPLACE with the same signature, then re-applied grants.

CREATE OR REPLACE FUNCTION public.complete_patient_profile(
  p_username text,
  p_full_name text,
  p_phone text DEFAULT NULL,
  p_age int DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_clean_username text := btrim(COALESCE(p_username, ''));
  v_clean_name text := btrim(COALESCE(p_full_name, ''));
  v_clean_phone text := NULLIF(btrim(COALESCE(p_phone, '')), '');
  v_email text;
  v_avatar text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '28000';
  END IF;

  IF NOT public.is_valid_username(v_clean_username) THEN
    RAISE EXCEPTION 'USERNAME_INVALID';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.profiles
    WHERE lower(username) = lower(v_clean_username) AND id <> v_user_id
  ) THEN
    RAISE EXCEPTION 'USERNAME_TAKEN';
  END IF;

  IF v_clean_name = '' THEN
    v_clean_name := v_clean_username;
  END IF;

  IF p_age IS NOT NULL AND (p_age < 0 OR p_age > 120) THEN
    RAISE EXCEPTION 'INVALID_AGE' USING ERRCODE = '22023';
  END IF;

  SELECT u.email,
         COALESCE(
           NULLIF(u.raw_user_meta_data->>'avatar_url', ''),
           NULLIF(u.raw_user_meta_data->>'picture', '')
         )
    INTO v_email, v_avatar
    FROM auth.users AS u
   WHERE u.id = v_user_id;

  IF NOT FOUND THEN
    -- A valid JWT for a deleted account: nothing to attach a profile to.
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  INSERT INTO public.profiles AS p (id, username, full_name, email, phone, age, avatar_url)
  VALUES (v_user_id, v_clean_username, v_clean_name, v_email, v_clean_phone, p_age, v_avatar)
  ON CONFLICT (id) DO UPDATE
     SET username   = EXCLUDED.username,
         full_name  = EXCLUDED.full_name,
         phone      = COALESCE(EXCLUDED.phone, p.phone),
         age        = COALESCE(EXCLUDED.age, p.age),
         -- Fill gaps only: an existing email or chosen photo is kept.
         email      = COALESCE(p.email, EXCLUDED.email),
         avatar_url = COALESCE(p.avatar_url, EXCLUDED.avatar_url);

  RETURN v_user_id;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'USERNAME_TAKEN';
END;
$$;

REVOKE ALL ON FUNCTION public.complete_patient_profile(text, text, text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_patient_profile(text, text, text, int) TO authenticated;
