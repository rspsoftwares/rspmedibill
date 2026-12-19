-- ==============================================================================
-- MIGRATION 052: Reception Doctors Management & Doctor-Visit Integration
-- Location: supabase/migrations/portal/052_reception_doctors_management.sql
-- Depends On: 051_reception_desk_module.sql
--
-- PURPOSE:
--   1. Create public.reception_doctors (tenant-isolated doctor master).
--   2. Add doctor_id UUID (ON DELETE SET NULL) to public.reception_visits so
--      existing visit history always preserves doctor_name snapshots.
--   3. Replace fn_reception_register_patient_and_visit & fn_reception_create_visit
--      cleanly (dropping prior signatures first to prevent function overloading)
--      with p_doctor_id UUID DEFAULT NULL support.
--   4. Enforce strict tenant-isolated RLS and reload PostgREST schema cache.
--   5. DO NOT EXECUTE automatically against Production without approval.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Reception Doctors Table
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.reception_doctors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  doctor_name TEXT NOT NULL CHECK (length(trim(doctor_name)) >= 2),
  qualification TEXT,
  specialization TEXT,
  mobile_number TEXT,
  consultation_details TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reception_doctors_tenant_active
  ON public.reception_doctors (tenant_id, active, doctor_name);

-- ------------------------------------------------------------------------------
-- 2. Link reception_visits.doctor_id -> reception_doctors(id)
-- ------------------------------------------------------------------------------
ALTER TABLE public.reception_visits
  ADD COLUMN IF NOT EXISTS doctor_id UUID REFERENCES public.reception_doctors(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_reception_visits_doctor
  ON public.reception_visits (tenant_id, doctor_id);

-- ------------------------------------------------------------------------------
-- 3. Least-Privilege Grants & RLS on public.reception_doctors
-- ------------------------------------------------------------------------------
REVOKE ALL ON TABLE public.reception_doctors FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.reception_doctors TO authenticated;
GRANT ALL ON TABLE public.reception_doctors TO service_role;

ALTER TABLE public.reception_doctors ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "reception_doctors_select" ON public.reception_doctors;
CREATE POLICY "reception_doctors_select"
  ON public.reception_doctors
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  );

DROP POLICY IF EXISTS "reception_doctors_write" ON public.reception_doctors;
CREATE POLICY "reception_doctors_write"
  ON public.reception_doctors
  FOR ALL TO authenticated
  USING (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager'])
  )
  WITH CHECK (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager'])
  );

-- ------------------------------------------------------------------------------
-- 4. Drop Old RPC Signatures to Prevent PostgREST Ambiguous Overloading
-- ------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.fn_reception_register_patient_and_visit(
  TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT,
  TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT
);

DROP FUNCTION IF EXISTS public.fn_reception_create_visit(
  TEXT, UUID, TEXT, TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT,
  BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT
);

-- ------------------------------------------------------------------------------
-- 5. Recreate fn_reception_register_patient_and_visit with p_doctor_id
-- ------------------------------------------------------------------------------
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
  p_doctor_id UUID DEFAULT NULL,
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
  v_doctor_name TEXT := NULLIF(TRIM(COALESCE(p_doctor_name, '')), '');
  v_doc RECORD;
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

  IF p_doctor_id IS NOT NULL THEN
    SELECT id, doctor_name, active INTO v_doc
    FROM public.reception_doctors
    WHERE id = p_doctor_id AND tenant_id = v_tenant_id;

    IF NOT FOUND THEN
      RETURN json_build_object('success', false, 'error', 'Selected doctor not found for this shop.');
    END IF;
    IF NOT COALESCE(v_doc.active, false) THEN
      RETURN json_build_object('success', false, 'error', 'Selected doctor is inactive and cannot accept new registrations.');
    END IF;
    v_doctor_name := v_doc.doctor_name;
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
    tenant_id, patient_id, token_number, visit_date, visit_time, op_type, doctor_id, doctor_name,
    clinical_notes, bp, spo2, pulse, physio, ift, ift_traction, ultrasound, wax, xray,
    next_visit_date, created_by, created_at, updated_at
  )
  VALUES (
    v_tenant_id, v_patient.id, v_token, v_visit_date, v_visit_time,
    COALESCE(NULLIF(p_op_type, ''), 'Registered'),
    p_doctor_id, v_doctor_name,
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

-- ------------------------------------------------------------------------------
-- 6. Recreate fn_reception_create_visit with p_doctor_id
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_reception_create_visit(
  p_tenant_id TEXT,
  p_patient_id UUID,
  p_op_type TEXT DEFAULT 'Registered',
  p_doctor_id UUID DEFAULT NULL,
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
  v_doctor_name TEXT := NULLIF(TRIM(COALESCE(p_doctor_name, '')), '');
  v_doc RECORD;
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

  IF p_doctor_id IS NOT NULL THEN
    SELECT id, doctor_name, active INTO v_doc
    FROM public.reception_doctors
    WHERE id = p_doctor_id AND tenant_id = v_tenant_id;

    IF NOT FOUND THEN
      RETURN json_build_object('success', false, 'error', 'Selected doctor not found for this shop.');
    END IF;
    IF NOT COALESCE(v_doc.active, false) THEN
      RETURN json_build_object('success', false, 'error', 'Selected doctor is inactive.');
    END IF;
    v_doctor_name := v_doc.doctor_name;
  END IF;

  v_token := public.fn_reception_next_token(v_tenant_id, v_visit_date);

  INSERT INTO public.reception_visits (
    tenant_id, patient_id, token_number, visit_date, visit_time, op_type, doctor_id, doctor_name,
    clinical_notes, bp, spo2, pulse, physio, ift, ift_traction, ultrasound, wax, xray,
    next_visit_date, created_by, created_at, updated_at
  )
  VALUES (
    v_tenant_id, p_patient_id, v_token, v_visit_date, v_visit_time,
    COALESCE(NULLIF(p_op_type, ''), 'Registered'),
    p_doctor_id, v_doctor_name,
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

REVOKE ALL ON FUNCTION public.fn_reception_register_patient_and_visit(TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_reception_register_patient_and_visit(TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_reception_create_visit(TEXT, UUID, TEXT, UUID, TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_reception_create_visit(TEXT, UUID, TEXT, UUID, TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
