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
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF p_username IS NULL OR btrim(p_username) = ''
     OR p_full_name IS NULL OR btrim(p_full_name) = '' THEN
    RAISE EXCEPTION 'Username and full name are required' USING ERRCODE = '22023';
  END IF;

  UPDATE public.profiles AS p
  SET username = p_username,
      full_name = btrim(p_full_name),
      phone = COALESCE(p_phone, p.phone),
      age = COALESCE(p_age, p.age)
  WHERE p.id = v_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profile not found';
  END IF;

  RETURN v_user_id;
END;
$$;


CREATE OR REPLACE FUNCTION public.patient_reschedule_appointment(
  p_appointment_id uuid,
  p_dentist_id uuid,
  p_starts_at timestamptz,
  p_notes text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_appt public.appointments%ROWTYPE;
  v_duration int;
  v_ends_at timestamptz;
  v_slot_available boolean;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT a.*
  INTO v_appt
  FROM public.appointments AS a
  WHERE a.id = p_appointment_id
    AND a.patient_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Appointment not found or not owned by caller'
      USING ERRCODE = '42501';
  END IF;

  IF v_appt.status NOT IN ('pending', 'approved', 'confirmed') THEN
    RAISE EXCEPTION 'Appointment cannot be rescheduled in its current status';
  END IF;

  IF p_starts_at IS NULL OR p_starts_at <= now() THEN
    RAISE EXCEPTION 'The new appointment time must be in the future'
      USING ERRCODE = '22023';
  END IF;

  SELECT s.duration_minutes
  INTO v_duration
  FROM public.services AS s
  WHERE s.id = v_appt.service_id;

  IF NOT FOUND OR v_duration IS NULL OR v_duration <= 0 THEN
    RAISE EXCEPTION 'Appointment service or duration is unavailable';
  END IF;

  v_ends_at := p_starts_at + make_interval(mins => v_duration);

  PERFORM d.id
  FROM public.dentists AS d
  WHERE d.id = p_dentist_id
    AND d.is_active
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dentist not found or inactive';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.dentist_schedules AS ds
    WHERE ds.dentist_id = p_dentist_id
      AND ds.is_active
      AND ds.day_of_week =
          EXTRACT(DOW FROM (p_starts_at AT TIME ZONE current_setting('TimeZone')))::int
      AND (p_starts_at AT TIME ZONE current_setting('TimeZone'))::time >= ds.start_time
      AND (v_ends_at AT TIME ZONE current_setting('TimeZone'))::date =
          (p_starts_at AT TIME ZONE current_setting('TimeZone'))::date
      AND (v_ends_at AT TIME ZONE current_setting('TimeZone'))::time <= ds.end_time
  )
  INTO v_slot_available;

  IF NOT v_slot_available THEN
    RAISE EXCEPTION 'Requested time is outside the dentist schedule';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.dentist_time_off AS t
    WHERE t.dentist_id = p_dentist_id
      AND t.starts_at < v_ends_at
      AND t.ends_at > p_starts_at
  ) THEN
    RAISE EXCEPTION 'Dentist is unavailable during the requested time';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.appointments AS a
    JOIN public.services AS s ON s.id = a.service_id
    WHERE a.dentist_id = p_dentist_id
      AND a.id <> p_appointment_id
      AND a.status IN ('pending', 'approved', 'confirmed')
      AND COALESCE(a.starts_at, a.appointment_date) < v_ends_at
      AND COALESCE(
            a.ends_at,
            COALESCE(a.starts_at, a.appointment_date)
              + make_interval(mins => s.duration_minutes)
          ) > p_starts_at
  ) THEN
    RAISE EXCEPTION 'Dentist already has an appointment during the requested time';
  END IF;

  UPDATE public.appointments AS a
  SET dentist_id = p_dentist_id,
      appointment_date = p_starts_at,
      starts_at = p_starts_at,
      ends_at = v_ends_at,
      notes = COALESCE(p_notes, a.notes),
      status = 'pending',
      confirmed_at = NULL
  WHERE a.id = p_appointment_id;

  RETURN p_appointment_id;
END;
$$;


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
  v_user_id uuid := auth.uid();
  v_appt public.appointments%ROWTYPE;
  v_duration int;
  v_ends_at timestamptz;
  v_slot_available boolean;
  v_notes text;
BEGIN
  IF v_user_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = v_user_id
      AND p.role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  SELECT a.*
  INTO v_appt
  FROM public.appointments AS a
  WHERE a.id = p_appointment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Appointment not found';
  END IF;

  IF v_appt.status NOT IN ('pending', 'approved', 'confirmed') THEN
    RAISE EXCEPTION 'Appointment cannot be rescheduled in its current status';
  END IF;

  IF p_starts_at IS NULL OR p_starts_at <= now() THEN
    RAISE EXCEPTION 'The new appointment time must be in the future'
      USING ERRCODE = '22023';
  END IF;

  SELECT s.duration_minutes
  INTO v_duration
  FROM public.services AS s
  WHERE s.id = v_appt.service_id;

  IF NOT FOUND OR v_duration IS NULL OR v_duration <= 0 THEN
    RAISE EXCEPTION 'Appointment service or duration is unavailable';
  END IF;

  v_ends_at := p_starts_at + make_interval(mins => v_duration);

  PERFORM d.id
  FROM public.dentists AS d
  WHERE d.id = p_dentist_id
    AND d.is_active
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dentist not found or inactive';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.dentist_schedules AS ds
    WHERE ds.dentist_id = p_dentist_id
      AND ds.is_active
      AND ds.day_of_week =
          EXTRACT(DOW FROM (p_starts_at AT TIME ZONE current_setting('TimeZone')))::int
      AND (p_starts_at AT TIME ZONE current_setting('TimeZone'))::time >= ds.start_time
      AND (v_ends_at AT TIME ZONE current_setting('TimeZone'))::date =
          (p_starts_at AT TIME ZONE current_setting('TimeZone'))::date
      AND (v_ends_at AT TIME ZONE current_setting('TimeZone'))::time <= ds.end_time
  )
  INTO v_slot_available;

  IF NOT v_slot_available THEN
    RAISE EXCEPTION 'Requested time is outside the dentist schedule';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.dentist_time_off AS t
    WHERE t.dentist_id = p_dentist_id
      AND t.starts_at < v_ends_at
      AND t.ends_at > p_starts_at
  ) THEN
    RAISE EXCEPTION 'Dentist is unavailable during the requested time';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.appointments AS a
    JOIN public.services AS s ON s.id = a.service_id
    WHERE a.dentist_id = p_dentist_id
      AND a.id <> p_appointment_id
      AND a.status IN ('pending', 'approved', 'confirmed')
      AND COALESCE(a.starts_at, a.appointment_date) < v_ends_at
      AND COALESCE(
            a.ends_at,
            COALESCE(a.starts_at, a.appointment_date)
              + make_interval(mins => s.duration_minutes)
          ) > p_starts_at
  ) THEN
    RAISE EXCEPTION 'Dentist already has an appointment during the requested time';
  END IF;

  v_notes := COALESCE(p_notes, v_appt.notes);

  IF p_reason IS NOT NULL AND btrim(p_reason) <> '' THEN
    v_notes := concat_ws(
      E'\n',
      NULLIF(btrim(v_notes), ''),
      'Admin reschedule reason: ' || btrim(p_reason)
    );
  END IF;

  UPDATE public.appointments AS a
  SET dentist_id = p_dentist_id,
      appointment_date = p_starts_at,
      starts_at = p_starts_at,
      ends_at = v_ends_at,
      notes = v_notes,
      status = 'pending',
      confirmed_at = NULL
  WHERE a.id = p_appointment_id;

  RETURN p_appointment_id;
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
  v_user_id uuid := auth.uid();
  v_duration int;
  v_ends_at timestamptz;
  v_slot_available boolean;
  v_appointment_id uuid;
BEGIN
  IF v_user_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = v_user_id
      AND p.role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  IF p_walk_in_name IS NULL OR btrim(p_walk_in_name) = '' THEN
    RAISE EXCEPTION 'Walk-in name is required' USING ERRCODE = '22023';
  END IF;

  IF p_priority IS NULL OR p_priority NOT IN ('normal', 'urgent') THEN
    RAISE EXCEPTION 'Priority must be normal or urgent' USING ERRCODE = '22023';
  END IF;

  IF p_starts_at IS NULL OR p_starts_at <= now() THEN
    RAISE EXCEPTION 'The appointment time must be in the future'
      USING ERRCODE = '22023';
  END IF;

  SELECT s.duration_minutes
  INTO v_duration
  FROM public.services AS s
  WHERE s.id = p_service_id
    AND s.is_active;

  IF NOT FOUND OR v_duration IS NULL OR v_duration <= 0 THEN
    RAISE EXCEPTION 'Service not found or inactive';
  END IF;

  v_ends_at := p_starts_at + make_interval(mins => v_duration);

  PERFORM d.id
  FROM public.dentists AS d
  WHERE d.id = p_dentist_id
    AND d.is_active
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dentist not found or inactive';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.dentist_schedules AS ds
    WHERE ds.dentist_id = p_dentist_id
      AND ds.is_active
      AND ds.day_of_week =
          EXTRACT(DOW FROM (p_starts_at AT TIME ZONE current_setting('TimeZone')))::int
      AND (p_starts_at AT TIME ZONE current_setting('TimeZone'))::time >= ds.start_time
      AND (v_ends_at AT TIME ZONE current_setting('TimeZone'))::date =
          (p_starts_at AT TIME ZONE current_setting('TimeZone'))::date
      AND (v_ends_at AT TIME ZONE current_setting('TimeZone'))::time <= ds.end_time
  )
  INTO v_slot_available;

  IF NOT v_slot_available THEN
    RAISE EXCEPTION 'Requested time is outside the dentist schedule';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.dentist_time_off AS t
    WHERE t.dentist_id = p_dentist_id
      AND t.starts_at < v_ends_at
      AND t.ends_at > p_starts_at
  ) THEN
    RAISE EXCEPTION 'Dentist is unavailable during the requested time';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.appointments AS a
    JOIN public.services AS s ON s.id = a.service_id
    WHERE a.dentist_id = p_dentist_id
      AND a.status IN ('pending', 'approved', 'confirmed')
      AND COALESCE(a.starts_at, a.appointment_date) < v_ends_at
      AND COALESCE(
            a.ends_at,
            COALESCE(a.starts_at, a.appointment_date)
              + make_interval(mins => s.duration_minutes)
          ) > p_starts_at
  ) THEN
    RAISE EXCEPTION 'Dentist already has an appointment during the requested time';
  END IF;

  INSERT INTO public.appointments (
    patient_id,
    dentist_id,
    service_id,
    appointment_date,
    starts_at,
    ends_at,
    status,
    type,
    walk_in_name,
    walk_in_contact,
    priority,
    notes
  )
  VALUES (
    p_patient_id,
    p_dentist_id,
    p_service_id,
    p_starts_at,
    p_starts_at,
    v_ends_at,
    'pending',
    'walk-in',
    btrim(p_walk_in_name),
    p_walk_in_contact,
    p_priority,
    p_notes
  )
  RETURNING id INTO v_appointment_id;

  RETURN v_appointment_id;
END;
$$;


CREATE OR REPLACE FUNCTION public.admin_create_bill(
  p_patient_id uuid,
  p_appointment_id uuid,
  p_description text,
  p_total_amount numeric
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_billing_id uuid;
BEGIN
  IF v_user_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = v_user_id
      AND p.role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  IF p_total_amount IS NULL OR p_total_amount <= 0 THEN
    RAISE EXCEPTION 'total_amount must be greater than zero'
      USING ERRCODE = '22023';
  END IF;

  IF p_description IS NULL OR btrim(p_description) = '' THEN
    RAISE EXCEPTION 'Bill description is required' USING ERRCODE = '22023';
  END IF;

  IF p_appointment_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.appointments AS a
    WHERE a.id = p_appointment_id
      AND a.patient_id = p_patient_id
  ) THEN
    RAISE EXCEPTION 'Appointment does not belong to the specified patient';
  END IF;

  INSERT INTO public.billing (
    patient_id,
    appointment_id,
    description,
    total_amount,
    amount_paid,
    balance,
    status
  )
  VALUES (
    p_patient_id,
    p_appointment_id,
    btrim(p_description),
    p_total_amount,
    0,
    p_total_amount,
    'unpaid'
  )
  RETURNING id INTO v_billing_id;

  RETURN v_billing_id;
END;
$$;


CREATE OR REPLACE FUNCTION public.admin_record_payment(
  p_billing_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_reference_number text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_billing public.billing%ROWTYPE;
  v_new_paid numeric;
  v_new_balance numeric;
  v_new_status public.billing_status;
  v_payment_id uuid;
BEGIN
  IF v_user_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = v_user_id
      AND p.role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero'
      USING ERRCODE = '22023';
  END IF;

  SELECT b.*
  INTO v_billing
  FROM public.billing AS b
  WHERE b.id = p_billing_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Billing record not found';
  END IF;

  v_new_paid := COALESCE(v_billing.amount_paid, 0) + p_amount;

  IF v_new_paid > v_billing.total_amount THEN
    RAISE EXCEPTION 'Payment exceeds the outstanding balance'
      USING ERRCODE = '22023';
  END IF;

  v_new_balance := v_billing.total_amount - v_new_paid;

  IF v_new_balance = 0 THEN
    v_new_status := 'paid';
  ELSIF v_new_paid > 0 THEN
    v_new_status := 'partial';
  ELSE
    v_new_status := 'unpaid';
  END IF;

  INSERT INTO public.payments (
    billing_id,
    amount,
    payment_method,
    reference_number
  )
  VALUES (
    p_billing_id,
    p_amount,
    p_payment_method,
    p_reference_number
  )
  RETURNING id INTO v_payment_id;

  UPDATE public.billing AS b
  SET amount_paid = v_new_paid,
      balance = v_new_balance,
      status = v_new_status
  WHERE b.id = p_billing_id;

  RETURN v_payment_id;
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
  IF v_user_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = v_user_id
      AND p.role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  IF p_delta IS NULL OR p_delta = 0 THEN
    RAISE EXCEPTION 'Quantity change must be nonzero' USING ERRCODE = '22023';
  END IF;

  IF (p_action = 'restock' AND p_delta < 0)
     OR (p_action = 'usage' AND p_delta > 0) THEN
    RAISE EXCEPTION 'Change sign does not match the inventory action'
      USING ERRCODE = '22023';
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
    RAISE EXCEPTION 'Inventory quantity cannot become negative'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.inventory AS i
  SET quantity = v_new_quantity,
      last_updated = now()
  WHERE i.id = p_item_id;

  INSERT INTO public.inventory_logs (
    item_id,
    action,
    change_amount,
    old_quantity,
    new_quantity,
    notes,
    user_id
  )
  VALUES (
    p_item_id,
    p_action,
    p_delta,
    v_old_quantity,
    v_new_quantity,
    p_notes,
    v_user_id
  );

  RETURN v_new_quantity;
END;
$$;


CREATE OR REPLACE FUNCTION public.admin_bulk_confirm_appointments(
  p_appointment_ids uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_appointment_id uuid;
  v_updated_id uuid;
  v_results jsonb := '[]'::jsonb;
BEGIN
  IF v_user_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = v_user_id
      AND p.role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  IF p_appointment_ids IS NULL THEN
    RETURN v_results;
  END IF;

  FOREACH v_appointment_id IN ARRAY p_appointment_ids
  LOOP
    v_updated_id := NULL;

    BEGIN
      UPDATE public.appointments AS a
      SET status = 'confirmed',
          confirmed_at = now()
      WHERE a.id = v_appointment_id
        AND a.status = 'pending'
      RETURNING a.id INTO v_updated_id;

      IF v_updated_id IS NULL THEN
        v_results := v_results || jsonb_build_array(
          jsonb_build_object(
            'appointment_id', v_appointment_id,
            'success', false,
            'message', 'Not found or not pending'
          )
        );
      ELSE
        v_results := v_results || jsonb_build_array(
          jsonb_build_object(
            'appointment_id', v_updated_id,
            'success', true
          )
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_results := v_results || jsonb_build_array(
        jsonb_build_object(
          'appointment_id', v_appointment_id,
          'success', false,
          'sqlstate', SQLSTATE,
          'message', 'Confirmation failed'
        )
      );
    END;
  END LOOP;

  RETURN v_results;
END;
$$;


REVOKE EXECUTE ON FUNCTION public.complete_patient_profile(text, text, text, int)
  FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.patient_reschedule_appointment(uuid, uuid, timestamptz, text)
  FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_reschedule_appointment(uuid, uuid, timestamptz, text, text)
  FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_create_walk_in(text, text, uuid, uuid, timestamptz, text, text, uuid)
  FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_create_bill(uuid, uuid, text, numeric)
  FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_record_payment(uuid, numeric, text, text)
  FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_adjust_inventory(uuid, int, public.inventory_action, text)
  FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_bulk_confirm_appointments(uuid[])
  FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.complete_patient_profile(text, text, text, int)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.patient_reschedule_appointment(uuid, uuid, timestamptz, text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reschedule_appointment(uuid, uuid, timestamptz, text, text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_walk_in(text, text, uuid, uuid, timestamptz, text, text, uuid)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_bill(uuid, uuid, text, numeric)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_record_payment(uuid, numeric, text, text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_adjust_inventory(uuid, int, public.inventory_action, text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_bulk_confirm_appointments(uuid[])
  TO authenticated;