-- =====================================================================
-- DentaCare: Cross-Plan Alignment Migration (Plans 01-06)
-- Reconciles committed migrations 20261122-20261126 against Plan 02,
-- Plan 03 Edge Functions, Plan 04 DB specification, Plan 05 Google Auth
-- & Emails, and Plan 06 Den & Dr. Quack.
-- Append-only & idempotent.
-- =====================================================================

BEGIN;

-- ---------- 1. Fix is_dentist_available() overload ambiguity (Phase 0) ----------
DROP FUNCTION IF EXISTS public.is_dentist_available(uuid, timestamptz, timestamptz);
DROP FUNCTION IF EXISTS public.is_dentist_available(uuid, timestamptz, timestamptz, uuid);

CREATE FUNCTION public.is_dentist_available(
  p_dentist_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_exclude_appointment_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    EXISTS (
      SELECT 1 FROM public.dentists d
      WHERE d.id = p_dentist_id AND d.is_active
    )
    AND EXISTS (
      SELECT 1 FROM public.dentist_schedules s
      WHERE s.dentist_id = p_dentist_id
        AND s.is_active
        AND s.day_of_week = EXTRACT(DOW FROM (p_starts_at AT TIME ZONE 'Asia/Manila'))::int
        AND (p_starts_at AT TIME ZONE 'Asia/Manila')::date = (p_ends_at AT TIME ZONE 'Asia/Manila')::date
        AND (p_starts_at AT TIME ZONE 'Asia/Manila')::time >= s.start_time
        AND (p_ends_at   AT TIME ZONE 'Asia/Manila')::time <= s.end_time
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.appointments a
      WHERE a.dentist_id = p_dentist_id
        AND a.id IS DISTINCT FROM p_exclude_appointment_id
        AND a.status IN ('pending', 'approved', 'confirmed')
        AND tstzrange(a.starts_at, a.ends_at) && tstzrange(p_starts_at, p_ends_at)
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.dentist_time_off t
      WHERE t.dentist_id = p_dentist_id
        AND tstzrange(t.starts_at, t.ends_at) && tstzrange(p_starts_at, p_ends_at)
    );
$$;

REVOKE ALL ON FUNCTION public.is_dentist_available(uuid, timestamptz, timestamptz, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_dentist_available(uuid, timestamptz, timestamptz, uuid)
  TO anon, authenticated;

-- ---------- 2. Security, Auth & Status Transition Hardening ----------
CREATE OR REPLACE FUNCTION public.is_valid_username(p_username text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public
AS $$
  SELECT COALESCE(
    p_username ~ '^[A-Za-z0-9_]{3,20}$'
    AND lower(p_username) NOT IN ('admin', 'administrator', 'dentacare', 'support', 'staff', 'root'),
    false
  );
$$;

-- Restrict confirm_appointment to clinic admins only (prevents patient self-confirm bypass)
CREATE OR REPLACE FUNCTION public.confirm_appointment(p_appointment_id uuid)
RETURNS public.appointments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.appointments;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  UPDATE public.appointments
     SET status = 'confirmed',
         confirmed_at = COALESCE(confirmed_at, now())
   WHERE id = p_appointment_id
     AND status = 'pending'
  RETURNING * INTO v_row;

  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'APPOINTMENT_NOT_FOUND_OR_NOT_PENDING';
  END IF;
  RETURN v_row;
END;
$$;

-- Google OAuth picture fallback + auth.users update sync
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_username text := nullif(trim(new.raw_user_meta_data->>'username'), '');
  v_age_text text := nullif(trim(new.raw_user_meta_data->>'age'), '');
  v_age int;
  v_avatar text := COALESCE(
    nullif(new.raw_user_meta_data->>'avatar_url', ''),
    nullif(new.raw_user_meta_data->>'picture', '')
  );
BEGIN
  IF v_age_text ~ '^[0-9]{1,3}$' THEN
    v_age := LEAST(v_age_text::int, 120);
  END IF;

  IF v_username IS NOT NULL AND (
       NOT public.is_valid_username(v_username)
       OR EXISTS (SELECT 1 FROM public.profiles WHERE lower(username) = lower(v_username))
     ) THEN
    v_username := NULL;
  END IF;

  INSERT INTO public.profiles (id, username, full_name, email, avatar_url, age)
  VALUES (
    new.id,
    v_username,
    COALESCE(
      nullif(new.raw_user_meta_data->>'full_name', ''),
      nullif(new.raw_user_meta_data->>'name', ''),
      v_username,
      nullif(split_part(COALESCE(new.email, ''), '@', 1), ''),
      ''
    ),
    new.email,
    v_avatar,
    v_age
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN new;
EXCEPTION
  WHEN unique_violation THEN
    INSERT INTO public.profiles (id, full_name, email, avatar_url, age)
    VALUES (
      new.id,
      COALESCE(
        nullif(new.raw_user_meta_data->>'full_name', ''),
        nullif(new.raw_user_meta_data->>'name', ''),
        nullif(split_part(COALESCE(new.email, ''), '@', 1), ''),
        ''
      ),
      new.email,
      v_avatar,
      v_age
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN new;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_auth_user_to_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_avatar text := COALESCE(
    nullif(new.raw_user_meta_data->>'avatar_url', ''),
    nullif(new.raw_user_meta_data->>'picture', '')
  );
BEGIN
  UPDATE public.profiles
     SET email = COALESCE(new.email, email),
         avatar_url = CASE WHEN COALESCE(avatar_url, '') = '' THEN COALESCE(v_avatar, avatar_url) ELSE avatar_url END
   WHERE id = new.id;
  RETURN new;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_updated ON auth.users;
CREATE TRIGGER on_auth_user_updated
  AFTER UPDATE OF email, raw_user_meta_data ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_auth_user_to_profile();

REVOKE ALL ON FUNCTION public.sync_auth_user_to_profile() FROM PUBLIC, anon, authenticated;

GRANT UPDATE (
  full_name,
  phone,
  age,
  avatar_url,
  email_notifications,
  reminder_notifications
) ON public.profiles TO authenticated;

-- Allow 'archived' status on inquiries
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.inquiries'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.inquiries DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;

  ALTER TABLE public.inquiries
    ADD CONSTRAINT inquiries_status_check CHECK (status IN ('new', 'replied', 'archived'));
END
$$;

-- Appointment state transition validator with Undo escape hatch
CREATE OR REPLACE FUNCTION public.assert_appointment_status_transition(
  p_old_status text,
  p_new_status text,
  p_reason text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF p_old_status IS NOT DISTINCT FROM p_new_status THEN
    RETURN;
  END IF;

  IF NULLIF(current_setting('app.appointment_undo', true), '') = 'true' THEN
    RETURN;
  END IF;

  IF NOT (
    (p_old_status = 'pending'
      AND p_new_status IN ('confirmed', 'approved', 'rejected', 'cancelled', 'no_show'))
    OR
    (p_old_status = 'approved'
      AND p_new_status IN ('confirmed', 'rejected', 'cancelled'))
    OR
    (p_old_status = 'confirmed'
      AND p_new_status IN ('completed', 'cancelled', 'no_show'))
  ) THEN
    RAISE EXCEPTION 'Illegal appointment status transition: % -> %',
      p_old_status, p_new_status
      USING
        ERRCODE = '23514',
        DETAIL = CASE
          WHEN NULLIF(p_reason, '') IS NULL THEN NULL
          ELSE 'Reason/context: ' || p_reason
        END;
  END IF;
END;
$$;

DROP FUNCTION IF EXISTS public.admin_set_appointment_status(uuid, text);
DROP FUNCTION IF EXISTS public.admin_set_appointment_status(uuid, text, text, boolean);

CREATE FUNCTION public.admin_set_appointment_status(
  p_appointment_id uuid,
  p_status text,
  p_reason text DEFAULT NULL,
  p_undo boolean DEFAULT false
)
RETURNS public.appointments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.appointments;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF p_status NOT IN ('pending', 'confirmed', 'cancelled', 'completed', 'no_show') THEN
    RAISE EXCEPTION 'INVALID_STATUS';
  END IF;

  PERFORM set_config('app.appointment_transition_reason', COALESCE(p_reason, ''), true);
  PERFORM set_config('app.appointment_undo', CASE WHEN p_undo THEN 'true' ELSE 'false' END, true);

  UPDATE public.appointments
     SET status = p_status::public.appointment_status,
         status_reason = COALESCE(NULLIF(btrim(p_reason), ''), status_reason),
         confirmed_at = CASE
           WHEN p_status = 'confirmed' THEN COALESCE(confirmed_at, now())
           WHEN p_undo AND p_status = 'pending' THEN NULL
           ELSE confirmed_at
         END
   WHERE id = p_appointment_id
  RETURNING * INTO v_row;

  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'APPOINTMENT_NOT_FOUND';
  END IF;

  IF p_undo THEN
    UPDATE public.email_outbox
       SET status = 'skipped',
           last_error = 'Cancelled via 5-second admin Undo'
     WHERE appointment_id = p_appointment_id
       AND status = 'queued'
       AND scheduled_for > now() - interval '1 second';
  END IF;

  RETURN v_row;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_set_appointment_status(uuid, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_appointment_status(uuid, text, text, boolean) TO authenticated;

-- ---------- 3. Reconcile inventory_logs Columns & RLS ----------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'inventory_logs' AND column_name = 'quantity_changed'
  ) THEN
    ALTER TABLE public.inventory_logs
      ADD COLUMN quantity_changed integer GENERATED ALWAYS AS (change_amount) STORED;
  END IF;
END
$$;

GRANT SELECT, INSERT ON public.inventory_logs TO authenticated;

DROP POLICY IF EXISTS "inventory_logs: admin all" ON public.inventory_logs;
CREATE POLICY "inventory_logs: admin all"
  ON public.inventory_logs
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ---------- 4. Reconcile Operational RPCs ----------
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

  UPDATE public.profiles AS p
     SET username = v_clean_username,
         full_name = v_clean_name,
         phone = COALESCE(NULLIF(btrim(p_phone), ''), p.phone),
         age = COALESCE(p_age, p.age)
   WHERE p.id = v_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  RETURN v_user_id;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'USERNAME_TAKEN';
END;
$$;

DROP FUNCTION IF EXISTS public.patient_reschedule_appointment(uuid, uuid, timestamptz, text);
DROP FUNCTION IF EXISTS public.patient_reschedule_appointment(uuid, uuid, timestamptz, text, uuid);

CREATE FUNCTION public.patient_reschedule_appointment(
  p_appointment_id uuid,
  p_dentist_id uuid,
  p_starts_at timestamptz,
  p_notes text DEFAULT NULL,
  p_service_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_appt public.appointments%ROWTYPE;
  v_target_service_id uuid;
  v_duration int;
  v_ends_at timestamptz;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '28000';
  END IF;

  SELECT a.*
    INTO v_appt
    FROM public.appointments AS a
   WHERE a.id = p_appointment_id
     AND a.patient_id = v_user_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPOINTMENT_NOT_FOUND' USING ERRCODE = '42501';
  END IF;

  IF v_appt.status NOT IN ('pending', 'approved', 'confirmed') THEN
    RAISE EXCEPTION 'APPOINTMENT_NOT_RESCHEDULABLE';
  END IF;

  IF p_starts_at IS NULL OR p_starts_at <= now() THEN
    RAISE EXCEPTION 'DATE_IN_PAST';
  END IF;

  v_target_service_id := COALESCE(p_service_id, v_appt.service_id);

  SELECT s.duration_minutes
    INTO v_duration
    FROM public.services AS s
   WHERE s.id = v_target_service_id AND s.is_active;

  IF NOT FOUND OR v_duration IS NULL OR v_duration <= 0 THEN
    RAISE EXCEPTION 'SERVICE_NOT_FOUND';
  END IF;

  v_ends_at := p_starts_at + make_interval(mins => v_duration);

  IF NOT public.is_dentist_available(p_dentist_id, p_starts_at, v_ends_at, p_appointment_id) THEN
    RAISE EXCEPTION 'DENTIST_UNAVAILABLE';
  END IF;

  PERFORM set_config('app.appointment_undo', 'true', true);

  UPDATE public.appointments AS a
     SET dentist_id = p_dentist_id,
         service_id = v_target_service_id,
         starts_at = p_starts_at,
         ends_at = v_ends_at,
         notes = COALESCE(p_notes, a.notes),
         status = 'pending',
         confirmed_at = NULL
   WHERE a.id = p_appointment_id;

  RETURN p_appointment_id;
EXCEPTION
  WHEN exclusion_violation THEN
    RAISE EXCEPTION 'DENTIST_UNAVAILABLE';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.patient_reschedule_appointment(uuid, uuid, timestamptz, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.patient_reschedule_appointment(uuid, uuid, timestamptz, text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_reschedule_appointment(
  p_appointment_id uuid,
  p_dentist_id uuid,
  p_starts_at timestamptz,
  p_notes text DEFAULT NULL,
  p_reason text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_appt public.appointments%ROWTYPE;
  v_duration int;
  v_ends_at timestamptz;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT a.*
    INTO v_appt
    FROM public.appointments AS a
   WHERE a.id = p_appointment_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPOINTMENT_NOT_FOUND';
  END IF;

  IF v_appt.status NOT IN ('pending', 'approved', 'confirmed') THEN
    RAISE EXCEPTION 'APPOINTMENT_NOT_RESCHEDULABLE';
  END IF;

  IF p_starts_at IS NULL OR p_starts_at <= now() THEN
    RAISE EXCEPTION 'DATE_IN_PAST';
  END IF;

  SELECT s.duration_minutes
    INTO v_duration
    FROM public.services AS s
   WHERE s.id = v_appt.service_id;

  IF NOT FOUND OR v_duration IS NULL OR v_duration <= 0 THEN
    RAISE EXCEPTION 'SERVICE_NOT_FOUND';
  END IF;

  v_ends_at := p_starts_at + make_interval(mins => v_duration);

  IF NOT public.is_dentist_available(p_dentist_id, p_starts_at, v_ends_at, p_appointment_id) THEN
    RAISE EXCEPTION 'DENTIST_UNAVAILABLE';
  END IF;

  UPDATE public.appointments AS a
     SET dentist_id = p_dentist_id,
         starts_at = p_starts_at,
         ends_at = v_ends_at,
         notes = COALESCE(p_notes, a.notes),
         status_reason = COALESCE(NULLIF(btrim(p_reason), ''), a.status_reason),
         status = 'confirmed',
         confirmed_at = COALESCE(a.confirmed_at, now())
   WHERE a.id = p_appointment_id;

  RETURN p_appointment_id;
EXCEPTION
  WHEN exclusion_violation THEN
    RAISE EXCEPTION 'DENTIST_UNAVAILABLE';
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_create_walk_in(
  p_walk_in_name text,
  p_walk_in_contact text,
  p_dentist_id uuid,
  p_service_id uuid,
  p_starts_at timestamptz,
  p_priority text DEFAULT 'normal',
  p_notes text DEFAULT NULL,
  p_patient_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_duration int;
  v_ends_at timestamptz;
  v_appointment_id uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF p_walk_in_name IS NULL OR btrim(p_walk_in_name) = '' THEN
    RAISE EXCEPTION 'Walk-in name is required' USING ERRCODE = '22023';
  END IF;

  IF p_priority IS NULL OR p_priority NOT IN ('normal', 'urgent') THEN
    RAISE EXCEPTION 'Priority must be normal or urgent' USING ERRCODE = '22023';
  END IF;

  IF p_starts_at IS NULL OR p_starts_at < now() - interval '15 minutes' THEN
    RAISE EXCEPTION 'DATE_IN_PAST' USING ERRCODE = '22023';
  END IF;

  SELECT s.duration_minutes
    INTO v_duration
    FROM public.services AS s
   WHERE s.id = p_service_id AND s.is_active;

  IF NOT FOUND OR v_duration IS NULL OR v_duration <= 0 THEN
    RAISE EXCEPTION 'SERVICE_NOT_FOUND';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.dentists d WHERE d.id = p_dentist_id AND d.is_active) THEN
    RAISE EXCEPTION 'Dentist not found or inactive';
  END IF;

  v_ends_at := p_starts_at + make_interval(mins => v_duration);

  IF EXISTS (
    SELECT 1 FROM public.appointments AS a
    WHERE a.dentist_id = p_dentist_id
      AND a.status IN ('pending', 'approved', 'confirmed')
      AND tstzrange(a.starts_at, a.ends_at) && tstzrange(p_starts_at, v_ends_at)
  ) THEN
    RAISE EXCEPTION 'DENTIST_UNAVAILABLE';
  END IF;

  INSERT INTO public.appointments (
    patient_id, dentist_id, service_id, starts_at, ends_at,
    status, confirmed_at, type, walk_in_name, walk_in_contact, priority, notes
  )
  VALUES (
    p_patient_id, p_dentist_id, p_service_id, p_starts_at, v_ends_at,
    'confirmed', now(), 'walk-in', btrim(p_walk_in_name), p_walk_in_contact, p_priority, p_notes
  )
  RETURNING id INTO v_appointment_id;

  RETURN v_appointment_id;
EXCEPTION
  WHEN exclusion_violation THEN
    RAISE EXCEPTION 'DENTIST_UNAVAILABLE';
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_adjust_inventory(
  p_item_id uuid,
  p_delta int,
  p_action public.inventory_action,
  p_notes text DEFAULT NULL
)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_old_quantity int;
  v_new_quantity int;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF p_delta IS NULL OR p_delta = 0 THEN
    RAISE EXCEPTION 'Quantity change must be nonzero' USING ERRCODE = '22023';
  END IF;

  IF (p_action IN ('stock_in', 'restock') AND p_delta < 0)
     OR (p_action IN ('stock_out', 'waste', 'expired') AND p_delta > 0) THEN
    RAISE EXCEPTION 'Change sign does not match the inventory action' USING ERRCODE = '22023';
  END IF;

  SELECT i.quantity
    INTO v_old_quantity
    FROM public.inventory AS i
   WHERE i.id = p_item_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inventory item not found';
  END IF;

  v_new_quantity := v_old_quantity + p_delta;
  IF v_new_quantity < 0 THEN
    RAISE EXCEPTION 'Inventory quantity cannot become negative' USING ERRCODE = '22023';
  END IF;

  UPDATE public.inventory AS i
     SET quantity = v_new_quantity,
         last_updated = now()
   WHERE i.id = p_item_id;

  INSERT INTO public.inventory_logs (
    item_id, action, change_amount, old_quantity, new_quantity, notes, user_id
  )
  VALUES (
    p_item_id, p_action, p_delta, v_old_quantity, v_new_quantity, p_notes, v_user_id
  );

  RETURN v_new_quantity;
END;
$$;

-- ---------- 5. Reconcile email_outbox, Triggers & Realtime ----------
ALTER TABLE public.email_outbox
  ADD COLUMN IF NOT EXISTS recipient_name text,
  ADD COLUMN IF NOT EXISTS provider_message_id text,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'email_outbox'
      AND column_name = 'appointment_id' AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public.email_outbox ALTER COLUMN appointment_id DROP NOT NULL;
  END IF;
END
$$;

ALTER TABLE public.email_outbox DROP CONSTRAINT IF EXISTS email_outbox_event_version_check;
ALTER TABLE public.email_outbox
  ALTER COLUMN event_version TYPE text USING event_version::text;

ALTER TABLE public.email_outbox DROP CONSTRAINT IF EXISTS email_outbox_status_check;
ALTER TABLE public.email_outbox
  ADD CONSTRAINT email_outbox_status_check
  CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'skipped'));

CREATE INDEX IF NOT EXISTS email_outbox_queue_idx
  ON public.email_outbox (scheduled_for)
  WHERE status IN ('queued', 'failed') AND attempts < 3;

GRANT SELECT, UPDATE ON public.email_outbox TO authenticated;
GRANT ALL ON public.email_outbox, public.appointment_events TO service_role;

DROP POLICY IF EXISTS "email_outbox: patient read own" ON public.email_outbox;
CREATE POLICY "email_outbox: patient read own"
  ON public.email_outbox
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.appointments a
      WHERE a.id = email_outbox.appointment_id AND a.patient_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "email_outbox: admin select" ON public.email_outbox;
CREATE POLICY "email_outbox: admin select"
  ON public.email_outbox
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "email_outbox: admin update" ON public.email_outbox;
CREATE POLICY "email_outbox: admin update"
  ON public.email_outbox
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE OR REPLACE FUNCTION public.trg_appointment_notifications()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event_type text;
  v_template_key text;
  v_metadata jsonb;
  v_recipient_email text;
  v_recipient_name text;
  v_email_notifications boolean := true;
  v_service_name text;
  v_duration int;
  v_dentist_name text;
  v_status_changed boolean := false;
  v_schedule_changed boolean := false;
  v_event_version text;
  v_should_skip boolean := false;
  v_skip_reason text := NULL;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_event_type := CASE WHEN NEW.status::text = 'confirmed' THEN 'confirmed' ELSE 'booked' END;
    v_template_key := CASE WHEN NEW.status::text = 'confirmed' THEN 'appt_confirmed' ELSE 'appt_pending' END;
    v_metadata := jsonb_build_object(
      'status', NEW.status::text,
      'starts_at', NEW.starts_at,
      'dentist_id', NEW.dentist_id,
      'status_reason', NEW.status_reason
    );
  ELSE
    v_status_changed := OLD.status IS DISTINCT FROM NEW.status;
    v_schedule_changed :=
      OLD.starts_at IS DISTINCT FROM NEW.starts_at
      OR OLD.dentist_id IS DISTINCT FROM NEW.dentist_id;

    IF NOT v_status_changed AND NOT v_schedule_changed THEN
      RETURN NEW;
    END IF;

    IF v_schedule_changed AND NEW.status::text <> 'cancelled' THEN
      v_event_type := 'rescheduled';
      v_template_key := 'appt_rescheduled';
    ELSE
      v_event_type := NEW.status::text;
      v_template_key := 'appt_' || CASE WHEN NEW.status::text = 'approved' THEN 'confirmed' ELSE NEW.status::text END;
    END IF;

    v_metadata := jsonb_build_object(
      'old_status', OLD.status::text,
      'new_status', NEW.status::text,
      'old_starts_at', OLD.starts_at,
      'new_starts_at', NEW.starts_at,
      'old_dentist_id', OLD.dentist_id,
      'new_dentist_id', NEW.dentist_id,
      'status_reason', NEW.status_reason
    );
  END IF;

  INSERT INTO public.appointment_events (appointment_id, actor_id, event_type, metadata)
  VALUES (NEW.id, auth.uid(), v_event_type, v_metadata);

  SELECT s.name, s.duration_minutes INTO v_service_name, v_duration
    FROM public.services s WHERE s.id = NEW.service_id;
  SELECT d.full_name INTO v_dentist_name
    FROM public.dentists d WHERE d.id = NEW.dentist_id;

  IF NEW.patient_id IS NOT NULL THEN
    SELECT p.email, COALESCE(nullif(p.full_name, ''), p.username, 'Valued Patient'), COALESCE(p.email_notifications, true)
      INTO v_recipient_email, v_recipient_name, v_email_notifications
      FROM public.profiles AS p WHERE p.id = NEW.patient_id;
  ELSE
    v_recipient_name := COALESCE(nullif(NEW.walk_in_name, ''), 'Walk-in Patient');
    IF NEW.walk_in_contact ~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
      v_recipient_email := btrim(NEW.walk_in_contact);
    END IF;
  END IF;

  IF NOT COALESCE(v_email_notifications, true) THEN
    v_should_skip := true;
    v_skip_reason := 'email_notifications_disabled';
  ELSIF v_recipient_email IS NULL OR v_recipient_email !~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
    v_should_skip := true;
    v_skip_reason := 'walk_in_no_email';
    v_recipient_email := COALESCE(v_recipient_email, '');
  END IF;

  v_event_version := NEW.status::text || ':' || to_char(NEW.starts_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS') || ':' || extract(epoch FROM clock_timestamp())::bigint::text;

  INSERT INTO public.email_outbox (
    appointment_id,
    recipient_email,
    recipient_name,
    template_key,
    event_version,
    status,
    last_error,
    scheduled_for,
    payload
  )
  VALUES (
    NEW.id,
    COALESCE(btrim(v_recipient_email), ''),
    v_recipient_name,
    v_template_key,
    v_event_version,
    CASE WHEN v_should_skip THEN 'skipped' ELSE 'queued' END,
    v_skip_reason,
    CASE WHEN TG_OP = 'UPDATE' AND public.is_admin() THEN now() + interval '5 seconds' ELSE now() END,
    jsonb_build_object(
      'appointment_id', NEW.id,
      'patient_name', v_recipient_name,
      'service_name', COALESCE(v_service_name, 'Dental Visit'),
      'duration_minutes', COALESCE(v_duration, 30),
      'dentist_name', COALESCE(v_dentist_name, 'DentaCare Dentist'),
      'starts_at', NEW.starts_at,
      'old_starts_at', CASE WHEN TG_OP = 'UPDATE' THEN OLD.starts_at ELSE NULL END,
      'ends_at', NEW.ends_at,
      'status', NEW.status::text,
      'status_reason', NEW.status_reason,
      'notes', NEW.notes,
      'type', COALESCE(NEW.type, 'online'),
      'email_notifications', v_email_notifications
    )
  )
  ON CONFLICT (appointment_id, template_key, event_version) DO NOTHING;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.appointments;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.email_outbox;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END
$$;

-- ---------- 6. Reconcile Den & Dr. Quack Tables/RLS ----------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'den_conversations'
      AND column_name = 'user_id' AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public.den_conversations ALTER COLUMN user_id DROP NOT NULL;
  END IF;
END
$$;

GRANT UPDATE ON public.agent_runs, public.agent_steps TO authenticated;

DROP POLICY IF EXISTS agent_runs_admin_update ON public.agent_runs;
CREATE POLICY agent_runs_admin_update
  ON public.agent_runs FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS agent_steps_admin_update ON public.agent_steps;
CREATE POLICY agent_steps_admin_update
  ON public.agent_steps FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

COMMIT;
