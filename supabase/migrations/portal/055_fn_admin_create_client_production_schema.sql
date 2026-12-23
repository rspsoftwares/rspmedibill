-- Forward-only replacement for fn_admin_create_client_with_edition.
-- Uses only verified public.tenants columns and preserves the 039 signature/return contract.
-- Supplier tenants remain linked through clients plus supplier_companies; existing
-- Retailer tenant IDs are never updated or repurposed by this function.
BEGIN;

CREATE OR REPLACE FUNCTION public.fn_admin_create_client_with_edition(
  p_tenant_id          TEXT,
  p_business_type_id   TEXT,
  p_product_edition_id TEXT,
  p_plan_id            TEXT,
  p_shop_name          TEXT,
  p_owner_name         TEXT,
  p_phone              TEXT,
  p_email              TEXT DEFAULT NULL,
  p_contact_person     TEXT DEFAULT NULL,
  p_address            TEXT DEFAULT NULL,
  p_city               TEXT DEFAULT NULL,
  p_district           TEXT DEFAULT NULL,
  p_state              TEXT DEFAULT 'Andhra Pradesh',
  p_pincode            TEXT DEFAULT NULL,
  p_gstin              TEXT DEFAULT NULL,
  p_drug_license_no    TEXT DEFAULT NULL,
  p_pan_no             TEXT DEFAULT NULL,
  p_logo_url           TEXT DEFAULT NULL,
  p_partner_id         TEXT DEFAULT NULL,
  p_start_date         TIMESTAMPTZ DEFAULT NOW(),
  p_expiry_date        TIMESTAMPTZ DEFAULT NULL,
  p_trial_days         INTEGER DEFAULT NULL,
  p_renewal_status     TEXT DEFAULT 'trial',
  p_max_users          INTEGER DEFAULT NULL,
  p_max_branches       INTEGER DEFAULT NULL,
  p_admin_notes        TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_phone     TEXT;
  v_clean_tenant_id TEXT;
  v_clean_bt        TEXT := LOWER(TRIM(COALESCE(p_business_type_id, 'retailer')));
  v_clean_edition   TEXT := LOWER(TRIM(COALESCE(p_product_edition_id, 'rsp_medibill')));
  v_edition_rec     RECORD;
  v_plan_rec        RECORD;
  v_client_id       TEXT;
  v_company_id      TEXT := NULL;
  v_branch_id       TEXT := NULL;
  v_start           TIMESTAMPTZ := COALESCE(p_start_date, NOW());
  v_trial_days      INTEGER;
  v_expiry          TIMESTAMPTZ;
  v_max_users       INTEGER;
  v_max_branches    INTEGER;
  v_sub_status      TEXT;
  v_features        JSONB;
  v_now_iso         TEXT := to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  IF NOT (public.is_admin() OR auth.role() = 'service_role') THEN
    RAISE EXCEPTION 'Access denied: Main Admin required' USING ERRCODE = '42501';
  END IF;

  v_clean_tenant_id := TRIM(COALESCE(p_tenant_id, ''));
  IF v_clean_tenant_id = '' THEN
    RAISE EXCEPTION 'Company / Tenant ID is required' USING ERRCODE = '22023';
  END IF;

  v_clean_phone := regexp_replace(COALESCE(p_phone, ''), '[^0-9]', '', 'g');
  IF length(v_clean_phone) = 12 AND v_clean_phone LIKE '91%' THEN
    v_clean_phone := substr(v_clean_phone, 3, 10);
  ELSIF length(v_clean_phone) = 11 AND v_clean_phone LIKE '0%' THEN
    v_clean_phone := substr(v_clean_phone, 2, 10);
  END IF;

  IF length(v_clean_phone) <> 10 THEN
    RAISE EXCEPTION 'Valid 10-digit mobile number is required' USING ERRCODE = '22023';
  END IF;

  -- Validate Business Type & Product Edition compatibility and active status
  SELECT * INTO v_edition_rec
  FROM public.product_editions
  WHERE id = v_clean_edition;

  IF NOT FOUND OR NOT v_edition_rec.is_active OR v_edition_rec.status <> 'active' THEN
    RAISE EXCEPTION 'Selected software edition (%) is disabled or coming soon', v_clean_edition
      USING ERRCODE = '22023';
  END IF;

  IF v_edition_rec.business_type_id IS NOT NULL AND v_edition_rec.business_type_id <> v_clean_bt THEN
    RAISE EXCEPTION 'Edition % is incompatible with Business Type %', v_clean_edition, v_clean_bt
      USING ERRCODE = '22023';
  END IF;

  -- Validate Subscription Plan & compatibility
  SELECT * INTO v_plan_rec
  FROM public.subscription_plans
  WHERE id = COALESCE(NULLIF(TRIM(p_plan_id), ''), 'standard_monthly');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Subscription plan % not found', p_plan_id USING ERRCODE = '22023';
  END IF;

  IF v_plan_rec.product_edition_id IS NOT NULL AND v_plan_rec.product_edition_id <> v_clean_edition THEN
    RAISE EXCEPTION 'Subscription plan % does not apply to edition %', v_plan_rec.id, v_clean_edition
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('admin_create_edition_client_' || v_clean_phone));

  IF EXISTS (SELECT 1 FROM public.clients WHERE phone = v_clean_phone) THEN
    RAISE EXCEPTION 'A client with mobile number % already exists', v_clean_phone USING ERRCODE = '23505';
  END IF;

  IF EXISTS (SELECT 1 FROM public.tenants WHERE id = v_clean_tenant_id) THEN
    RAISE EXCEPTION 'Company ID % already exists', v_clean_tenant_id USING ERRCODE = '23505';
  END IF;

  v_trial_days := COALESCE(p_trial_days, v_plan_rec.trial_days, 5);
  v_max_users := COALESCE(p_max_users, v_plan_rec.max_users, 5);
  v_max_branches := COALESCE(p_max_branches, v_plan_rec.max_branches, 1);

  v_expiry := COALESCE(
    p_expiry_date,
    v_start + (GREATEST(COALESCE(v_plan_rec.duration_days, 30), v_trial_days, 1) || ' days')::interval
  );

  v_sub_status := CASE
    WHEN LOWER(COALESCE(p_renewal_status, '')) = 'trial' OR v_trial_days > 0 THEN 'trial'
    ELSE 'active'
  END;

  v_client_id := public.fn_generate_client_id();

  v_features := jsonb_build_object(
    'dashboard', true,
    'billing', true,
    'sales', true,
    'purchase', true,
    'inventory', true,
    'medicines', true,
    'customers', true,
    'suppliers', true,
    'employees', true,
    'reports', COALESCE((v_plan_rec.feature_entitlements ->> 'advancedReports')::boolean, true),
    'gst', COALESCE((v_plan_rec.feature_entitlements ->> 'gstReports')::boolean, true),
    'accounts', true,
    'audit', COALESCE((v_plan_rec.feature_entitlements ->> 'auditLogs')::boolean, true),
    'barcode', true,
    'qr', true,
    'help', true,
    'settings', true,
    'backup', true,
    'lowStockAlerts', true,
    'expiryTracking', true,
    'batchTracking', true,
    'customerCapture', true,
    'doctorField', true,
    'helpAssistant', true
  );

  -- Insert public.tenants WITHOUT plaintext password
  INSERT INTO public.tenants (
    id, name, type, store_key, admin_name, admin_phone, admin_password,
    features, active, created_at, app_access, activation_status
  ) VALUES (
    v_clean_tenant_id,
    TRIM(p_shop_name),
    CASE WHEN v_clean_edition = 'rsp_medibill_erp' THEN 'Supplier' ELSE 'Medical' END,
    'rsp_store::' || v_clean_tenant_id,
    TRIM(p_owner_name),
    v_clean_phone,
    NULL,
    v_features,
    true,
    v_now_iso,
    CASE WHEN v_clean_edition = 'rsp_medibill_erp' THEN ARRAY['supplier_erp']::TEXT[] ELSE '{}'::TEXT[] END,
    CASE WHEN v_clean_edition = 'rsp_medibill_erp' THEN 'pending_first_login' ELSE 'active' END
  );

  -- Insert public.clients
  INSERT INTO public.clients (
    id, tenant_id, shop_name, owner_name, phone, email,
    address, city, district, state, pincode,
    business_type, business_type_id, product_edition_id,
    gst_no, drug_license_no, company_pan, logo_url,
    partner_id, plan_id, account_status,
    installation_status, installation_stage_idx,
    demo_start_date, demo_expiry_date, subscription_expires_at,
    renewal_status, admin_notes, created_at, updated_at
  ) VALUES (
    v_client_id,
    v_clean_tenant_id,
    TRIM(p_shop_name),
    TRIM(p_owner_name),
    v_clean_phone,
    NULLIF(TRIM(COALESCE(p_email, '')), ''),
    NULLIF(TRIM(COALESCE(p_address, '')), ''),
    COALESCE(NULLIF(TRIM(p_city), ''), 'Bengaluru'),
    NULLIF(TRIM(COALESCE(p_district, '')), ''),
    COALESCE(NULLIF(TRIM(p_state), ''), 'Karnataka'),
    NULLIF(TRIM(COALESCE(p_pincode, '')), ''),
    v_clean_bt,
    v_clean_bt,
    v_clean_edition,
    NULLIF(UPPER(TRIM(COALESCE(p_gstin, ''))), ''),
    NULLIF(TRIM(COALESCE(p_drug_license_no, '')), ''),
    NULLIF(UPPER(TRIM(COALESCE(p_pan_no, ''))), ''),
    NULLIF(TRIM(COALESCE(p_logo_url, '')), ''),
    NULLIF(NULLIF(TRIM(COALESCE(p_partner_id, '')), 'none'), ''),
    v_plan_rec.id,
    CASE WHEN v_sub_status = 'trial' THEN 'demo' ELSE 'active' END,
    'new_registration',
    1,
    v_start,
    v_expiry,
    v_expiry,
    COALESCE(NULLIF(TRIM(p_renewal_status), ''), 'trial'),
    NULLIF(TRIM(COALESCE(p_admin_notes, '')), ''),
    NOW(),
    NOW()
  );

  -- Insert normalized subscription snapshot
  INSERT INTO public.client_subscriptions (
    client_id, tenant_id, product_edition_id, plan_id,
    status, billing_cycle, start_date, expiry_date, trial_days,
    renewal_status, max_users, max_branches, storage_limit_mb,
    feature_entitlements, created_by
  ) VALUES (
    v_client_id,
    v_clean_tenant_id,
    v_clean_edition,
    v_plan_rec.id,
    v_sub_status,
    v_plan_rec.billing_cycle,
    v_start,
    v_expiry,
    v_trial_days,
    COALESCE(NULLIF(TRIM(p_renewal_status), ''), 'trial'),
    v_max_users,
    v_max_branches,
    COALESCE(v_plan_rec.storage_limit_mb, 1024),
    COALESCE(v_plan_rec.feature_entitlements, '{}'::jsonb),
    auth.uid()
  );

  -- If Supplier / Distributor Edition AND supplier tables exist (after 040), provision company + HQ branch atomically
  IF v_clean_edition = 'rsp_medibill_erp' AND to_regclass('public.supplier_companies') IS NOT NULL THEN
    v_company_id := 'SUP-' || UPPER(regexp_replace(v_clean_tenant_id, '[^A-Za-z0-9]', '', 'g'));
    v_branch_id := 'BR-' || UPPER(regexp_replace(v_clean_tenant_id, '[^A-Za-z0-9]', '', 'g')) || '-HQ';

    INSERT INTO public.supplier_companies (
      id, client_id, tenant_id, product_edition_id,
      company_name, owner_name, contact_person, mobile, email,
      gstin, drug_license_no, pan_no,
      address, state, district, city, pincode, logo_url,
      status, created_at, updated_at
    ) VALUES (
      v_company_id,
      v_client_id,
      v_clean_tenant_id,
      v_clean_edition,
      TRIM(p_shop_name),
      TRIM(p_owner_name),
      COALESCE(NULLIF(TRIM(p_contact_person), ''), TRIM(p_owner_name)),
      v_clean_phone,
      NULLIF(TRIM(COALESCE(p_email, '')), ''),
      NULLIF(UPPER(TRIM(COALESCE(p_gstin, ''))), ''),
      NULLIF(TRIM(COALESCE(p_drug_license_no, '')), ''),
      NULLIF(UPPER(TRIM(COALESCE(p_pan_no, ''))), ''),
      NULLIF(TRIM(COALESCE(p_address, '')), ''),
      COALESCE(NULLIF(TRIM(p_state), ''), 'Karnataka'),
      NULLIF(TRIM(COALESCE(p_district, '')), ''),
      COALESCE(NULLIF(TRIM(p_city), ''), 'Bengaluru'),
      NULLIF(TRIM(COALESCE(p_pincode, '')), ''),
      NULLIF(TRIM(COALESCE(p_logo_url, '')), ''),
      v_sub_status,
      NOW(),
      NOW()
    ) ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.supplier_branches (
      id, company_id, branch_code, branch_name, is_head_office,
      address, city, district, state, pincode,
      contact_person, phone, gstin, status
    ) VALUES (
      v_branch_id,
      v_company_id,
      'HQ-01',
      TRIM(p_shop_name) || ' (Head Office)',
      true,
      NULLIF(TRIM(COALESCE(p_address, '')), ''),
      COALESCE(NULLIF(TRIM(p_city), ''), 'Bengaluru'),
      NULLIF(TRIM(COALESCE(p_district, '')), ''),
      COALESCE(NULLIF(TRIM(p_state), ''), 'Karnataka'),
      NULLIF(TRIM(COALESCE(p_pincode, '')), ''),
      COALESCE(NULLIF(TRIM(p_contact_person), ''), TRIM(p_owner_name)),
      v_clean_phone,
      NULLIF(UPPER(TRIM(COALESCE(p_gstin, ''))), ''),
      'active'
    ) ON CONFLICT (id) DO NOTHING;
  END IF;

  INSERT INTO public.client_installation_logs (
    id, client_id, stage_key, stage_idx, performed_by, notes, created_at
  ) VALUES (
    'LOG-' || to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSMS'),
    v_client_id,
    'new_registration',
    1,
    'Main Admin',
    'Registered with Edition: ' || v_clean_edition || ', Plan: ' || v_plan_rec.id,
    NOW()
  ) ON CONFLICT (id) DO NOTHING;

  RETURN jsonb_build_object(
    'success', true,
    'client_id', v_client_id,
    'tenant_id', v_clean_tenant_id,
    'company_id', v_company_id,
    'branch_id', v_branch_id,
    'business_type_id', v_clean_bt,
    'product_edition_id', v_clean_edition,
    'plan_id', v_plan_rec.id,
    'status', v_sub_status,
    'expiry_date', v_expiry
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_admin_create_client_with_edition(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT,
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, TEXT,
  INTEGER, INTEGER, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_create_client_with_edition(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT,
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, TEXT,
  INTEGER, INTEGER, TEXT
) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
