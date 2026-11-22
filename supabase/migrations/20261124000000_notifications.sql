BEGIN;

ALTER TABLE public.profiles
  ADD COLUMN email_notifications boolean NOT NULL DEFAULT true,
  ADD COLUMN reminder_notifications boolean NOT NULL DEFAULT true;

ALTER TABLE public.appointments
  ADD COLUMN status_reason text,
  ADD COLUMN reminder_sent_at timestamptz,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE public.appointment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid NOT NULL
    REFERENCES public.appointments(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX appointment_events_appointment_created_idx
  ON public.appointment_events (appointment_id, created_at DESC);

ALTER TABLE public.appointment_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.appointment_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.appointment_events TO authenticated;

CREATE POLICY "Patients read own appointment events"
  ON public.appointment_events
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.appointments AS a
      WHERE a.id = appointment_events.appointment_id
        AND a.patient_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "Admins read appointment events"
  ON public.appointment_events
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles AS p
      WHERE p.id = (SELECT auth.uid())
        AND p.role = 'admin'
    )
  );

CREATE POLICY "Admins insert appointment events"
  ON public.appointment_events
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.profiles AS p
      WHERE p.id = (SELECT auth.uid())
        AND p.role = 'admin'
    )
  );

CREATE TABLE public.email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid NOT NULL
    REFERENCES public.appointments(id) ON DELETE CASCADE,
  recipient_email text NOT NULL,
  template_key text NOT NULL,
  event_version integer NOT NULL CHECK (event_version > 0),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued',
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text,
  scheduled_for timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  CONSTRAINT email_outbox_appointment_template_version_key
    UNIQUE (appointment_id, template_key, event_version)
);

ALTER TABLE public.email_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_outbox FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_appointments_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER appointments_set_updated_at
BEFORE UPDATE ON public.appointments
FOR EACH ROW
EXECUTE FUNCTION public.set_appointments_updated_at();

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
  v_email_notifications boolean := true;
  v_event_version integer;
  v_status_changed boolean := false;
  v_schedule_changed boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_event_type := 'appointment_created';
    v_template_key := 'appointment_created';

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

    -- UPDATE OF can fire when a listed column is set to its existing value.
    IF NOT v_status_changed AND NOT v_schedule_changed THEN
      RETURN NEW;
    END IF;

    IF v_status_changed AND v_schedule_changed THEN
      v_event_type := 'appointment_updated';
      v_template_key := 'appointment_updated';
    ELSIF v_status_changed THEN
      v_event_type := 'appointment_status_changed';
      v_template_key := 'appointment_status_changed';
    ELSE
      v_event_type := 'appointment_rescheduled';
      v_template_key := 'appointment_rescheduled';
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

  INSERT INTO public.appointment_events (
    appointment_id,
    actor_id,
    event_type,
    metadata
  )
  VALUES (
    NEW.id,
    auth.uid(),
    v_event_type,
    v_metadata
  );

  -- Use the patient's profile email and preference when a patient is linked.
  IF NEW.patient_id IS NOT NULL THEN
    SELECT p.email, COALESCE(p.email_notifications, true)
    INTO v_recipient_email, v_email_notifications
    FROM public.profiles AS p
    WHERE p.id = NEW.patient_id;
  END IF;

  IF NOT COALESCE(v_email_notifications, true) THEN
    RETURN NEW;
  END IF;

  -- A walk-in's contact field is used as an email only when it looks like one.
  IF NEW.type = 'walk-in'
     AND (
       v_recipient_email IS NULL
       OR v_recipient_email !~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     )
     AND NEW.walk_in_contact ~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  THEN
    v_recipient_email := btrim(NEW.walk_in_contact);
  END IF;

  IF v_recipient_email IS NULL
     OR v_recipient_email !~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(MAX(o.event_version), 0) + 1
  INTO v_event_version
  FROM public.email_outbox AS o
  WHERE o.appointment_id = NEW.id
    AND o.template_key = v_template_key;

  INSERT INTO public.email_outbox (
    appointment_id,
    recipient_email,
    template_key,
    event_version,
    payload
  )
  VALUES (
    NEW.id,
    btrim(v_recipient_email),
    v_template_key,
    v_event_version,
    jsonb_build_object(
      'appointment_id', NEW.id,
      'patient_id', NEW.patient_id,
      'dentist_id', NEW.dentist_id,
      'starts_at', NEW.starts_at,
      'status', NEW.status::text,
      'status_reason', NEW.status_reason,
      'event_type', v_event_type
    )
  )
  ON CONFLICT (appointment_id, template_key, event_version) DO NOTHING;

  RETURN NEW;
END;
$$;

CREATE TRIGGER appointments_notifications_after_change
AFTER INSERT OR UPDATE OF status, starts_at, dentist_id
ON public.appointments
FOR EACH ROW
EXECUTE FUNCTION public.trg_appointment_notifications();

REVOKE ALL ON FUNCTION public.trg_appointment_notifications() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_appointments_updated_at() FROM PUBLIC, anon, authenticated;

COMMIT;