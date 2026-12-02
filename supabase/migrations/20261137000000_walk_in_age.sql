-- Add optional walk_in_age to appointments and support it in admin_create_walk_in.
ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS walk_in_age integer
  CHECK (walk_in_age IS NULL OR (walk_in_age >= 0 AND walk_in_age <= 120));

DROP FUNCTION IF EXISTS public.admin_create_walk_in(text, text, uuid, uuid, timestamptz, text, text, uuid);

CREATE OR REPLACE FUNCTION public.admin_create_walk_in(
  p_walk_in_name text,
  p_walk_in_contact text,
  p_dentist_id uuid,
  p_service_id uuid,
  p_starts_at timestamptz,
  p_priority text DEFAULT 'normal',
  p_notes text DEFAULT NULL,
  p_patient_id uuid DEFAULT NULL,
  p_walk_in_age int DEFAULT NULL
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

  IF p_walk_in_age IS NOT NULL AND (p_walk_in_age < 0 OR p_walk_in_age > 120) THEN
    RAISE EXCEPTION 'Age must be between 0 and 120' USING ERRCODE = '22023';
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
    status, confirmed_at, type, walk_in_name, walk_in_contact, walk_in_age, priority, notes
  )
  VALUES (
    p_patient_id, p_dentist_id, p_service_id, p_starts_at, v_ends_at,
    'confirmed', now(), 'walk-in', btrim(p_walk_in_name), p_walk_in_contact, p_walk_in_age, p_priority, p_notes
  )
  RETURNING id INTO v_appointment_id;

  RETURN v_appointment_id;
EXCEPTION
  WHEN exclusion_violation THEN
    RAISE EXCEPTION 'DENTIST_UNAVAILABLE';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_create_walk_in(text, text, uuid, uuid, timestamptz, text, text, uuid, int)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_create_walk_in(text, text, uuid, uuid, timestamptz, text, text, uuid, int)
  TO authenticated;
