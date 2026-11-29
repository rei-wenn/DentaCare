-- =====================================================================
-- DentaCare: Replace all real patients with fictional demo data
--            (Past 5 months + Present / Today + Upcoming 10 days)
--
-- HOW TO RUN:
--   1. Open Supabase Dashboard -> SQL Editor -> New query.
--   2. Paste this entire file and click "Run".
--
-- WHAT THIS PRESERVES:
--   * All admin accounts (profiles.role = 'admin')
--   * Any dentist-linked accounts (dentists.profile_id)
--   * clinic_info, services, dentists, dentist_schedules, inventory,
--     and inventory_logs
--
-- WHAT THIS REPLACES:
--   * Removes all existing patient accounts (role = 'patient'),
--     appointments (including walk-ins), billing, payments,
--     medical_records, inquiries, appointment_events, and email_outbox.
--   * Inserts 24 fictional Filipino demo patients (password for all:
--     DemoPatient123!, emails @demo.dentacare.test, notifications OFF),
--     plus past, today, and upcoming appointments, bills, payments,
--     medical records, and inquiries relative to TODAY (Asia/Manila).
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 0. Make sure inquiries has phone + subject (migration 20261132, which
--    the live DB may be missing). Idempotent; same as that migration.
-- ---------------------------------------------------------------------
ALTER TABLE public.inquiries
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS subject text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.inquiries'::regclass
      AND conname = 'inquiries_phone_length'
  ) THEN
    ALTER TABLE public.inquiries
      ADD CONSTRAINT inquiries_phone_length CHECK (phone IS NULL OR char_length(phone) <= 32);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.inquiries'::regclass
      AND conname = 'inquiries_subject_length'
  ) THEN
    ALTER TABLE public.inquiries
      ADD CONSTRAINT inquiries_subject_length CHECK (subject IS NULL OR char_length(subject) <= 80);
  END IF;
END
$$;

-- ---------------------------------------------------------------------
-- 1. Remove existing patient & transactional data (keep admins/staff)
-- ---------------------------------------------------------------------
DO $$
DECLARE
  v_patient_ids uuid[];
BEGIN
  SELECT coalesce(array_agg(p.id), '{}'::uuid[])
    INTO v_patient_ids
  FROM public.profiles p
  WHERE p.role = 'patient'
    AND NOT EXISTS (
      SELECT 1 FROM public.dentists d WHERE d.profile_id = p.id
    );

  -- Clear child / transactional tables first (includes walk-ins where patient_id IS NULL)
  IF to_regclass('public.email_outbox') IS NOT NULL THEN
    DELETE FROM public.email_outbox;
  END IF;

  IF to_regclass('public.appointment_events') IS NOT NULL THEN
    DELETE FROM public.appointment_events;
  END IF;

  DELETE FROM public.payments;
  DELETE FROM public.billing;
  DELETE FROM public.medical_records;
  DELETE FROM public.appointments;
  DELETE FROM public.inquiries;

  -- Clean up any patient chat history tables if present
  IF to_regclass('public.den_conversations') IS NOT NULL AND array_length(v_patient_ids, 1) IS NOT NULL THEN
    DELETE FROM public.den_conversations WHERE user_id = ANY(v_patient_ids);
  END IF;

  IF to_regclass('public.assistant_conversations') IS NOT NULL AND array_length(v_patient_ids, 1) IS NOT NULL THEN
    DELETE FROM public.assistant_conversations WHERE user_id = ANY(v_patient_ids);
  END IF;

  -- Remove patient auth users (cascades to public.profiles)
  IF array_length(v_patient_ids, 1) IS NOT NULL THEN
    DELETE FROM auth.users WHERE id = ANY(v_patient_ids);
  END IF;
END
$$;

-- ---------------------------------------------------------------------
-- 2. Seed 24 fictional demo patients + past & present clinic data
-- ---------------------------------------------------------------------
DO $$
DECLARE
  v_today          date := (now() AT TIME ZONE 'Asia/Manila')::date;
  v_password_hash  text := extensions.crypt('DemoPatient123!', extensions.gen_salt('bf'));

  v_dentist_ids    uuid[];
  v_dentist_count  int;
  v_service_ids    uuid[];
  v_service_names  text[];
  v_service_durs   int[];
  v_service_prices numeric[];
  v_service_count  int;

  v_patient_ids    uuid[] := '{}'::uuid[];
  v_uid            uuid;
  v_p              record;

  -- Appointment loop variables
  v_i              int;
  v_day_offset     int;
  v_day            date;
  v_hour           int;
  v_start          timestamptz;
  v_end            timestamptz;
  v_created        timestamptz;
  v_d_idx          int;
  v_s_idx          int;
  v_p_idx          int;
  v_status         public.appointment_status;
  v_reason         text;
  v_appt_type      text;
  v_priority       text;
  v_walk_name      text;
  v_walk_phone     text;
  v_notes          text;
  v_appt_id        uuid;

  -- Billing / payment / medical record variables
  v_price          numeric(10,2);
  v_bill_status    public.billing_status;
  v_paid           numeric(10,2);
  v_bal            numeric(10,2);
  v_bill_id        uuid;
  v_method         text;
  v_diag           text;
  v_treat          text;
  v_med_notes      text;

  -- Peak-hour distribution (10, 11, 14, 15 appear most often)
  v_hours          int[] := ARRAY[9, 10, 10, 11, 11, 13, 14, 14, 15, 15, 16];
  v_cancel_reasons text[] := ARRAY[
    'Schedule conflict at work',
    'Feeling unwell — requested reschedule',
    'Family errand came up',
    'Transportation delay'
  ];
  v_noshow_reasons text[] := ARRAY[
    'Did not arrive within 20-minute grace period',
    'No response to reminder call'
  ];
  v_walkin_names   text[] := ARRAY[
    'Ramon Bautista', 'Lorna Mercado', 'Edgar Villanueva',
    'Marisol Navarro', 'Ernesto Aquino', 'Rowena Castillo',
    'Arturo Morales', 'Evelyn Panganiban'
  ];
  v_methods        text[] := ARRAY['Cash', 'GCash', 'Debit/Credit Card'];
BEGIN
  -- Load active dentists & services dynamically
  SELECT array_agg(id ORDER BY full_name)
    INTO v_dentist_ids
  FROM public.dentists
  WHERE is_active = true;

  v_dentist_count := coalesce(array_length(v_dentist_ids, 1), 0);
  IF v_dentist_count = 0 THEN
    RAISE EXCEPTION 'No active dentists found in public.dentists. Run supabase/seed.sql first.';
  END IF;

  SELECT
    array_agg(id ORDER BY name),
    array_agg(name ORDER BY name),
    array_agg(coalesce(duration_minutes, 30) ORDER BY name),
    array_agg(coalesce(price, 1000)::numeric ORDER BY name)
    INTO v_service_ids, v_service_names, v_service_durs, v_service_prices
  FROM public.services
  WHERE is_active = true;

  v_service_count := coalesce(array_length(v_service_ids, 1), 0);
  IF v_service_count = 0 THEN
    RAISE EXCEPTION 'No active services found in public.services. Run supabase/seed.sql first.';
  END IF;

  -- -------------------------------------------------------------------
  -- 2a. Create 24 fictional patients (staggered sign-up dates: past -> present)
  -- -------------------------------------------------------------------
  FOR v_p IN
    SELECT * FROM (VALUES
      (1,  'Mateo Villanueva',   'mateo_villanueva',   'mateo.villanueva@demo.dentacare.test',   '0917 000 0101', 31, 155),
      (2,  'Camille Navarro',    'camille_navarro',    'camille.navarro@demo.dentacare.test',    '0917 000 0102', 26, 150),
      (3,  'Rafael Soriano',     'rafael_soriano',     'rafael.soriano@demo.dentacare.test',     '0917 000 0103', 42, 144),
      (4,  'Bianca Pascual',     'bianca_pascual',     'bianca.pascual@demo.dentacare.test',     '0917 000 0104', 29, 138),
      (5,  'Gabriel Mendoza',    'gabriel_mendoza',    'gabriel.mendoza@demo.dentacare.test',    '0917 000 0105', 36, 132),
      (6,  'Clarisse Bautista',  'clarisse_bautista',  'clarisse.bautista@demo.dentacare.test',  '0917 000 0106', 24, 126),
      (7,  'Daniel Aquino',      'daniel_aquino',      'daniel.aquino@demo.dentacare.test',      '0917 000 0107', 48, 120),
      (8,  'Hannah Tolentino',   'hannah_tolentino',   'hannah.tolentino@demo.dentacare.test',   '0917 000 0108', 22, 112),
      (9,  'Lucas Mercado',      'lucas_mercado',      'lucas.mercado@demo.dentacare.test',      '0917 000 0109', 34, 105),
      (10, 'Sofia Ramos',        'sofia_ramos',        'sofia.ramos@demo.dentacare.test',        '0917 000 0110', 27, 98),
      (11, 'Miguel Castillo',    'miguel_castillo',    'miguel.castillo@demo.dentacare.test',    '0917 000 0111', 53, 91),
      (12, 'Andrea Valdez',      'andrea_valdez',      'andrea.valdez@demo.dentacare.test',      '0917 000 0112', 30, 84),
      (13, 'Nathaniel Cruz',     'nathaniel_cruz',     'nathaniel.cruz@demo.dentacare.test',     '0917 000 0113', 39, 76),
      (14, 'Patricia Ocampo',    'patricia_ocampo',    'patricia.ocampo@demo.dentacare.test',    '0917 000 0114', 45, 68),
      (15, 'Joaquin Reyes',      'joaquin_reyes',      'joaquin.reyes@demo.dentacare.test',      '0917 000 0115', 21, 60),
      (16, 'Katrina Flores',     'katrina_flores',     'katrina.flores@demo.dentacare.test',     '0917 000 0116', 33, 52),
      (17, 'Elijah Salazar',     'elijah_salazar',     'elijah.salazar@demo.dentacare.test',     '0917 000 0117', 28, 44),
      (18, 'Denise Morales',     'denise_morales',     'denise.morales@demo.dentacare.test',     '0917 000 0118', 37, 36),
      (19, 'Marco De Leon',      'marco_deleon',       'marco.deleon@demo.dentacare.test',       '0917 000 0119', 61, 28),
      (20, 'Tricia Evangelista', 'tricia_evangelista', 'tricia.evangelista@demo.dentacare.test', '0917 000 0120', 25, 21),
      (21, 'Paolo Santiago',     'paolo_santiago',     'paolo.santiago@demo.dentacare.test',     '0917 000 0121', 35, 14),
      (22, 'Alyssa Dizon',       'alyssa_dizon',       'alyssa.dizon@demo.dentacare.test',       '0917 000 0122', 23, 9),
      (23, 'Christian Herrera',  'christian_herrera',  'christian.herrera@demo.dentacare.test',  '0917 000 0123', 44, 4),
      (24, 'Nicole Panganiban',  'nicole_panganiban',  'nicole.panganiban@demo.dentacare.test',  '0917 000 0124', 19, 1)
    ) AS t(idx, full_name, username, email, phone, age, days_ago)
  LOOP
    v_uid := gen_random_uuid();
    v_created := ((v_today - v_p.days_ago)::text || ' 10:00')::timestamp AT TIME ZONE 'Asia/Manila';

    INSERT INTO auth.users (
      id, instance_id, aud, role, email, encrypted_password,
      email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
      created_at, updated_at,
      confirmation_token, email_change, email_change_token_new, recovery_token
    )
    VALUES (
      v_uid,
      '00000000-0000-0000-0000-000000000000',
      'authenticated',
      'authenticated',
      v_p.email,
      v_password_hash,
      v_created,
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object(
        'full_name', v_p.full_name,
        'username',  v_p.username,
        'age',       v_p.age::text
      ),
      v_created,
      v_created,
      '', '', '', ''
    );

    INSERT INTO auth.identities (
      id, user_id, provider_id, identity_data, provider,
      last_sign_in_at, created_at, updated_at
    )
    VALUES (
      gen_random_uuid(),
      v_uid,
      v_uid::text,
      jsonb_build_object('sub', v_uid::text, 'email', v_p.email),
      'email',
      v_created,
      v_created,
      v_created
    );

    -- Update the profile row created by handle_new_user()
    INSERT INTO public.profiles (
      id, username, full_name, email, phone, age, role,
      email_notifications, reminder_notifications, created_at
    )
    VALUES (
      v_uid, v_p.username, v_p.full_name, v_p.email, v_p.phone, v_p.age, 'patient',
      false, false, v_created
    )
    ON CONFLICT (id) DO UPDATE SET
      username               = EXCLUDED.username,
      full_name              = EXCLUDED.full_name,
      email                  = EXCLUDED.email,
      phone                  = EXCLUDED.phone,
      age                    = EXCLUDED.age,
      role                   = 'patient',
      email_notifications    = false,
      reminder_notifications = false,
      created_at             = EXCLUDED.created_at;

    v_patient_ids := array_append(v_patient_ids, v_uid);
  END LOOP;

  -- -------------------------------------------------------------------
  -- 2b. PAST APPOINTMENTS (150 days ago through yesterday: 78 visits)
  --     Denser toward the recent months to show realistic clinic growth.
  -- -------------------------------------------------------------------
  FOR v_i IN 1..78 LOOP
    -- Spread visits: ~10 in month -5, ~12 in -4, ~15 in -3, ~18 in -2, ~23 in last 30 days
    IF v_i <= 10 THEN
      v_day_offset := 150 - (v_i * 3);
    ELSIF v_i <= 22 THEN
      v_day_offset := 119 - ((v_i - 10) * 2) - (v_i % 2);
    ELSIF v_i <= 37 THEN
      v_day_offset := 89 - ((v_i - 22) * 2);
    ELSIF v_i <= 55 THEN
      v_day_offset := 58 - ((v_i - 37) * 1) - ((v_i - 37) / 2);
    ELSE
      v_day_offset := 29 - round(((v_i - 56) * 28.0) / 22.0)::int;
    END IF;

    v_day_offset := greatest(1, v_day_offset);
    v_day := v_today - v_day_offset;

    -- Skip Sundays (clinic closed) -> shift to Saturday
    IF extract(dow FROM v_day)::int = 0 THEN
      v_day := v_day - 1;
    END IF;

    v_hour := v_hours[1 + ((v_i * 3) % array_length(v_hours, 1))];
    v_d_idx := 1 + ((v_i - 1) % v_dentist_count);

    -- Skew service popularity (first 4 featured services booked more often)
    IF v_i % 5 IN (0, 1, 2) THEN
      v_s_idx := 1 + (v_i % least(4, v_service_count));
    ELSE
      v_s_idx := 1 + (v_i % v_service_count);
    END IF;

    -- Patients 1..14 are returning patients; 15..20 visit once (non-returning cohort); 21..24 recent
    IF v_i <= 52 THEN
      v_p_idx := 1 + ((v_i - 1) % 14);
    ELSIF v_i <= 58 THEN
      v_p_idx := 15 + (v_i - 53); -- one-time past patients (non-returning)
    ELSE
      v_p_idx := 1 + ((v_i * 7) % 24);
    END IF;

    -- Status distribution: ~74% completed, ~13% cancelled, ~13% no_show
    IF v_i % 8 = 0 THEN
      v_status := 'cancelled';
      v_reason := v_cancel_reasons[1 + (v_i % array_length(v_cancel_reasons, 1))];
    ELSIF v_i % 8 = 4 THEN
      v_status := 'no_show';
      v_reason := v_noshow_reasons[1 + (v_i % array_length(v_noshow_reasons, 1))];
    ELSE
      v_status := 'completed';
      v_reason := NULL;
    END IF;

    -- ~14% walk-in visits (some anonymous walk-ins with fake names)
    IF v_i % 7 = 0 AND v_status = 'completed' THEN
      v_appt_type := 'walk-in';
      v_priority := CASE WHEN v_i % 14 = 0 THEN 'urgent' ELSE 'normal' END;
      v_walk_name := v_walkin_names[1 + (v_i % array_length(v_walkin_names, 1))];
      v_walk_phone := '0918 000 0' || lpad((200 + v_i)::text, 3, '0');
      v_notes := CASE WHEN v_priority = 'urgent' THEN 'Walk-in toothache assessment' ELSE 'Walk-in consultation' END;
    ELSE
      v_appt_type := 'online';
      v_priority := 'normal';
      v_walk_name := NULL;
      v_walk_phone := NULL;
      v_notes := CASE
        WHEN v_i % 4 = 0 THEN 'Routine dental follow-up'
        WHEN v_i % 4 = 1 THEN 'Mild tooth sensitivity reported'
        WHEN v_i % 4 = 2 THEN 'Scheduled treatment session'
        ELSE 'Regular preventive visit'
      END;
    END IF;

    v_start := (v_day::text || ' ' || lpad(v_hour::text, 2, '0') || ':00')::timestamp AT TIME ZONE 'Asia/Manila';
    v_end   := v_start + make_interval(mins => v_service_durs[v_s_idx]);
    v_created := v_start - interval '3 days';

    INSERT INTO public.appointments (
      patient_id, dentist_id, service_id, starts_at, ends_at,
      status, status_reason, type, priority,
      walk_in_name, walk_in_contact, notes,
      created_at, confirmed_at
    )
    VALUES (
      CASE WHEN v_appt_type = 'walk-in' THEN NULL ELSE v_patient_ids[v_p_idx] END,
      v_dentist_ids[v_d_idx],
      v_service_ids[v_s_idx],
      v_start,
      v_end,
      v_status,
      v_reason,
      v_appt_type,
      v_priority,
      v_walk_name,
      v_walk_phone,
      v_notes,
      v_created,
      CASE WHEN v_status IN ('completed', 'no_show') THEN v_created + interval '6 hours' ELSE NULL END
    )
    RETURNING id INTO v_appt_id;

    -- Billing, payments, and medical records for completed past visits
    IF v_status = 'completed' THEN
      v_price := greatest(v_service_prices[v_s_idx], 100);

      IF v_i % 13 = 0 THEN
        v_bill_status := 'unpaid';
        v_paid := 0;
        v_bal := v_price;
      ELSIF v_i % 9 = 0 THEN
        v_bill_status := 'partial';
        v_paid := round((v_price * 0.5)::numeric, 2);
        v_bal := v_price - v_paid;
      ELSE
        v_bill_status := 'paid';
        v_paid := v_price;
        v_bal := 0;
      END IF;

      INSERT INTO public.billing (
        patient_id, appointment_id, description,
        total_amount, amount_paid, balance, status, created_at
      )
      VALUES (
        CASE WHEN v_appt_type = 'walk-in' THEN NULL ELSE v_patient_ids[v_p_idx] END,
        v_appt_id,
        v_service_names[v_s_idx] || CASE WHEN v_walk_name IS NOT NULL THEN ' — Walk-in (' || v_walk_name || ')' ELSE '' END,
        v_price,
        v_paid,
        v_bal,
        v_bill_status,
        v_end
      )
      RETURNING id INTO v_bill_id;

      IF v_paid > 0 THEN
        v_method := v_methods[1 + (v_i % array_length(v_methods, 1))];
        INSERT INTO public.payments (
          billing_id, amount, payment_method, reference_number, created_at
        )
        VALUES (
          v_bill_id,
          v_paid,
          v_method,
          CASE WHEN v_method = 'Cash' THEN NULL ELSE 'DEMO-' || to_char(v_day, 'YYYYMMDD') || '-' || lpad(v_i::text, 3, '0') END,
          v_end + interval '10 minutes'
        );
      END IF;

      -- Clinical record for registered patients
      IF v_appt_type <> 'walk-in' THEN
        IF v_service_names[v_s_idx] ILIKE '%clean%' OR v_service_names[v_s_idx] ILIKE '%check%' THEN
          v_diag := 'Mild supragingival calculus and plaque';
          v_treat := 'Oral prophylaxis, scaling, and fluoride polish';
          v_med_notes := 'Advised 6-month recall and soft-bristle brushing.';
        ELSIF v_service_names[v_s_idx] ILIKE '%fill%' THEN
          v_diag := 'Class I occlusal caries on posterior molar';
          v_treat := 'Light-cured composite resin restoration';
          v_med_notes := 'Occlusion checked and polished; no post-op sensitivity.';
        ELSIF v_service_names[v_s_idx] ILIKE '%brace%' THEN
          v_diag := 'Mild anterior crowding — ongoing orthodontic alignment';
          v_treat := 'Archwire adjustment and elastomeric ligature replacement';
          v_med_notes := 'Good oral hygiene; next adjustment in 4 weeks.';
        ELSIF v_service_names[v_s_idx] ILIKE '%whiten%' THEN
          v_diag := 'Extrinsic enamel staining';
          v_treat := 'In-office teeth whitening treatment (2 cycles)';
          v_med_notes := 'Avoid dark beverages for 48 hours.';
        ELSIF v_service_names[v_s_idx] ILIKE '%extract%' THEN
          v_diag := 'Non-restorable carious tooth';
          v_treat := 'Uncomplicated tooth extraction under local anesthesia';
          v_med_notes := 'Gauze placed; post-op care sheet provided.';
        ELSIF v_service_names[v_s_idx] ILIKE '%root%' THEN
          v_diag := 'Irreversible pulpitis on symptomatic premolar';
          v_treat := 'Endodontic root canal therapy and temporary seal';
          v_med_notes := 'Scheduled for final crown evaluation.';
        ELSE
          v_diag := 'Routine dental evaluation completed';
          v_treat := v_service_names[v_s_idx] || ' performed as planned';
          v_med_notes := 'Patient tolerated procedure well.';
        END IF;

        INSERT INTO public.medical_records (
          patient_id, dentist_id, diagnosis, treatment, notes, record_date
        )
        VALUES (
          v_patient_ids[v_p_idx],
          v_dentist_ids[v_d_idx],
          v_diag,
          v_treat,
          v_med_notes,
          v_end
        );
      END IF;
    END IF;
  END LOOP;

  -- -------------------------------------------------------------------
  -- 2c. PRESENT DATA — TODAY (6 appointments: completed, confirmed, walk-in, pending)
  -- -------------------------------------------------------------------
  FOR v_p IN
    SELECT * FROM (VALUES
      (1, 9,  'completed', 'online',  'normal', 1,  1, 1, NULL,            NULL,            'Morning check-up and cleaning'),
      (2, 10, 'completed', 'online',  'normal', 2,  2, 2, NULL,            NULL,            'Completed cavity restoration'),
      (3, 11, 'confirmed', 'walk-in', 'urgent', 1,  5, NULL, 'Ramon Bautista', '0917 000 0901', 'Walk-in urgent molar pain'),
      (4, 13, 'confirmed', 'online',  'normal', 2,  3, 4, NULL,            NULL,            'Monthly braces adjustment'),
      (5, 14, 'confirmed', 'online',  'normal', 3,  4, 6, NULL,            NULL,            'Teeth whitening session'),
      (6, 16, 'pending',   'online',  'normal', 1,  1, 22, NULL,           NULL,            'New patient initial consultation')
    ) AS t(seq, hr, st, tp, prio, d_off, s_off, p_idx, w_name, w_phone, note_txt)
  LOOP
    v_d_idx := 1 + ((v_p.d_off - 1) % v_dentist_count);
    v_s_idx := 1 + ((v_p.s_off - 1) % v_service_count);
    v_start := (v_today::text || ' ' || lpad(v_p.hr::text, 2, '0') || ':00')::timestamp AT TIME ZONE 'Asia/Manila';
    v_end   := v_start + make_interval(mins => v_service_durs[v_s_idx]);

    INSERT INTO public.appointments (
      patient_id, dentist_id, service_id, starts_at, ends_at,
      status, type, priority, walk_in_name, walk_in_contact, notes,
      created_at, confirmed_at
    )
    VALUES (
      CASE WHEN v_p.p_idx IS NULL THEN NULL ELSE v_patient_ids[v_p.p_idx] END,
      v_dentist_ids[v_d_idx],
      v_service_ids[v_s_idx],
      v_start,
      v_end,
      v_p.st::public.appointment_status,
      v_p.tp,
      v_p.prio,
      v_p.w_name,
      v_p.w_phone,
      v_p.note_txt,
      v_start - interval '2 days',
      CASE WHEN v_p.st IN ('completed', 'confirmed') THEN v_start - interval '1 day' ELSE NULL END
    )
    RETURNING id INTO v_appt_id;

    -- Record today's revenue + medical records for today's completed visits
    IF v_p.st = 'completed' THEN
      v_price := greatest(v_service_prices[v_s_idx], 100);
      INSERT INTO public.billing (
        patient_id, appointment_id, description,
        total_amount, amount_paid, balance, status, created_at
      )
      VALUES (
        v_patient_ids[v_p.p_idx],
        v_appt_id,
        v_service_names[v_s_idx],
        v_price, v_price, 0, 'paid',
        v_end
      )
      RETURNING id INTO v_bill_id;

      INSERT INTO public.payments (
        billing_id, amount, payment_method, reference_number, created_at
      )
      VALUES (
        v_bill_id,
        v_price,
        CASE WHEN v_p.seq = 1 THEN 'GCash' ELSE 'Cash' END,
        CASE WHEN v_p.seq = 1 THEN 'DEMO-TODAY-001' ELSE NULL END,
        v_end + interval '5 minutes'
      );

      INSERT INTO public.medical_records (
        patient_id, dentist_id, diagnosis, treatment, notes, record_date
      )
      VALUES (
        v_patient_ids[v_p.p_idx],
        v_dentist_ids[v_d_idx],
        'Scheduled clinical visit completed',
        v_service_names[v_s_idx],
        'Completed today with no complications.',
        v_end
      );
    END IF;
  END LOOP;

  -- -------------------------------------------------------------------
  -- 2d. UPCOMING APPOINTMENTS (Tomorrow through +10 days: 12 bookings)
  --     Distinct (dentist_id, date, hour) slots so no_double_booking passes.
  -- -------------------------------------------------------------------
  FOR v_i IN 1..12 LOOP
    v_day := v_today + v_i;
    -- Skip Sundays
    IF extract(dow FROM v_day)::int = 0 THEN
      v_day := v_day + 1;
    END IF;

    v_hour  := 9 + ((v_i * 2) % 7); -- 9..15, staggered
    v_d_idx := 1 + ((v_i - 1) % v_dentist_count);
    v_s_idx := 1 + ((v_i - 1) % v_service_count);
    v_p_idx := 1 + ((v_i + 11) % 24);
    v_status := CASE WHEN v_i % 3 = 0 THEN 'pending'::public.appointment_status ELSE 'confirmed'::public.appointment_status END;

    v_start := (v_day::text || ' ' || lpad(v_hour::text, 2, '0') || ':00')::timestamp AT TIME ZONE 'Asia/Manila';
    v_end   := v_start + make_interval(mins => v_service_durs[v_s_idx]);

    INSERT INTO public.appointments (
      patient_id, dentist_id, service_id, starts_at, ends_at,
      status, type, priority, notes,
      created_at, confirmed_at
    )
    VALUES (
      v_patient_ids[v_p_idx],
      v_dentist_ids[v_d_idx],
      v_service_ids[v_s_idx],
      v_start,
      v_end,
      v_status,
      'online',
      'normal',
      CASE WHEN v_status = 'pending' THEN 'Awaiting front-desk confirmation' ELSE 'Confirmed upcoming visit' END,
      now() - make_interval(days => (v_i % 4) + 1),
      CASE WHEN v_status = 'confirmed' THEN now() - interval '6 hours' ELSE NULL END
    );
  END LOOP;

  -- -------------------------------------------------------------------
  -- 2e. Fictional Demo Inquiries (past + present)
  -- -------------------------------------------------------------------
  INSERT INTO public.inquiries (name, email, phone, subject, message, status, created_at)
  VALUES
    ('Nicole Panganiban', 'nicole.panganiban@demo.dentacare.test', '0917 000 0124', 'Braces consultation',
      'Hi! How much is the downpayment for metal braces and do you offer monthly installments?', 'new', now() - interval '3 hours'),
    ('Christian Herrera', 'christian.herrera@demo.dentacare.test', '0917 000 0123', 'Teeth whitening',
      'Good afternoon, how long does an in-office teeth whitening session usually take?', 'new', now() - interval '1 day'),
    ('Alyssa Dizon', 'alyssa.dizon@demo.dentacare.test', '0917 000 0122', 'Saturday availability',
      'Are walk-ins accepted on Saturday mornings for routine check-up and cleaning?', 'new', now() - interval '2 days'),
    ('Paolo Santiago', 'paolo.santiago@demo.dentacare.test', '0917 000 0121', 'Dental X-ray',
      'Do I need a referral before booking a dental X-ray at your clinic?', 'replied', now() - interval '8 days'),
    ('Tricia Evangelista', 'tricia.evangelista@demo.dentacare.test', '0917 000 0120', 'Rescheduling request',
      'Can I move my Friday cleaning appointment to Monday morning next week?', 'replied', now() - interval '16 days'),
    ('Marco De Leon', 'marco.deleon@demo.dentacare.test', '0917 000 0119', 'Dentures and crowns',
      'My father needs a porcelain crown replacement. Which dentist should we book with?', 'replied', now() - interval '29 days'),
    ('Denise Morales', 'denise.morales@demo.dentacare.test', '0917 000 0118', 'Payment methods',
      'Do you accept GCash and debit cards for root canal treatment?', 'replied', now() - interval '48 days'),
    ('Gabriel Mendoza', 'gabriel.mendoza@demo.dentacare.test', '0917 000 0105', 'Tooth extraction aftercare',
      'Thank you for the extraction last week! Quick question on when I can resume solid food.', 'replied', now() - interval '75 days');

  -- Keep history consistent: nobody's account is newer than their first booking
  UPDATE public.profiles p
     SET created_at = f.first_booked - interval '2 days'
    FROM (
      SELECT patient_id, min(created_at) AS first_booked
      FROM public.appointments
      WHERE patient_id = ANY(v_patient_ids)
      GROUP BY patient_id
    ) f
   WHERE p.id = f.patient_id
     AND p.created_at > f.first_booked - interval '2 days';

  UPDATE auth.users u
     SET created_at = p.created_at,
         updated_at = p.created_at,
         email_confirmed_at = p.created_at
    FROM public.profiles p
   WHERE u.id = p.id
     AND u.id = ANY(v_patient_ids);

  -- Prevent any demo seed rows from queuing real outbound emails
  IF to_regclass('public.email_outbox') IS NOT NULL THEN
    DELETE FROM public.email_outbox;
  END IF;
END
$$;

COMMIT;

-- ---------------------------------------------------------------------
-- 3. Verification summary
-- ---------------------------------------------------------------------
SELECT
  (SELECT count(*) FROM public.profiles WHERE role = 'admin')                                                   AS admins_preserved,
  (SELECT count(*) FROM public.profiles WHERE role = 'patient')                                                 AS demo_patients,
  (SELECT count(*) FROM public.appointments WHERE (starts_at AT TIME ZONE 'Asia/Manila')::date < (now() AT TIME ZONE 'Asia/Manila')::date)  AS past_appointments,
  (SELECT count(*) FROM public.appointments WHERE (starts_at AT TIME ZONE 'Asia/Manila')::date = (now() AT TIME ZONE 'Asia/Manila')::date)  AS today_appointments,
  (SELECT count(*) FROM public.appointments WHERE (starts_at AT TIME ZONE 'Asia/Manila')::date > (now() AT TIME ZONE 'Asia/Manila')::date)  AS upcoming_appointments,
  (SELECT count(*) FROM public.billing)                                                                         AS total_bills,
  (SELECT count(*) FROM public.payments)                                                                        AS total_payments,
  (SELECT count(*) FROM public.medical_records)                                                                 AS total_medical_records,
  (SELECT count(*) FROM public.inquiries)                                                                       AS total_inquiries;
