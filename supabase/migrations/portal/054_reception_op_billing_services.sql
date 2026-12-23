-- ==============================================================================
-- MIGRATION 054: Reception Desk OP Billing, Additional Services & Invoices
-- Location: supabase/migrations/portal/054_reception_op_billing_services.sql
-- Depends On: 051_reception_desk_module.sql, 052_reception_doctors_management.sql
--
-- PURPOSE:
--   1. Add op_fee to public.reception_visits.
--   2. Allow 'invoice' in public.reception_daily_counters.counter_type.
--   3. Create tenant-isolated tables:
--      - public.reception_services (Sugar Test, ECG, custom services)
--      - public.reception_invoices (OP + Additional Services + Payment summary)
--      - public.reception_invoice_items (Historical line items & prices)
--      - public.reception_payments (Payment audit trail traceable to invoice)
--   4. Create concurrency-safe, idempotent SECURITY DEFINER RPCs:
--      - public.fn_reception_seed_default_services(p_tenant_id)
--      - public.fn_reception_next_invoice_no(p_tenant_id, p_invoice_date)
--      - public.fn_reception_register_with_billing(...)
--      - public.fn_reception_create_service_invoice(...)
--   5. Enforce least-privilege RLS using public.is_authorized_tenant_user().
--   6. DO NOT EXECUTE automatically against Production without approval.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Extend reception_visits with op_fee
-- ------------------------------------------------------------------------------
ALTER TABLE public.reception_visits
  ADD COLUMN IF NOT EXISTS op_fee NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (op_fee >= 0);

-- ------------------------------------------------------------------------------
-- 2. Extend reception_daily_counters to support 'invoice'
-- ------------------------------------------------------------------------------
ALTER TABLE public.reception_daily_counters
  DROP CONSTRAINT IF EXISTS reception_daily_counters_counter_type_check;

ALTER TABLE public.reception_daily_counters
  ADD CONSTRAINT reception_daily_counters_counter_type_check
  CHECK (counter_type IN ('uhid', 'token', 'invoice'));

-- ------------------------------------------------------------------------------
-- 3. Service Master Table (Sugar Test, ECG, Custom Services)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.reception_services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  service_name TEXT NOT NULL CHECK (length(trim(service_name)) >= 2),
  description TEXT,
  default_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (default_amount >= 0),
  allow_amount_edit BOOLEAN NOT NULL DEFAULT true,
  service_category TEXT NOT NULL DEFAULT 'general'
    CHECK (service_category IN ('sugar_test', 'ecg', 'general')),
  active BOOLEAN NOT NULL DEFAULT true,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_reception_services_tenant_name
  ON public.reception_services (tenant_id, lower(trim(service_name)));

CREATE INDEX IF NOT EXISTS idx_reception_services_tenant_active
  ON public.reception_services (tenant_id, active, service_name);

-- ------------------------------------------------------------------------------
-- 4. Reception Invoices Table
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.reception_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  invoice_number TEXT NOT NULL,
  invoice_date DATE NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata')::date),
  invoice_type TEXT NOT NULL DEFAULT 'combined'
    CHECK (invoice_type IN ('op_only', 'services_only', 'combined')),
  patient_id UUID NOT NULL REFERENCES public.reception_patients(id) ON DELETE RESTRICT,
  visit_id UUID REFERENCES public.reception_visits(id) ON DELETE RESTRICT,
  doctor_name TEXT,
  token_number INTEGER,
  op_fee NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (op_fee >= 0),
  services_total NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (services_total >= 0),
  total_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  payment_mode TEXT NOT NULL DEFAULT 'Cash'
    CHECK (payment_mode IN ('Cash', 'Online', 'Split')),
  cash_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (cash_amount >= 0),
  online_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (online_amount >= 0),
  paid_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  balance_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (balance_amount >= 0),
  payment_status TEXT NOT NULL DEFAULT 'Unpaid'
    CHECK (payment_status IN ('Paid', 'Partially Paid', 'Unpaid')),
  transaction_ref TEXT,
  idempotency_key TEXT,
  notes TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_reception_invoices_tenant_number UNIQUE (tenant_id, invoice_number)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_reception_invoices_tenant_idempotency
  ON public.reception_invoices (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_reception_invoices_tenant_date
  ON public.reception_invoices (tenant_id, invoice_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_reception_invoices_patient
  ON public.reception_invoices (patient_id, invoice_date DESC);

CREATE INDEX IF NOT EXISTS idx_reception_invoices_visit
  ON public.reception_invoices (visit_id);

-- ------------------------------------------------------------------------------
-- 5. Reception Invoice Items (Preserves Historical Service Prices)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.reception_invoice_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  invoice_id UUID NOT NULL REFERENCES public.reception_invoices(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL CHECK (item_type IN ('op_consultation', 'additional_service')),
  service_id UUID REFERENCES public.reception_services(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  service_category TEXT NOT NULL DEFAULT 'general'
    CHECK (service_category IN ('op_consultation', 'sugar_test', 'ecg', 'general')),
  unit_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (unit_amount >= 0),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  line_total NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (line_total >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reception_invoice_items_invoice
  ON public.reception_invoice_items (invoice_id);

CREATE INDEX IF NOT EXISTS idx_reception_invoice_items_tenant
  ON public.reception_invoice_items (tenant_id, created_at DESC);

-- ------------------------------------------------------------------------------
-- 6. Reception Payments Audit Trail
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.reception_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  invoice_id UUID NOT NULL REFERENCES public.reception_invoices(id) ON DELETE CASCADE,
  payment_mode TEXT NOT NULL CHECK (payment_mode IN ('Cash', 'Online', 'Split')),
  cash_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (cash_amount >= 0),
  online_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (online_amount >= 0),
  total_paid NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (total_paid >= 0),
  transaction_ref TEXT,
  payment_date TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reception_payments_invoice
  ON public.reception_payments (invoice_id);

CREATE INDEX IF NOT EXISTS idx_reception_payments_tenant_date
  ON public.reception_payments (tenant_id, payment_date DESC);

-- ------------------------------------------------------------------------------
-- 7. Least-Privilege Grants & RLS
-- ------------------------------------------------------------------------------
REVOKE ALL ON TABLE public.reception_services FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.reception_invoices FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.reception_invoice_items FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.reception_payments FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.reception_services TO authenticated;
GRANT SELECT, INSERT ON TABLE public.reception_invoices TO authenticated;
GRANT SELECT, INSERT ON TABLE public.reception_invoice_items TO authenticated;
GRANT SELECT, INSERT ON TABLE public.reception_payments TO authenticated;

GRANT ALL ON TABLE public.reception_services TO service_role;
GRANT ALL ON TABLE public.reception_invoices TO service_role;
GRANT ALL ON TABLE public.reception_invoice_items TO service_role;
GRANT ALL ON TABLE public.reception_payments TO service_role;

ALTER TABLE public.reception_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reception_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reception_invoice_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reception_payments ENABLE ROW LEVEL SECURITY;

-- Services: All active shop staff can view & add; Admin/Manager can edit/delete
DROP POLICY IF EXISTS "reception_services_select" ON public.reception_services;
CREATE POLICY "reception_services_select"
  ON public.reception_services
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  );

DROP POLICY IF EXISTS "reception_services_insert" ON public.reception_services;
CREATE POLICY "reception_services_insert"
  ON public.reception_services
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  );

DROP POLICY IF EXISTS "reception_services_update" ON public.reception_services;
CREATE POLICY "reception_services_update"
  ON public.reception_services
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager'])
  )
  WITH CHECK (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager'])
  );

DROP POLICY IF EXISTS "reception_services_delete" ON public.reception_services;
CREATE POLICY "reception_services_delete"
  ON public.reception_services
  FOR DELETE TO authenticated
  USING (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager'])
  );

-- Invoices, Items, Payments: Active shop staff can view & insert
DROP POLICY IF EXISTS "reception_invoices_select" ON public.reception_invoices;
CREATE POLICY "reception_invoices_select"
  ON public.reception_invoices
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  );

DROP POLICY IF EXISTS "reception_invoices_write" ON public.reception_invoices;
CREATE POLICY "reception_invoices_write"
  ON public.reception_invoices
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  );

DROP POLICY IF EXISTS "reception_invoice_items_select" ON public.reception_invoice_items;
CREATE POLICY "reception_invoice_items_select"
  ON public.reception_invoice_items
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  );

DROP POLICY IF EXISTS "reception_invoice_items_insert" ON public.reception_invoice_items;
CREATE POLICY "reception_invoice_items_insert"
  ON public.reception_invoice_items
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  );

DROP POLICY IF EXISTS "reception_payments_select" ON public.reception_payments;
CREATE POLICY "reception_payments_select"
  ON public.reception_payments
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  );

DROP POLICY IF EXISTS "reception_payments_insert" ON public.reception_payments;
CREATE POLICY "reception_payments_insert"
  ON public.reception_payments
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR public.is_authorized_tenant_user(tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  );

-- ------------------------------------------------------------------------------
-- 8. Seed Default Services (Sugar Test, ECG)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_reception_seed_default_services(
  p_tenant_id TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant_id TEXT := TRIM(COALESCE(p_tenant_id, ''));
BEGIN
  IF NOT (
    public.is_admin()
    OR COALESCE(auth.role(), '') = 'service_role'
    OR public.is_authorized_tenant_user(v_tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  ) THEN
    RAISE EXCEPTION 'Unauthorized tenant access.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.reception_services (
    tenant_id, service_name, description, default_amount, allow_amount_edit, service_category, active, created_by
  )
  VALUES
    (v_tenant_id, 'Sugar Test', 'Random / Fasting blood sugar test', 100, true, 'sugar_test', true, 'System'),
    (v_tenant_id, 'ECG', '12-lead Electrocardiogram', 200, true, 'ecg', true, 'System'),
    (v_tenant_id, 'Blood Test', 'Routine blood panel', 0, true, 'general', true, 'System'),
    (v_tenant_id, 'BP Check', 'Blood pressure monitoring', 0, true, 'general', true, 'System'),
    (v_tenant_id, 'SpO2 Check', 'Pulse oximetry oxygen saturation check', 0, true, 'general', true, 'System')
  ON CONFLICT (tenant_id, lower(trim(service_name))) DO NOTHING;
END;
$$;

-- ------------------------------------------------------------------------------
-- 9. Concurrency-Safe Invoice Number Generator
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_reception_next_invoice_no(
  p_tenant_id TEXT,
  p_invoice_date DATE DEFAULT NULL
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant_id TEXT := TRIM(COALESCE(p_tenant_id, ''));
  v_date DATE := COALESCE(p_invoice_date, (now() AT TIME ZONE 'Asia/Kolkata')::date);
  v_date_key TEXT := to_char(v_date, 'YYYY-MM-DD');
  v_compact TEXT := to_char(v_date, 'YYMMDD');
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
  VALUES (v_tenant_id, 'invoice', v_date_key, 1, now())
  ON CONFLICT (tenant_id, counter_type, counter_key)
  DO UPDATE SET
    last_value = public.reception_daily_counters.last_value + 1,
    updated_at = now()
  RETURNING last_value INTO v_next;

  RETURN 'OPINV-' || v_compact || '-' || LPAD(v_next::TEXT, 4, '0');
END;
$$;

-- ------------------------------------------------------------------------------
-- 10. Atomic OP Registration + Billing + Invoice + Payment RPC
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_reception_register_with_billing(
  p_tenant_id TEXT,
  p_patient_id UUID DEFAULT NULL,
  p_patient_name TEXT DEFAULT NULL,
  p_gender TEXT DEFAULT 'Male',
  p_age INTEGER DEFAULT 0,
  p_age_unit TEXT DEFAULT 'Years',
  p_mobile_number TEXT DEFAULT NULL,
  p_address TEXT DEFAULT NULL,
  p_uhid TEXT DEFAULT NULL,
  p_op_type TEXT DEFAULT 'Registered',
  p_doctor_id UUID DEFAULT NULL,
  p_doctor_name TEXT DEFAULT NULL,
  p_visit_date DATE DEFAULT NULL,
  p_visit_time TEXT DEFAULT NULL,
  p_op_fee NUMERIC DEFAULT 0,
  p_services JSONB DEFAULT '[]'::jsonb,
  p_payment_mode TEXT DEFAULT 'Cash',
  p_cash_amount NUMERIC DEFAULT 0,
  p_online_amount NUMERIC DEFAULT 0,
  p_transaction_ref TEXT DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL,
  p_clinical_notes TEXT DEFAULT NULL,
  p_bp TEXT DEFAULT NULL,
  p_spo2 TEXT DEFAULT NULL,
  p_pulse TEXT DEFAULT NULL,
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
  v_op_fee NUMERIC(10, 2) := ROUND(GREATEST(COALESCE(p_op_fee, 0), 0)::numeric, 2);
  v_services_total NUMERIC(10, 2) := 0;
  v_total_amount NUMERIC(10, 2) := 0;
  v_cash_amount NUMERIC(10, 2) := ROUND(GREATEST(COALESCE(p_cash_amount, 0), 0)::numeric, 2);
  v_online_amount NUMERIC(10, 2) := ROUND(GREATEST(COALESCE(p_online_amount, 0), 0)::numeric, 2);
  v_paid_amount NUMERIC(10, 2) := 0;
  v_balance_amount NUMERIC(10, 2) := 0;
  v_payment_mode TEXT := COALESCE(NULLIF(TRIM(p_payment_mode), ''), 'Cash');
  v_payment_status TEXT := 'Unpaid';
  v_invoice_type TEXT := 'op_only';
  v_invoice_no TEXT;
  v_token INTEGER;
  v_doc RECORD;
  v_patient public.reception_patients%ROWTYPE;
  v_visit public.reception_visits%ROWTYPE;
  v_invoice public.reception_invoices%ROWTYPE;
  v_existing_inv public.reception_invoices%ROWTYPE;
  v_item JSONB;
  v_item_amt NUMERIC(10, 2);
  v_item_qty INTEGER;
  v_item_cat TEXT;
  v_idemp TEXT := NULLIF(TRIM(COALESCE(p_idempotency_key, '')), '');
BEGIN
  IF NOT (
    public.is_admin()
    OR COALESCE(auth.role(), '') = 'service_role'
    OR public.is_authorized_tenant_user(v_tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  ) THEN
    RAISE EXCEPTION 'Unauthorized tenant access.' USING ERRCODE = '42501';
  END IF;

  -- Idempotency guard: prevent duplicate invoice/visit on double click
  IF v_idemp IS NOT NULL THEN
    SELECT * INTO v_existing_inv
    FROM public.reception_invoices
    WHERE tenant_id = v_tenant_id AND idempotency_key = v_idemp
    LIMIT 1;

    IF FOUND THEN
      SELECT * INTO v_patient FROM public.reception_patients WHERE id = v_existing_inv.patient_id;
      SELECT * INTO v_visit FROM public.reception_visits WHERE id = v_existing_inv.visit_id;
      RETURN json_build_object(
        'success', true,
        'duplicate_prevented', true,
        'patient', row_to_json(v_patient),
        'visit', row_to_json(v_visit),
        'invoice', row_to_json(v_existing_inv)
      );
    END IF;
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

  -- Compute and validate payment amounts BEFORE inserting patient or visit
  IF p_services IS NOT NULL AND jsonb_typeof(p_services) = 'array' THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_services)
    LOOP
      v_item_qty := GREATEST(COALESCE((v_item->>'quantity')::INTEGER, 1), 1);
      v_item_amt := ROUND(GREATEST(COALESCE((v_item->>'amount')::NUMERIC, 0), 0), 2);
      v_services_total := v_services_total + (v_item_amt * v_item_qty);
    END LOOP;
  END IF;

  v_total_amount := v_op_fee + v_services_total;
  IF v_services_total > 0 OR (p_services IS NOT NULL AND jsonb_array_length(p_services) > 0) THEN
    v_invoice_type := 'combined';
  ELSE
    v_invoice_type := 'op_only';
  END IF;

  IF v_payment_mode NOT IN ('Cash', 'Online', 'Split') THEN
    RETURN json_build_object('success', false, 'error', 'Invalid payment mode.');
  END IF;

  IF v_payment_mode = 'Cash' THEN
    v_online_amount := 0;
  ELSIF v_payment_mode = 'Online' THEN
    v_cash_amount := 0;
  END IF;

  v_paid_amount := v_cash_amount + v_online_amount;
  IF v_paid_amount > v_total_amount THEN
    RETURN json_build_object('success', false, 'error', 'Paid amount cannot exceed total bill amount.');
  END IF;

  -- Reuse existing patient or create a new patient
  IF p_patient_id IS NOT NULL THEN
    SELECT * INTO v_patient
    FROM public.reception_patients
    WHERE id = p_patient_id AND tenant_id = v_tenant_id;

    IF NOT FOUND THEN
      RETURN json_build_object('success', false, 'error', 'Patient record not found for this shop.');
    END IF;
  ELSE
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
  END IF;

  -- Daily token generation (starts from 1 every new date)
  v_token := public.fn_reception_next_token(v_tenant_id, v_visit_date);

  INSERT INTO public.reception_visits (
    tenant_id, patient_id, token_number, visit_date, visit_time, op_type, doctor_id, doctor_name,
    op_fee, clinical_notes, bp, spo2, pulse, next_visit_date, created_by, created_at, updated_at
  )
  VALUES (
    v_tenant_id, v_patient.id, v_token, v_visit_date, v_visit_time,
    COALESCE(NULLIF(p_op_type, ''), 'Registered'),
    p_doctor_id, v_doctor_name, v_op_fee,
    NULLIF(TRIM(COALESCE(p_clinical_notes, '')), ''),
    NULLIF(TRIM(COALESCE(p_bp, '')), ''),
    NULLIF(TRIM(COALESCE(p_spo2, '')), ''),
    NULLIF(TRIM(COALESCE(p_pulse, '')), ''),
    p_next_visit_date,
    NULLIF(TRIM(COALESCE(p_created_by, '')), ''),
    now(), now()
  )
  RETURNING * INTO v_visit;

  v_balance_amount := GREATEST(v_total_amount - v_paid_amount, 0);
  IF v_total_amount = 0 AND v_paid_amount = 0 THEN
    v_payment_status := 'Paid';
  ELSIF v_paid_amount >= v_total_amount THEN
    v_payment_status := 'Paid';
  ELSIF v_paid_amount > 0 THEN
    v_payment_status := 'Partially Paid';
  ELSE
    v_payment_status := 'Unpaid';
  END IF;

  v_invoice_no := public.fn_reception_next_invoice_no(v_tenant_id, v_visit_date);

  INSERT INTO public.reception_invoices (
    tenant_id, invoice_number, invoice_date, invoice_type, patient_id, visit_id,
    doctor_name, token_number, op_fee, services_total, total_amount,
    payment_mode, cash_amount, online_amount, paid_amount, balance_amount,
    payment_status, transaction_ref, idempotency_key, created_by, created_at, updated_at
  )
  VALUES (
    v_tenant_id, v_invoice_no, v_visit_date, v_invoice_type, v_patient.id, v_visit.id,
    v_doctor_name, v_token, v_op_fee, v_services_total, v_total_amount,
    v_payment_mode, v_cash_amount, v_online_amount, v_paid_amount, v_balance_amount,
    v_payment_status, NULLIF(TRIM(COALESCE(p_transaction_ref, '')), ''), v_idemp,
    NULLIF(TRIM(COALESCE(p_created_by, '')), ''), now(), now()
  )
  RETURNING * INTO v_invoice;

  -- Insert OP Consultation Fee line item if > 0
  IF v_op_fee > 0 THEN
    INSERT INTO public.reception_invoice_items (
      tenant_id, invoice_id, item_type, service_id, item_name, service_category, unit_amount, quantity, line_total
    )
    VALUES (
      v_tenant_id, v_invoice.id, 'op_consultation', NULL, 'OP Consultation', 'op_consultation', v_op_fee, 1, v_op_fee
    );
  END IF;

  -- Insert Additional Services line items
  IF p_services IS NOT NULL AND jsonb_typeof(p_services) = 'array' THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_services)
    LOOP
      v_item_qty := GREATEST(COALESCE((v_item->>'quantity')::INTEGER, 1), 1);
      v_item_amt := ROUND(GREATEST(COALESCE((v_item->>'amount')::NUMERIC, 0), 0), 2);
      v_item_cat := COALESCE(NULLIF(TRIM(v_item->>'service_category'), ''), 'general');
      IF v_item_cat NOT IN ('sugar_test', 'ecg', 'general') THEN
        v_item_cat := 'general';
      END IF;

      INSERT INTO public.reception_invoice_items (
        tenant_id, invoice_id, item_type, service_id, item_name, service_category, unit_amount, quantity, line_total
      )
      VALUES (
        v_tenant_id,
        v_invoice.id,
        'additional_service',
        NULLIF(TRIM(COALESCE(v_item->>'service_id', '')), '')::UUID,
        COALESCE(NULLIF(TRIM(v_item->>'service_name'), ''), 'Additional Service'),
        v_item_cat,
        v_item_amt,
        v_item_qty,
        v_item_amt * v_item_qty
      );
    END LOOP;
  END IF;

  -- Insert Payment record if paid_amount > 0
  IF v_paid_amount > 0 THEN
    INSERT INTO public.reception_payments (
      tenant_id, invoice_id, payment_mode, cash_amount, online_amount, total_paid, transaction_ref, created_by
    )
    VALUES (
      v_tenant_id, v_invoice.id, v_payment_mode, v_cash_amount, v_online_amount, v_paid_amount,
      NULLIF(TRIM(COALESCE(p_transaction_ref, '')), ''), NULLIF(TRIM(COALESCE(p_created_by, '')), '')
    );
  END IF;

  RETURN json_build_object(
    'success', true,
    'patient', row_to_json(v_patient),
    'visit', row_to_json(v_visit),
    'invoice', row_to_json(v_invoice)
  );
END;
$$;

-- ------------------------------------------------------------------------------
-- 11. Atomic Additional Services Invoice RPC (No OP Visit / No Token Change)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_reception_create_service_invoice(
  p_tenant_id TEXT,
  p_patient_id UUID,
  p_invoice_date DATE DEFAULT NULL,
  p_services JSONB DEFAULT '[]'::jsonb,
  p_payment_mode TEXT DEFAULT 'Cash',
  p_cash_amount NUMERIC DEFAULT 0,
  p_online_amount NUMERIC DEFAULT 0,
  p_transaction_ref TEXT DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_created_by TEXT DEFAULT NULL
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant_id TEXT := TRIM(COALESCE(p_tenant_id, ''));
  v_date DATE := COALESCE(p_invoice_date, (now() AT TIME ZONE 'Asia/Kolkata')::date);
  v_services_total NUMERIC(10, 2) := 0;
  v_cash_amount NUMERIC(10, 2) := ROUND(GREATEST(COALESCE(p_cash_amount, 0), 0)::numeric, 2);
  v_online_amount NUMERIC(10, 2) := ROUND(GREATEST(COALESCE(p_online_amount, 0), 0)::numeric, 2);
  v_paid_amount NUMERIC(10, 2) := 0;
  v_balance_amount NUMERIC(10, 2) := 0;
  v_payment_mode TEXT := COALESCE(NULLIF(TRIM(p_payment_mode), ''), 'Cash');
  v_payment_status TEXT := 'Unpaid';
  v_invoice_no TEXT;
  v_patient public.reception_patients%ROWTYPE;
  v_invoice public.reception_invoices%ROWTYPE;
  v_existing_inv public.reception_invoices%ROWTYPE;
  v_item JSONB;
  v_item_amt NUMERIC(10, 2);
  v_item_qty INTEGER;
  v_item_cat TEXT;
  v_idemp TEXT := NULLIF(TRIM(COALESCE(p_idempotency_key, '')), '');
BEGIN
  IF NOT (
    public.is_admin()
    OR COALESCE(auth.role(), '') = 'service_role'
    OR public.is_authorized_tenant_user(v_tenant_id, ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier'])
  ) THEN
    RAISE EXCEPTION 'Unauthorized tenant access.' USING ERRCODE = '42501';
  END IF;

  IF v_idemp IS NOT NULL THEN
    SELECT * INTO v_existing_inv
    FROM public.reception_invoices
    WHERE tenant_id = v_tenant_id AND idempotency_key = v_idemp
    LIMIT 1;

    IF FOUND THEN
      RETURN json_build_object(
        'success', true,
        'duplicate_prevented', true,
        'invoice', row_to_json(v_existing_inv)
      );
    END IF;
  END IF;

  SELECT * INTO v_patient
  FROM public.reception_patients
  WHERE id = p_patient_id AND tenant_id = v_tenant_id;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Patient record not found for this shop.');
  END IF;

  IF p_services IS NULL OR jsonb_typeof(p_services) <> 'array' OR jsonb_array_length(p_services) = 0 THEN
    RETURN json_build_object('success', false, 'error', 'Select at least one additional service.');
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_services)
  LOOP
    v_item_qty := GREATEST(COALESCE((v_item->>'quantity')::INTEGER, 1), 1);
    v_item_amt := ROUND(GREATEST(COALESCE((v_item->>'amount')::NUMERIC, 0), 0), 2);
    v_services_total := v_services_total + (v_item_amt * v_item_qty);
  END LOOP;

  IF v_payment_mode NOT IN ('Cash', 'Online', 'Split') THEN
    RETURN json_build_object('success', false, 'error', 'Invalid payment mode.');
  END IF;

  IF v_payment_mode = 'Cash' THEN
    v_online_amount := 0;
  ELSIF v_payment_mode = 'Online' THEN
    v_cash_amount := 0;
  END IF;

  v_paid_amount := v_cash_amount + v_online_amount;
  IF v_paid_amount > v_services_total THEN
    RETURN json_build_object('success', false, 'error', 'Paid amount cannot exceed total bill amount.');
  END IF;

  v_balance_amount := GREATEST(v_services_total - v_paid_amount, 0);
  IF v_services_total = 0 OR v_paid_amount >= v_services_total THEN
    v_payment_status := 'Paid';
  ELSIF v_paid_amount > 0 THEN
    v_payment_status := 'Partially Paid';
  ELSE
    v_payment_status := 'Unpaid';
  END IF;

  v_invoice_no := public.fn_reception_next_invoice_no(v_tenant_id, v_date);

  INSERT INTO public.reception_invoices (
    tenant_id, invoice_number, invoice_date, invoice_type, patient_id, visit_id,
    doctor_name, token_number, op_fee, services_total, total_amount,
    payment_mode, cash_amount, online_amount, paid_amount, balance_amount,
    payment_status, transaction_ref, idempotency_key, notes, created_by, created_at, updated_at
  )
  VALUES (
    v_tenant_id, v_invoice_no, v_date, 'services_only', v_patient.id, NULL,
    NULL, NULL, 0, v_services_total, v_services_total,
    v_payment_mode, v_cash_amount, v_online_amount, v_paid_amount, v_balance_amount,
    v_payment_status, NULLIF(TRIM(COALESCE(p_transaction_ref, '')), ''), v_idemp,
    NULLIF(TRIM(COALESCE(p_notes, '')), ''), NULLIF(TRIM(COALESCE(p_created_by, '')), ''), now(), now()
  )
  RETURNING * INTO v_invoice;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_services)
  LOOP
    v_item_qty := GREATEST(COALESCE((v_item->>'quantity')::INTEGER, 1), 1);
    v_item_amt := ROUND(GREATEST(COALESCE((v_item->>'amount')::NUMERIC, 0), 0), 2);
    v_item_cat := COALESCE(NULLIF(TRIM(v_item->>'service_category'), ''), 'general');
    IF v_item_cat NOT IN ('sugar_test', 'ecg', 'general') THEN
      v_item_cat := 'general';
    END IF;

    INSERT INTO public.reception_invoice_items (
      tenant_id, invoice_id, item_type, service_id, item_name, service_category, unit_amount, quantity, line_total
    )
    VALUES (
      v_tenant_id,
      v_invoice.id,
      'additional_service',
      NULLIF(TRIM(COALESCE(v_item->>'service_id', '')), '')::UUID,
      COALESCE(NULLIF(TRIM(v_item->>'service_name'), ''), 'Additional Service'),
      v_item_cat,
      v_item_amt,
      v_item_qty,
      v_item_amt * v_item_qty
    );
  END LOOP;

  IF v_paid_amount > 0 THEN
    INSERT INTO public.reception_payments (
      tenant_id, invoice_id, payment_mode, cash_amount, online_amount, total_paid, transaction_ref, created_by
    )
    VALUES (
      v_tenant_id, v_invoice.id, v_payment_mode, v_cash_amount, v_online_amount, v_paid_amount,
      NULLIF(TRIM(COALESCE(p_transaction_ref, '')), ''), NULLIF(TRIM(COALESCE(p_created_by, '')), '')
    );
  END IF;

  RETURN json_build_object(
    'success', true,
    'invoice', row_to_json(v_invoice)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_reception_seed_default_services(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_reception_seed_default_services(TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_reception_next_invoice_no(TEXT, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_reception_next_invoice_no(TEXT, DATE) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_reception_register_with_billing(
  TEXT, UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT,
  DATE, TEXT, NUMERIC, JSONB, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, TEXT,
  TEXT, TEXT, TEXT, DATE, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_reception_register_with_billing(
  TEXT, UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT,
  DATE, TEXT, NUMERIC, JSONB, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, TEXT,
  TEXT, TEXT, TEXT, DATE, TEXT
) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_reception_create_service_invoice(
  TEXT, UUID, DATE, JSONB, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_reception_create_service_invoice(
  TEXT, UUID, DATE, JSONB, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT
) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
