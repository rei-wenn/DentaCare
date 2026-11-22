BEGIN;

-- 1. Limit dentists UPDATE privileges to the three requested columns.
-- Revoke both table-level and any existing column-level grants.
REVOKE UPDATE ON TABLE public.dentists FROM authenticated;
REVOKE UPDATE (
  id, profile_id, full_name, specialization, bio, photo_url, is_active, created_at
) ON TABLE public.dentists FROM authenticated;

GRANT UPDATE (bio, photo_url, specialization)
ON TABLE public.dentists
TO authenticated;


-- 2. Medical-record write authorization.
-- The private SECURITY DEFINER helper can check dentist assignments even if
-- RLS on public.dentists would otherwise hide an inactive dentist.
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated;

CREATE OR REPLACE FUNCTION private.can_write_medical_record_for_dentist(
  p_dentist_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT
    public.is_admin()
    OR EXISTS (
      SELECT 1
      FROM public.dentists AS d
      WHERE d.id = p_dentist_id
        AND d.profile_id = (SELECT auth.uid())
    );
$function$;

REVOKE ALL
ON FUNCTION private.can_write_medical_record_for_dentist(uuid)
FROM PUBLIC, anon;

GRANT EXECUTE
ON FUNCTION private.can_write_medical_record_for_dentist(uuid)
TO authenticated;

-- Replace only these named policies; the existing admin-all policy remains.
DROP POLICY IF EXISTS "medical_records: dentist insert own" ON public.medical_records;
DROP POLICY IF EXISTS "medical_records: dentist update own" ON public.medical_records;

CREATE POLICY "medical_records: dentist insert own"
ON public.medical_records
FOR INSERT
TO authenticated
WITH CHECK (
  (SELECT private.can_write_medical_record_for_dentist(dentist_id))
);

CREATE POLICY "medical_records: dentist update own"
ON public.medical_records
FOR UPDATE
TO authenticated
USING (
  (SELECT private.can_write_medical_record_for_dentist(dentist_id))
)
WITH CHECK (
  (SELECT private.can_write_medical_record_for_dentist(dentist_id))
);


-- 3. Recreate username validation to match the existing profiles.username rule.
-- NULL is considered invalid by this function; the existing column constraint
-- separately permits NULL usernames.
CREATE OR REPLACE FUNCTION public.is_valid_username(p_username text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public
AS $function$
  SELECT COALESCE(p_username ~ '^[A-Za-z0-9_]{3,20}$', false);
$function$;


-- 4. Add integrity constraints if they are not already present.
-- These additions will fail if existing rows violate a constraint.
DO $constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.inventory'::regclass
      AND conname = 'inventory_quantity_nonnegative'
  ) THEN
    ALTER TABLE public.inventory
      ADD CONSTRAINT inventory_quantity_nonnegative CHECK (quantity >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.inventory'::regclass
      AND conname = 'inventory_min_stock_level_nonnegative'
  ) THEN
    ALTER TABLE public.inventory
      ADD CONSTRAINT inventory_min_stock_level_nonnegative
      CHECK (min_stock_level >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.billing'::regclass
      AND conname = 'billing_total_amount_positive'
  ) THEN
    ALTER TABLE public.billing
      ADD CONSTRAINT billing_total_amount_positive CHECK (total_amount > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.billing'::regclass
      AND conname = 'billing_amount_paid_nonnegative'
  ) THEN
    ALTER TABLE public.billing
      ADD CONSTRAINT billing_amount_paid_nonnegative CHECK (amount_paid >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.billing'::regclass
      AND conname = 'billing_balance_nonnegative'
  ) THEN
    ALTER TABLE public.billing
      ADD CONSTRAINT billing_balance_nonnegative CHECK (balance >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.payments'::regclass
      AND conname = 'payments_amount_positive'
  ) THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT payments_amount_positive CHECK (amount > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.appointments'::regclass
      AND conname = 'appointments_priority_valid'
  ) THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_priority_valid
      CHECK (priority IN ('normal', 'urgent'));
  END IF;
END;
$constraints$;


-- 5. Appointment status-transition validator.
-- Allowed transitions:
-- pending  -> confirmed, approved, rejected, cancelled
-- approved -> confirmed, rejected, cancelled
-- confirmed -> completed, cancelled, no_show
-- Unlisted statuses are terminal. Unchanged statuses are allowed.
CREATE OR REPLACE FUNCTION public.assert_appointment_status_transition(
  p_old_status text,
  p_new_status text,
  p_reason text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF p_old_status IS NOT DISTINCT FROM p_new_status THEN
    RETURN;
  END IF;

  IF NOT (
    (p_old_status = 'pending'
      AND p_new_status IN ('confirmed', 'approved', 'rejected', 'cancelled'))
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
$function$;

CREATE OR REPLACE FUNCTION public.enforce_appointment_status_transition()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    PERFORM public.assert_appointment_status_transition(
      OLD.status::text,
      NEW.status::text,
      NULLIF(current_setting('app.appointment_transition_reason', true), '')
    );
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS enforce_appointment_status_transition
ON public.appointments;

CREATE TRIGGER enforce_appointment_status_transition
BEFORE UPDATE OF status ON public.appointments
FOR EACH ROW
EXECUTE FUNCTION public.enforce_appointment_status_transition();

COMMIT;