-- ==============================================================================
-- MIGRATION 051: Reception Desk / Patient Registration Module
-- Location: supabase/migrations/portal/051_reception_desk_module.sql
-- Depends On: 015_medicines_tenant_rls.sql (public.is_authorized_tenant_user)
--
-- PURPOSE:
--   1. Create tenant-isolated Reception Desk tables:
--      - public.reception_hospital_settings (1 row per tenant_id)
--      - public.reception_patients (UHID unique per tenant_id)
--      - public.reception_visits (token_number unique per tenant_id + visit_date)
--      - public.reception_daily_counters (concurrency-safe UHID & token sequences)
--   2. Create concurrency-safe SECURITY DEFINER RPC functions:
--      - public.fn_reception_next_token(p_tenant_id, p_visit_date)
--      - public.fn_reception_generate_uhid(p_tenant_id)
--      - public.fn_reception_register_patient_and_visit(...)
--      - public.fn_reception_create_visit(...)
--      - public.fn_reception_get_patient_history(p_tenant_id, p_patient_id)
--   3. Create private storage bucket `reception-assets` (PNG/JPG/WEBP, <= 5 MB)
--      with tenant-folder RLS isolation.
--   4. Enforce least-privilege RLS using public.is_authorized_tenant_user().
--   5. DO NOT EXECUTE automatically against Production without approval.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Hospital Settings Table (One Record Per Shop / Tenant)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.reception_hospital_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL UNIQUE REFERENCES public.tenants(id) ON DELETE RESTRICT,
  hospital_name TEXT NOT NULL DEFAULT '',
  tagline TEXT,
  specialties TEXT,
  address TEXT,
  phone_1 TEXT,
  phone_2 TEXT,
  email TEXT,
  logo_path TEXT,
  qr_code_path TEXT,
  print_settings JSONB NOT NULL DEFAULT '{
    "paper_size": "A4",
    "orientation": "portrait",
    "show_logo": true,
    "show_qr": true,
    "show_visiting_hours": true,
    "show_clinical_notes": true,
    "show_vitals": true,
    "show_disclaimer": true
  }'::jsonb,
  visiting_hours JSONB NOT NULL DEFAULT '{
    "morning": "10:00 a.m to 2:30 p.m",
    "evening": "6:30 p.m to 8:30 p.m",
    "sunday": "10:00 a.m to 1:00 p.m"
  }'::jsonb,
  footer_text TEXT DEFAULT 'This OP sheet is not issued for medicolegal purposes and shall not be used as a medicolegal document.',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------------------
-- 2. Reception Patients Table (UHID Unique Per Tenant)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.reception_patients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  uhid TEXT NOT NULL CHECK (length(trim(uhid)) >= 3),
  patient_name TEXT NOT NULL CHECK (length(trim(patient_name)) >= 1),
  gender TEXT NOT NULL CHECK (gender IN ('Male', 'Female', 'Other')),
  age INTEGER NOT NULL CHECK (age >= 0 AND age <= 150),
  age_unit TEXT NOT NULL DEFAULT 'Years' CHECK (age_unit IN ('Years', 'Months', 'Days')),
  mobile_number TEXT,
  address TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_reception_patients_tenant_uhid UNIQUE (tenant_id, uhid)
);

CREATE INDEX IF NOT EXISTS idx_reception_patients_tenant_created
  ON public.reception_patients (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_reception_patients_tenant_mobile
  ON public.reception_patients (tenant_id, mobile_number);

CREATE INDEX IF NOT EXISTS idx_reception_patients_tenant_name
  ON public.reception_patients (tenant_id, lower(patient_name));

-- ------------------------------------------------------------------------------
-- 3. Reception OP Visits Table (Sequential Daily Token Per Tenant)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.reception_visits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  patient_id UUID NOT NULL REFERENCES public.reception_patients(id) ON DELETE RESTRICT,
  token_number INTEGER NOT NULL CHECK (token_number > 0),
  visit_date DATE NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata')::date),
  visit_time TEXT NOT NULL,
  op_type TEXT NOT NULL DEFAULT 'Registered' CHECK (op_type IN ('Registered', 'Walk-in')),
  doctor_name TEXT,
  clinical_notes TEXT,
  bp TEXT,
  spo2 TEXT,
  pulse TEXT,
  physio BOOLEAN NOT NULL DEFAULT false,
  ift TEXT,
  ift_traction TEXT,
  ultrasound TEXT,
  wax TEXT,
  xray TEXT,
  next_visit_date DATE,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_reception_visits_tenant_date_token UNIQUE (tenant_id, visit_date, token_number)
);

CREATE INDEX IF NOT EXISTS idx_reception_visits_tenant_date
  ON public.reception_visits (tenant_id, visit_date DESC, token_number DESC);

CREATE INDEX IF NOT EXISTS idx_reception_visits_patient
  ON public.reception_visits (patient_id, visit_date DESC, created_at DESC);

-- ------------------------------------------------------------------------------
-- 4. Atomic Daily Token & UHID Counter Table
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.reception_daily_counters (
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  counter_type TEXT NOT NULL CHECK (counter_type IN ('uhid', 'token')),
  counter_key TEXT NOT NULL,
  last_value INTEGER NOT NULL DEFAULT 0 CHECK (last_value >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, counter_type, counter_key)
);

-- ------------------------------------------------------------------------------
-- 5. Least-Privilege Grants & RLS Policies
-- ------------------------------------------------------------------------------
REVOKE ALL ON TABLE public.reception_hospital_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.reception_patients FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.reception_visits FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.reception_daily_counters FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.reception_hospital_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.reception_patients TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.reception_visits TO authenticated;
GRANT SELECT ON TABLE public.reception_daily_counters TO authenticated;

GRANT ALL ON TABLE public.reception_hospital_settings TO service_role;
GRANT ALL ON TABLE public.reception_patients TO service_role;
GRANT ALL ON TABLE public.reception_visits TO service_role;
GRANT ALL ON TABLE public.reception_daily_counters TO service_role;

ALTER TABLE public.reception_hospital_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reception_patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reception_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reception_daily_counters ENABLE ROW LEVEL SECURITY;

-- Hospital Settings: All active shop staff can view; Admin/Manager can write
DROP POLICY IF EXISTS "reception_settings_select" ON public.reception_hospital_settings;
CREATE POLICY "reception_settings_select"
  ON public.reception_hospital_settings
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  );

DROP POLICY IF EXISTS "reception_settings_write" ON public.reception_hospital_settings;
CREATE POLICY "reception_settings_write"
  ON public.reception_hospital_settings
  FOR ALL TO authenticated
  USING (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager'])
  )
  WITH CHECK (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager'])
  );

-- Patients: Active shop staff can read/insert/update; Admin/Manager can delete
DROP POLICY IF EXISTS "reception_patients_select" ON public.reception_patients;
CREATE POLICY "reception_patients_select"
  ON public.reception_patients
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  );

DROP POLICY IF EXISTS "reception_patients_insert" ON public.reception_patients;
CREATE POLICY "reception_patients_insert"
  ON public.reception_patients
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  );

DROP POLICY IF EXISTS "reception_patients_update" ON public.reception_patients;
CREATE POLICY "reception_patients_update"
  ON public.reception_patients
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  )
  WITH CHECK (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  );

DROP POLICY IF EXISTS "reception_patients_delete" ON public.reception_patients;
CREATE POLICY "reception_patients_delete"
  ON public.reception_patients
  FOR DELETE TO authenticated
  USING (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager'])
  );

-- Visits: Active shop staff can read/insert/update; Admin/Manager can delete
DROP POLICY IF EXISTS "reception_visits_select" ON public.reception_visits;
CREATE POLICY "reception_visits_select"
  ON public.reception_visits
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  );

DROP POLICY IF EXISTS "reception_visits_insert" ON public.reception_visits;
CREATE POLICY "reception_visits_insert"
  ON public.reception_visits
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  );

DROP POLICY IF EXISTS "reception_visits_update" ON public.reception_visits;
CREATE POLICY "reception_visits_update"
  ON public.reception_visits
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  )
  WITH CHECK (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  );

DROP POLICY IF EXISTS "reception_visits_delete" ON public.reception_visits;
CREATE POLICY "reception_visits_delete"
  ON public.reception_visits
  FOR DELETE TO authenticated
  USING (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager'])
  );

-- Daily counters: read-only for tenant users (updated via SECURITY DEFINER RPCs)
DROP POLICY IF EXISTS "reception_counters_select" ON public.reception_daily_counters;
CREATE POLICY "reception_counters_select"
  ON public.reception_daily_counters
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  );

-- ------------------------------------------------------------------------------
-- 6. Private Storage Bucket: reception-assets (PNG/JPG/WEBP, <= 5 MB)
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES (
    'reception-assets',
    'reception-assets',
    false,
    5242880,
    ARRAY['image/png', 'image/jpeg', 'image/webp']
  )
  ON CONFLICT (id) DO NOTHING;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

DO $$
BEGIN
  DROP POLICY IF EXISTS "reception_assets_tenant_select" ON storage.objects;
  CREATE POLICY "reception_assets_tenant_select"
    ON storage.objects
    FOR SELECT TO authenticated
    USING (
      bucket_id = 'reception-assets'
      AND (
        public.is_admin()
        OR public.is_authorized_tenant_user(
          (storage.foldername(name))[1],
          ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier']
        )
      )
    );

  DROP POLICY IF EXISTS "reception_assets_tenant_write" ON storage.objects;
  CREATE POLICY "reception_assets_tenant_write"
    ON storage.objects
    FOR ALL TO authenticated
    USING (
      bucket_id = 'reception-assets'
      AND (
        public.is_admin()
        OR public.is_authorized_tenant_user(
          (storage.foldername(name))[1],
          ARRAY['Admin', 'Manager']
        )
      )
    )
    WITH CHECK (
      bucket_id = 'reception-assets'
      AND (
        public.is_admin()
        OR public.is_authorized_tenant_user(
          (storage.foldername(name))[1],
          ARRAY['Admin', 'Manager']
        )
      )
    );
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- ------------------------------------------------------------------------------
-- 7. Concurrency-Safe Token & UHID Generators + Transactional RPCs
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_reception_next_token(
  p_tenant_id TEXT,
  p_visit_date DATE DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant_id TEXT := TRIM(COALESCE(p_tenant_id, ''));
  v_date DATE := COALESCE(p_visit_date, (now() AT TIME ZONE 'Asia/Kolkata')::date);
  v_date_key TEXT := to_char(v_date, 'YYYY-MM-DD');
  v_next INTEGER;
BEGIN
  IF NOT (
    public.is_admin()
    OR COALESCE(auth.role(), '') = 'service_role'
    OR public.is_authorized_tenant_user(v_tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  ) THEN
    RAISE EXCEPTION 'Unauthorized tenant access.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.reception_daily_counters (tenant_id, counter_type, counter_key, last_value, updated_at)
  VALUES (v_tenant_id, 'token', v_date_key, 1, now())
  ON CONFLICT (tenant_id, counter_type, counter_key)
  DO UPDATE SET
    last_value = GREATEST(
      public.reception_daily_counters.last_value,
      COALESCE((
        SELECT MAX(v.token_number)
        FROM public.reception_visits v
        WHERE v.tenant_id = v_tenant_id AND v.visit_date = v_date
      ), 0)
    ) + 1,
    updated_at = now()
  RETURNING last_value INTO v_next;

  RETURN v_next;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_reception_generate_uhid(
  p_tenant_id TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant_id TEXT := TRIM(COALESCE(p_tenant_id, ''));
  v_next INTEGER;
  v_prefix TEXT := 'OP';
  v_fy TEXT;
  v_ist TIMESTAMP := now() AT TIME ZONE 'Asia/Kolkata';
  v_year INTEGER := EXTRACT(YEAR FROM v_ist)::INTEGER;
  v_month INTEGER := EXTRACT(MONTH FROM v_ist)::INTEGER;
  v_hosp_name TEXT;
BEGIN
  IF NOT (
    public.is_admin()
    OR COALESCE(auth.role(), '') = 'service_role'
    OR public.is_authorized_tenant_user(v_tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  ) THEN
    RAISE EXCEPTION 'Unauthorized tenant access.' USING ERRCODE = '42501';
  END IF;

  SELECT NULLIF(UPPER(REGEXP_REPLACE(COALESCE(hospital_name, ''), '[^A-Za-z]', '', 'g')), '')
  INTO v_hosp_name
  FROM public.reception_hospital_settings
  WHERE tenant_id = v_tenant_id;

  IF v_hosp_name IS NOT NULL AND length(v_hosp_name) >= 2 THEN
    v_prefix := LEFT(v_hosp_name, 2);
  END IF;

  IF v_month >= 4 THEN
    v_fy := LPAD((v_year % 100)::TEXT, 2, '0') || LPAD(((v_year + 1) % 100)::TEXT, 2, '0');
  ELSE
    v_fy := LPAD(((v_year - 1) % 100)::TEXT, 2, '0') || LPAD((v_year % 100)::TEXT, 2, '0');
  END IF;

  INSERT INTO public.reception_daily_counters (tenant_id, counter_type, counter_key, last_value, updated_at)
  VALUES (v_tenant_id, 'uhid', 'global', 1, now())
  ON CONFLICT (tenant_id, counter_type, counter_key)
  DO UPDATE SET
    last_value = public.reception_daily_counters.last_value + 1,
    updated_at = now()
  RETURNING last_value INTO v_next;

  RETURN v_prefix || v_fy || '/' || LPAD(v_next::TEXT, 6, '0');
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_reception_register_patient_and_visit(
  p_tenant_id TEXT,
  p_patient_name TEXT,
  p_gender TEXT,
  p_age INTEGER,
  p_age_unit TEXT DEFAULT 'Years',
  p_mobile_number TEXT DEFAULT NULL,
  p_address TEXT DEFAULT NULL,
  p_uhid TEXT DEFAULT NULL,
  p_op_type TEXT DEFAULT 'Registered',
  p_doctor_name TEXT DEFAULT NULL,
  p_visit_date DATE DEFAULT NULL,
  p_visit_time TEXT DEFAULT NULL,
  p_clinical_notes TEXT DEFAULT NULL,
  p_bp TEXT DEFAULT NULL,
  p_spo2 TEXT DEFAULT NULL,
  p_pulse TEXT DEFAULT NULL,
  p_physio BOOLEAN DEFAULT false,
  p_ift TEXT DEFAULT NULL,
  p_ift_traction TEXT DEFAULT NULL,
  p_ultrasound TEXT DEFAULT NULL,
  p_wax TEXT DEFAULT NULL,
  p_xray TEXT DEFAULT NULL,
  p_next_visit_date DATE DEFAULT NULL,
  p_created_by TEXT DEFAULT NULL
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant_id TEXT := TRIM(COALESCE(p_tenant_id, ''));
  v_name TEXT := TRIM(COALESCE(p_patient_name, ''));
  v_uhid TEXT := NULLIF(UPPER(TRIM(COALESCE(p_uhid, ''))), '');
  v_visit_date DATE := COALESCE(p_visit_date, (now() AT TIME ZONE 'Asia/Kolkata')::date);
  v_visit_time TEXT := COALESCE(NULLIF(TRIM(COALESCE(p_visit_time, '')), ''), to_char(now() AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM'));
  v_token INTEGER;
  v_patient public.reception_patients%ROWTYPE;
  v_visit public.reception_visits%ROWTYPE;
BEGIN
  IF NOT (
    public.is_admin()
    OR COALESCE(auth.role(), '') = 'service_role'
    OR public.is_authorized_tenant_user(v_tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  ) THEN
    RAISE EXCEPTION 'Unauthorized tenant access.' USING ERRCODE = '42501';
  END IF;

  IF v_name = '' THEN
    RETURN json_build_object('success', false, 'error', 'Patient Name is required.');
  END IF;

  IF v_uhid IS NULL THEN
    v_uhid := public.fn_reception_generate_uhid(v_tenant_id);
  ELSIF EXISTS (
    SELECT 1 FROM public.reception_patients
    WHERE tenant_id = v_tenant_id AND upper(trim(uhid)) = v_uhid
  ) THEN
    RETURN json_build_object('success', false, 'error', 'UHID already exists for this shop. Please generate a new UHID.');
  END IF;

  v_token := public.fn_reception_next_token(v_tenant_id, v_visit_date);

  INSERT INTO public.reception_patients (
    tenant_id, uhid, patient_name, gender, age, age_unit, mobile_number, address, created_by, created_at, updated_at
  )
  VALUES (
    v_tenant_id, v_uhid, v_name, p_gender, p_age, COALESCE(NULLIF(p_age_unit, ''), 'Years'),
    NULLIF(TRIM(COALESCE(p_mobile_number, '')), ''),
    NULLIF(TRIM(COALESCE(p_address, '')), ''),
    NULLIF(TRIM(COALESCE(p_created_by, '')), ''),
    now(), now()
  )
  RETURNING * INTO v_patient;

  INSERT INTO public.reception_visits (
    tenant_id, patient_id, token_number, visit_date, visit_time, op_type, doctor_name,
    clinical_notes, bp, spo2, pulse, physio, ift, ift_traction, ultrasound, wax, xray,
    next_visit_date, created_by, created_at, updated_at
  )
  VALUES (
    v_tenant_id, v_patient.id, v_token, v_visit_date, v_visit_time,
    COALESCE(NULLIF(p_op_type, ''), 'Registered'),
    NULLIF(TRIM(COALESCE(p_doctor_name, '')), ''),
    NULLIF(TRIM(COALESCE(p_clinical_notes, '')), ''),
    NULLIF(TRIM(COALESCE(p_bp, '')), ''),
    NULLIF(TRIM(COALESCE(p_spo2, '')), ''),
    NULLIF(TRIM(COALESCE(p_pulse, '')), ''),
    COALESCE(p_physio, false),
    NULLIF(TRIM(COALESCE(p_ift, '')), ''),
    NULLIF(TRIM(COALESCE(p_ift_traction, '')), ''),
    NULLIF(TRIM(COALESCE(p_ultrasound, '')), ''),
    NULLIF(TRIM(COALESCE(p_wax, '')), ''),
    NULLIF(TRIM(COALESCE(p_xray, '')), ''),
    p_next_visit_date,
    NULLIF(TRIM(COALESCE(p_created_by, '')), ''),
    now(), now()
  )
  RETURNING * INTO v_visit;

  RETURN json_build_object(
    'success', true,
    'patient', row_to_json(v_patient),
    'visit', row_to_json(v_visit)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_reception_create_visit(
  p_tenant_id TEXT,
  p_patient_id UUID,
  p_op_type TEXT DEFAULT 'Registered',
  p_doctor_name TEXT DEFAULT NULL,
  p_visit_date DATE DEFAULT NULL,
  p_visit_time TEXT DEFAULT NULL,
  p_clinical_notes TEXT DEFAULT NULL,
  p_bp TEXT DEFAULT NULL,
  p_spo2 TEXT DEFAULT NULL,
  p_pulse TEXT DEFAULT NULL,
  p_physio BOOLEAN DEFAULT false,
  p_ift TEXT DEFAULT NULL,
  p_ift_traction TEXT DEFAULT NULL,
  p_ultrasound TEXT DEFAULT NULL,
  p_wax TEXT DEFAULT NULL,
  p_xray TEXT DEFAULT NULL,
  p_next_visit_date DATE DEFAULT NULL,
  p_created_by TEXT DEFAULT NULL
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant_id TEXT := TRIM(COALESCE(p_tenant_id, ''));
  v_visit_date DATE := COALESCE(p_visit_date, (now() AT TIME ZONE 'Asia/Kolkata')::date);
  v_visit_time TEXT := COALESCE(NULLIF(TRIM(COALESCE(p_visit_time, '')), ''), to_char(now() AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM'));
  v_token INTEGER;
  v_patient_exists BOOLEAN := false;
  v_visit public.reception_visits%ROWTYPE;
BEGIN
  IF NOT (
    public.is_admin()
    OR COALESCE(auth.role(), '') = 'service_role'
    OR public.is_authorized_tenant_user(v_tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  ) THEN
    RAISE EXCEPTION 'Unauthorized tenant access.' USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.reception_patients
    WHERE id = p_patient_id AND tenant_id = v_tenant_id
  ) INTO v_patient_exists;

  IF NOT v_patient_exists THEN
    RETURN json_build_object('success', false, 'error', 'Patient record not found for this shop.');
  END IF;

  v_token := public.fn_reception_next_token(v_tenant_id, v_visit_date);

  INSERT INTO public.reception_visits (
    tenant_id, patient_id, token_number, visit_date, visit_time, op_type, doctor_name,
    clinical_notes, bp, spo2, pulse, physio, ift, ift_traction, ultrasound, wax, xray,
    next_visit_date, created_by, created_at, updated_at
  )
  VALUES (
    v_tenant_id, p_patient_id, v_token, v_visit_date, v_visit_time,
    COALESCE(NULLIF(p_op_type, ''), 'Registered'),
    NULLIF(TRIM(COALESCE(p_doctor_name, '')), ''),
    NULLIF(TRIM(COALESCE(p_clinical_notes, '')), ''),
    NULLIF(TRIM(COALESCE(p_bp, '')), ''),
    NULLIF(TRIM(COALESCE(p_spo2, '')), ''),
    NULLIF(TRIM(COALESCE(p_pulse, '')), ''),
    COALESCE(p_physio, false),
    NULLIF(TRIM(COALESCE(p_ift, '')), ''),
    NULLIF(TRIM(COALESCE(p_ift_traction, '')), ''),
    NULLIF(TRIM(COALESCE(p_ultrasound, '')), ''),
    NULLIF(TRIM(COALESCE(p_wax, '')), ''),
    NULLIF(TRIM(COALESCE(p_xray, '')), ''),
    p_next_visit_date,
    NULLIF(TRIM(COALESCE(p_created_by, '')), ''),
    now(), now()
  )
  RETURNING * INTO v_visit;

  RETURN json_build_object('success', true, 'visit', row_to_json(v_visit));
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_reception_get_patient_history(
  p_tenant_id TEXT,
  p_patient_id UUID
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant_id TEXT := TRIM(COALESCE(p_tenant_id, ''));
  v_patient public.reception_patients%ROWTYPE;
  v_visits JSON;
BEGIN
  IF NOT (
    public.is_admin()
    OR COALESCE(auth.role(), '') = 'service_role'
    OR public.is_authorized_tenant_user(v_tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  ) THEN
    RAISE EXCEPTION 'Unauthorized tenant access.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_patient
  FROM public.reception_patients
  WHERE id = p_patient_id AND tenant_id = v_tenant_id;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Patient not found.');
  END IF;

  SELECT COALESCE(json_agg(v ORDER BY v.visit_date DESC, v.created_at DESC), '[]'::json)
  INTO v_visits
  FROM public.reception_visits v
  WHERE v.patient_id = p_patient_id AND v.tenant_id = v_tenant_id;

  RETURN json_build_object(
    'success', true,
    'patient', row_to_json(v_patient),
    'visits', v_visits
  );
END;
$$;

-- Grants for RPCs
REVOKE ALL ON FUNCTION public.fn_reception_next_token(TEXT, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_reception_next_token(TEXT, DATE) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_reception_generate_uhid(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_reception_generate_uhid(TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_reception_register_patient_and_visit(TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_reception_register_patient_and_visit(TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_reception_create_visit(TEXT, UUID, TEXT, TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_reception_create_visit(TEXT, UUID, TEXT, TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_reception_get_patient_history(TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_reception_get_patient_history(TEXT, UUID) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
