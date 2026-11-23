-- =====================================================================
-- DentaCare: Dashboard Operational RPC Integrity Fixes
-- Append-only & idempotent.
-- Fixes:
--   1. admin_record_payment: reject payments on cancelled or already paid bills
--      and normalize empty payment_method to 'Cash'.
--   2. admin_create_bill: allow walk-in appointment billing (patient_id IS NULL)
--      via IS NOT DISTINCT FROM, and validate patient profile when provided.
-- =====================================================================

BEGIN;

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
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  IF p_total_amount IS NULL OR p_total_amount <= 0 THEN
    RAISE EXCEPTION 'total_amount must be greater than zero'
      USING ERRCODE = '22023';
  END IF;

  IF p_description IS NULL OR btrim(p_description) = '' THEN
    RAISE EXCEPTION 'Bill description is required' USING ERRCODE = '22023';
  END IF;

  IF p_patient_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = p_patient_id
  ) THEN
    RAISE EXCEPTION 'Patient profile not found' USING ERRCODE = '22023';
  END IF;

  IF p_appointment_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.appointments AS a
    WHERE a.id = p_appointment_id
      AND a.patient_id IS NOT DISTINCT FROM p_patient_id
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

REVOKE EXECUTE ON FUNCTION public.admin_create_bill(uuid, uuid, text, numeric)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_create_bill(uuid, uuid, text, numeric)
  TO authenticated;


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
  v_billing public.billing%ROWTYPE;
  v_new_paid numeric;
  v_new_balance numeric;
  v_new_status public.billing_status;
  v_method text := COALESCE(NULLIF(btrim(p_payment_method), ''), 'Cash');
  v_payment_id uuid;
BEGIN
  IF NOT public.is_admin() THEN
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

  IF v_billing.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot record payment against a cancelled bill'
      USING ERRCODE = '22023';
  END IF;

  IF v_billing.status = 'paid' OR COALESCE(v_billing.balance, 0) <= 0 THEN
    RAISE EXCEPTION 'Bill is already paid in full'
      USING ERRCODE = '22023';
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
    v_method,
    NULLIF(btrim(p_reference_number), '')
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

REVOKE EXECUTE ON FUNCTION public.admin_record_payment(uuid, numeric, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_record_payment(uuid, numeric, text, text)
  TO authenticated;

COMMIT;
