-- ==============================================================================
-- RSP MEDIBILL PORTAL MIGRATION 039
-- File: supabase/migrations/portal/039_editions_plans_and_partner_login_fix.sql
-- Purpose:
--   1. Normalized Business Types & Product Editions catalog:
--      - business_types: retailer, supplier_distributor
--      - product_editions: rsp_medibill (Retailer), rsp_medibill_erp (Supplier/Distributor),
--        rsp_medibill_entrepreneur (disabled / coming_soon)
--   2. Independent Subscription Plans & Feature Entitlements:
--      - Extends subscription_plans (tier, product_edition_id, max_users, max_branches,
--        trial_days, storage_limit_mb, feature_entitlements)
--      - Seeds Free, Basic, Standard, Premium, Enterprise tiers cleanly without
--        overwriting existing plans
--      - Adds client_subscriptions & plan_feature_entitlements
--   3. Additive tenant & client linkage (business_type_id, product_edition_id,
--      company_pan, district, logo_url, renewal_status, subscription_expires_at)
--   4. Anti-tampering triggers & backend feature-entitlement enforcement helpers
--   5. Dynamic Super Admin provisioning RPC fn_admin_create_client_with_edition
--      (without plaintext passwords!)
--   6. Partner Login Bug Fixes:
--      - fn_resolve_partner_login_identifier(p_identifier)
--      - fn_verify_or_link_partner_session()
--
-- Safety:
--   - Does NOT depend on migrations 036, 037, or 038.
--   - Does NOT alter or delete existing retailer rows, medicines, sales, or stock.
--   - DO NOT run blindly against remote DB without DBA review.
-- ==============================================================================

BEGIN;

-- ==============================================================================
-- 1. BUSINESS TYPES & PRODUCT EDITIONS
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.business_types (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  sort_order  INTEGER NOT NULL DEFAULT 10,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.business_types (id, name, description, is_active, sort_order)
VALUES
  ('retailer', 'Retailer', 'Retail pharmacy, chemist shop, and medical counter billing & inventory', true, 1),
  ('supplier_distributor', 'Supplier / Distributor', 'Medical wholesale distributor, stockist, B2B invoicing, multi-branch & ledger ERP', true, 2)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  sort_order = EXCLUDED.sort_order,
  updated_at = NOW();

CREATE TABLE IF NOT EXISTS public.product_editions (
  id                TEXT PRIMARY KEY,
  business_type_id  TEXT REFERENCES public.business_types(id) ON DELETE RESTRICT,
  name              TEXT NOT NULL,
  tagline           TEXT,
  dashboard_route   TEXT NOT NULL DEFAULT '/',
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'coming_soon', 'deprecated')),
  is_active         BOOLEAN NOT NULL DEFAULT true,
  sort_order        INTEGER NOT NULL DEFAULT 10,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.product_editions (
  id, business_type_id, name, tagline, dashboard_route, status, is_active, sort_order
)
VALUES
  (
    'rsp_medibill',
    'retailer',
    'RSP MediBill',
    'Retail Pharmacy POS, GST Billing & Inventory Management',
    '/',
    'active',
    true,
    1
  ),
  (
    'rsp_medibill_erp',
    'supplier_distributor',
    'RSP MediBill ERP',
    'Medical Supplier & Distributor Wholesale ERP',
    '/supplier/dashboard',
    'active',
    true,
    2
  ),
  (
    'rsp_medibill_entrepreneur',
    NULL,
    'RSP MediBill Entrepreneur',
    'Upcoming Multi-Venture Entrepreneur Suite (Not Yet Available)',
    '/',
    'coming_soon',
    false,
    99
  )
ON CONFLICT (id) DO UPDATE SET
  business_type_id = EXCLUDED.business_type_id,
  name = EXCLUDED.name,
  tagline = EXCLUDED.tagline,
  dashboard_route = EXCLUDED.dashboard_route,
  status = EXCLUDED.status,
  is_active = EXCLUDED.is_active,
  sort_order = EXCLUDED.sort_order,
  updated_at = NOW();

-- RLS for business_types & product_editions
ALTER TABLE public.business_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_editions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_all_business_types" ON public.business_types;
CREATE POLICY "admin_all_business_types" ON public.business_types
  FOR ALL TO authenticated
  USING (public.is_admin() OR auth.role() = 'service_role')
  WITH CHECK (public.is_admin() OR auth.role() = 'service_role');

DROP POLICY IF EXISTS "read_active_business_types" ON public.business_types;
CREATE POLICY "read_active_business_types" ON public.business_types
  FOR SELECT TO authenticated
  USING (is_active = true OR public.is_admin());

DROP POLICY IF EXISTS "admin_all_product_editions" ON public.product_editions;
CREATE POLICY "admin_all_product_editions" ON public.product_editions
  FOR ALL TO authenticated
  USING (public.is_admin() OR auth.role() = 'service_role')
  WITH CHECK (public.is_admin() OR auth.role() = 'service_role');

DROP POLICY IF EXISTS "read_product_editions" ON public.product_editions;
CREATE POLICY "read_product_editions" ON public.product_editions
  FOR SELECT TO authenticated
  USING (is_active = true OR public.is_admin());

GRANT SELECT ON public.business_types, public.product_editions TO authenticated;
GRANT ALL ON public.business_types, public.product_editions TO service_role;

-- ==============================================================================
-- 2. SUBSCRIPTION PLANS & NORMALIZED FEATURE ENTITLEMENTS
-- ==============================================================================

ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS tier TEXT NOT NULL DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS product_edition_id TEXT REFERENCES public.product_editions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS max_users INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS max_branches INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS trial_days INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS storage_limit_mb INTEGER NOT NULL DEFAULT 1024,
  ADD COLUMN IF NOT EXISTS feature_entitlements JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_subscription_plans_tier'
  ) THEN
    ALTER TABLE public.subscription_plans
      ADD CONSTRAINT chk_subscription_plans_tier
      CHECK (tier IN ('free', 'basic', 'standard', 'premium', 'enterprise'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_subscription_plans_limits'
  ) THEN
    ALTER TABLE public.subscription_plans
      ADD CONSTRAINT chk_subscription_plans_limits
      CHECK (max_users >= 1 AND max_branches >= 1 AND trial_days >= 0 AND storage_limit_mb >= 0);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.plan_feature_entitlements (
  plan_id      TEXT NOT NULL REFERENCES public.subscription_plans(id) ON DELETE CASCADE,
  feature_key  TEXT NOT NULL,
  enabled      BOOLEAN NOT NULL DEFAULT true,
  limit_value  INTEGER,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (plan_id, feature_key)
);

ALTER TABLE public.plan_feature_entitlements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_all_plan_feature_entitlements" ON public.plan_feature_entitlements;
CREATE POLICY "admin_all_plan_feature_entitlements" ON public.plan_feature_entitlements
  FOR ALL TO authenticated
  USING (public.is_admin() OR auth.role() = 'service_role')
  WITH CHECK (public.is_admin() OR auth.role() = 'service_role');

DROP POLICY IF EXISTS "read_plan_feature_entitlements" ON public.plan_feature_entitlements;
CREATE POLICY "read_plan_feature_entitlements" ON public.plan_feature_entitlements
  FOR SELECT TO authenticated
  USING (true);

GRANT SELECT ON public.plan_feature_entitlements TO authenticated;
GRANT ALL ON public.plan_feature_entitlements TO service_role;

-- Seed independent subscription plan tiers cleanly (preserving any customized existing plans)
INSERT INTO public.subscription_plans (
  id, name, tier, product_edition_id, price, original_price, discount_percent,
  billing_cycle, duration_days, duration_text, max_users, max_branches, trial_days,
  storage_limit_mb, description, features, feature_entitlements, default_partner_bonus, active
)
VALUES
  (
    'free_trial', 'Free Trial / Starter', 'free', NULL, 0, 0, 0,
    'monthly', 30, '30 Days', 2, 1, 14, 256,
    'Evaluation tier with single-branch billing and core inventory.',
    '["Single Branch", "Up to 2 Users", "Core Billing & Stock", "Basic Reports"]'::jsonb,
    '{"multiBranch":false,"gstReports":true,"advancedReports":false,"interBranchTransfer":false,"bulkExcelExport":false,"auditLogs":false,"customBranding":false}'::jsonb,
    0, true
  ),
  (
    'basic_monthly', 'Basic Monthly', 'basic', NULL, 499, 699, 29,
    'monthly', 30, '30 Days', 3, 1, 5, 512,
    'Essential daily operations for single-location shops and small distributors.',
    '["Single Branch", "Up to 3 Users", "GST Billing & Invoices", "Customer & Supplier Ledgers"]'::jsonb,
    '{"multiBranch":false,"gstReports":true,"advancedReports":false,"interBranchTransfer":false,"bulkExcelExport":true,"auditLogs":false,"customBranding":false}'::jsonb,
    500, true
  ),
  (
    'standard_monthly', 'Standard Monthly', 'standard', NULL, 999, 1299, 23,
    'monthly', 30, '30 Days', 10, 2, 7, 2048,
    'Growing businesses with dual branches, full GST reporting, and batch tracking.',
    '["Up to 2 Branches", "Up to 10 Users", "Full GST & HSN Reports", "Batch & Expiry Alerts", "Excel Exports"]'::jsonb,
    '{"multiBranch":true,"gstReports":true,"advancedReports":true,"interBranchTransfer":true,"bulkExcelExport":true,"auditLogs":true,"customBranding":false}'::jsonb,
    1000, true
  ),
  (
    'premium_yearly', 'Premium Yearly', 'premium', NULL, 8999, 11999, 25,
    'yearly', 365, '365 Days', 25, 5, 14, 10240,
    'Multi-branch distribution & retail power suite with priority telemetry.',
    '["Up to 5 Branches", "Up to 25 Users", "Inter-Branch Stock Transfers", "Full Audit & GST Suite", "10 GB Storage"]'::jsonb,
    '{"multiBranch":true,"gstReports":true,"advancedReports":true,"interBranchTransfer":true,"bulkExcelExport":true,"auditLogs":true,"customBranding":true}'::jsonb,
    1500, true
  ),
  (
    'enterprise_yearly', 'Enterprise Yearly', 'enterprise', 'rsp_medibill_erp', 19999, 24999, 20,
    'yearly', 365, '365 Days', 100, 25, 15, 51200,
    'Dedicated multi-branch distributor ERP with high staff concurrency and custom controls.',
    '["Up to 25 Branches", "Up to 100 Users", "Consolidated Multi-Branch ERP", "Full Audit & SLA", "50 GB Storage"]'::jsonb,
    '{"multiBranch":true,"gstReports":true,"advancedReports":true,"interBranchTransfer":true,"bulkExcelExport":true,"auditLogs":true,"customBranding":true}'::jsonb,
    2500, true
  )
ON CONFLICT (id) DO NOTHING;

-- ==============================================================================
-- 3. ADDITIVE EDITION & SUBSCRIPTION COLUMNS ON CLIENTS / TENANTS
-- ==============================================================================

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS business_type_id TEXT DEFAULT 'retailer',
  ADD COLUMN IF NOT EXISTS product_edition_id TEXT DEFAULT 'rsp_medibill';

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS business_type_id TEXT DEFAULT 'retailer',
  ADD COLUMN IF NOT EXISTS product_edition_id TEXT DEFAULT 'rsp_medibill',
  ADD COLUMN IF NOT EXISTS district TEXT,
  ADD COLUMN IF NOT EXISTS company_pan TEXT,
  ADD COLUMN IF NOT EXISTS logo_url TEXT,
  ADD COLUMN IF NOT EXISTS renewal_status TEXT DEFAULT 'auto_renew',
  ADD COLUMN IF NOT EXISTS subscription_expires_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_tenants_edition ON public.tenants(product_edition_id, active);
CREATE INDEX IF NOT EXISTS idx_clients_edition ON public.clients(product_edition_id, account_status);

-- ==============================================================================
-- 4. CLIENT SUBSCRIPTIONS TABLE (Normalized Lifecycle & Entitlement Snapshot)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.client_subscriptions (
  id                   TEXT PRIMARY KEY DEFAULT ('SUB-' || to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS') || '-' || substr(md5(random()::text), 1, 6)),
  client_id            TEXT NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  tenant_id            TEXT NOT NULL,
  product_edition_id   TEXT NOT NULL REFERENCES public.product_editions(id) ON DELETE RESTRICT,
  plan_id              TEXT NOT NULL REFERENCES public.subscription_plans(id) ON DELETE RESTRICT,
  status               TEXT NOT NULL DEFAULT 'trial' CHECK (status IN ('trial', 'active', 'expired', 'suspended', 'cancelled')),
  billing_cycle        TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'yearly', 'custom')),
  start_date           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expiry_date          TIMESTAMPTZ NOT NULL,
  trial_days           INTEGER NOT NULL DEFAULT 5,
  renewal_status       TEXT NOT NULL DEFAULT 'auto_renew' CHECK (renewal_status IN ('auto_renew', 'manual', 'trial', 'paused', 'cancelled')),
  max_users            INTEGER NOT NULL DEFAULT 5,
  max_branches         INTEGER NOT NULL DEFAULT 1,
  storage_limit_mb     INTEGER NOT NULL DEFAULT 1024,
  feature_entitlements JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by           UUID,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_client_subscriptions_client UNIQUE (client_id),
  CONSTRAINT uq_client_subscriptions_tenant UNIQUE (tenant_id)
);

CREATE INDEX IF NOT EXISTS idx_client_subscriptions_status_expiry
  ON public.client_subscriptions(status, expiry_date);

ALTER TABLE public.client_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_all_client_subscriptions" ON public.client_subscriptions;
CREATE POLICY "admin_all_client_subscriptions" ON public.client_subscriptions
  FOR ALL TO authenticated
  USING (public.is_admin() OR auth.role() = 'service_role')
  WITH CHECK (public.is_admin() OR auth.role() = 'service_role');

DROP POLICY IF EXISTS "tenant_read_own_subscription" ON public.client_subscriptions;
CREATE POLICY "tenant_read_own_subscription" ON public.client_subscriptions
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.tenant_id = client_subscriptions.tenant_id AND p.active IS TRUE
    )
    OR (auth.jwt() -> 'app_metadata' ->> 'tenant_id') = client_subscriptions.tenant_id
  );

GRANT SELECT ON public.client_subscriptions TO authenticated;
GRANT ALL ON public.client_subscriptions TO service_role;

-- Prevent non-admin client edits to product_edition_id or subscription status on tenants
CREATE OR REPLACE FUNCTION public.fn_guard_tenant_edition_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT (public.is_admin() OR auth.role() = 'service_role') THEN
    IF NEW.product_edition_id IS DISTINCT FROM OLD.product_edition_id
       OR NEW.business_type_id IS DISTINCT FROM OLD.business_type_id THEN
      RAISE EXCEPTION 'Only Super Admin may change software edition or business type'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_tenant_edition_immutable ON public.tenants;
CREATE TRIGGER trg_guard_tenant_edition_immutable
  BEFORE UPDATE ON public.tenants
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_guard_tenant_edition_immutable();

-- ==============================================================================
-- 5. BACKEND FEATURE ENTITLEMENTS & ACCESS ENFORCEMENT
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.fn_get_client_entitlements(p_tenant_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sub RECORD;
  v_client RECORD;
  v_edition RECORD;
  v_effective_status TEXT;
  v_is_writable BOOLEAN := false;
BEGIN
  SELECT t.id, t.product_edition_id, t.business_type_id, t.active
  INTO v_client
  FROM public.tenants t
  WHERE t.id = TRIM(COALESCE(p_tenant_id, ''))
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'found', false,
      'writable', false,
      'status', 'not_found',
      'reason', 'Client tenant record not found'
    );
  END IF;

  SELECT id, name, status, is_active, dashboard_route, business_type_id
  INTO v_edition
  FROM public.product_editions
  WHERE id = COALESCE(v_client.product_edition_id, 'rsp_medibill');

  IF v_edition.id IS NOT NULL AND (NOT v_edition.is_active OR v_edition.status <> 'active') THEN
    RETURN jsonb_build_object(
      'found', true,
      'writable', false,
      'status', 'edition_disabled',
      'edition_id', v_edition.id,
      'edition_name', v_edition.name,
      'reason', 'This software edition is not yet active.'
    );
  END IF;

  SELECT * INTO v_sub
  FROM public.client_subscriptions
  WHERE tenant_id = v_client.id
  LIMIT 1;

  IF FOUND THEN
    v_effective_status := v_sub.status;
    IF v_sub.status IN ('trial', 'active') AND v_sub.expiry_date < NOW() THEN
      v_effective_status := 'expired';
    END IF;
    v_is_writable := v_client.active IS TRUE AND v_effective_status IN ('trial', 'active');

    RETURN jsonb_build_object(
      'found', true,
      'tenant_id', v_client.id,
      'business_type_id', COALESCE(v_client.business_type_id, 'retailer'),
      'edition_id', v_sub.product_edition_id,
      'edition_name', COALESCE(v_edition.name, v_sub.product_edition_id),
      'dashboard_route', COALESCE(v_edition.dashboard_route, '/'),
      'plan_id', v_sub.plan_id,
      'status', v_effective_status,
      'writable', v_is_writable,
      'start_date', v_sub.start_date,
      'expiry_date', v_sub.expiry_date,
      'renewal_status', v_sub.renewal_status,
      'max_users', v_sub.max_users,
      'max_branches', v_sub.max_branches,
      'storage_limit_mb', v_sub.storage_limit_mb,
      'feature_entitlements', COALESCE(v_sub.feature_entitlements, '{}'::jsonb)
    );
  END IF;

  -- Legacy / unmigrated tenant fallback (preserves existing Retailer Edition shops cleanly)
  RETURN jsonb_build_object(
    'found', true,
    'tenant_id', v_client.id,
    'business_type_id', COALESCE(v_client.business_type_id, 'retailer'),
    'edition_id', COALESCE(v_client.product_edition_id, 'rsp_medibill'),
    'edition_name', COALESCE(v_edition.name, 'RSP MediBill'),
    'dashboard_route', COALESCE(v_edition.dashboard_route, '/'),
    'plan_id', 'standard_monthly',
    'status', CASE WHEN v_client.active THEN 'active' ELSE 'suspended' END,
    'writable', COALESCE(v_client.active, false),
    'max_users', 25,
    'max_branches', 1,
    'storage_limit_mb', 2048,
    'feature_entitlements', '{"multiBranch":true,"gstReports":true,"advancedReports":true,"interBranchTransfer":true,"bulkExcelExport":true,"auditLogs":true,"customBranding":true}'::jsonb
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_get_client_entitlements(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_client_entitlements(TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_assert_entitlement(
  p_tenant_id TEXT,
  p_feature_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ent JSONB;
  v_enabled BOOLEAN;
BEGIN
  v_ent := public.fn_get_client_entitlements(p_tenant_id);

  IF NOT COALESCE((v_ent ->> 'found')::boolean, false) THEN
    RAISE EXCEPTION 'Tenant % is not registered', p_tenant_id USING ERRCODE = '42501';
  END IF;

  IF NOT COALESCE((v_ent ->> 'writable')::boolean, false) THEN
    RAISE EXCEPTION 'Subscription status is "%" — write operation blocked while preserving existing data',
      COALESCE(v_ent ->> 'status', 'inactive')
      USING ERRCODE = '42501';
  END IF;

  IF NULLIF(TRIM(COALESCE(p_feature_key, '')), '') IS NOT NULL THEN
    v_enabled := COALESCE((v_ent -> 'feature_entitlements' ->> TRIM(p_feature_key))::boolean, true);
    IF NOT v_enabled THEN
      RAISE EXCEPTION 'Feature "%" is not included in the active subscription plan (%)',
        p_feature_key, COALESCE(v_ent ->> 'plan_id', 'unknown')
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN v_ent;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_assert_entitlement(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_assert_entitlement(TEXT, TEXT) TO authenticated, service_role;

-- ==============================================================================
-- 6. DYNAMIC CLIENT + EDITION + SUBSCRIPTION PROVISIONING RPC
-- ==============================================================================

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
    features, active, created_at, business_type_id, product_edition_id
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
    v_clean_bt,
    v_clean_edition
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

-- ==============================================================================
-- 7. PARTNER LOGIN & IDENTITY MAPPING FIXES
-- ==============================================================================

-- Safe rate-limited lookup of partner login email using Email, Partner ID (RP...), or normalized 10-digit Phone
CREATE OR REPLACE FUNCTION public.fn_resolve_partner_login_identifier(p_identifier TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_raw       TEXT := TRIM(COALESCE(p_identifier, ''));
  v_lower     TEXT := LOWER(v_raw);
  v_digits    TEXT;
  v_partner   RECORD;
  v_rate_ok   BOOLEAN := true;
BEGIN
  IF v_raw = '' THEN
    RETURN jsonb_build_object('found', false, 'error', 'Partner email, ID, or phone is required.');
  END IF;

  -- Check rate limit when distributed helper exists (migration 010)
  IF to_regprocedure('public.fn_check_auth_rate_limit(text,integer,integer)') IS NOT NULL THEN
    SELECT public.fn_check_auth_rate_limit('partner_lookup:' || v_lower, 20, 60) INTO v_rate_ok;
    IF NOT COALESCE(v_rate_ok, false) THEN
      RETURN jsonb_build_object('found', false, 'error', 'Too many login lookup attempts. Please wait a minute.');
    END IF;
  END IF;

  v_digits := regexp_replace(v_raw, '[^0-9]', '', 'g');
  IF length(v_digits) = 12 AND v_digits LIKE '91%' THEN
    v_digits := substr(v_digits, 3, 10);
  ELSIF length(v_digits) = 11 AND v_digits LIKE '0%' THEN
    v_digits := substr(v_digits, 2, 10);
  END IF;

  SELECT id, name, email, phone, status, auth_user_id
  INTO v_partner
  FROM public.referral_partners
  WHERE LOWER(TRIM(id)) = v_lower
     OR LOWER(TRIM(email)) = v_lower
     OR (length(v_digits) = 10 AND right(regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g'), 10) = v_digits)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false, 'error', 'No registered referral partner found.');
  END IF;

  IF v_partner.status = 'suspended' THEN
    RETURN jsonb_build_object('found', false, 'status', 'suspended', 'partner_id', v_partner.id,
      'error', 'Your partner account (' || v_partner.id || ') is suspended.');
  END IF;

  IF v_partner.status = 'pending' THEN
    RETURN jsonb_build_object('found', false, 'status', 'pending', 'partner_id', v_partner.id,
      'error', 'Your partner account (' || v_partner.id || ') is pending admin approval.');
  END IF;

  IF v_partner.status <> 'active' THEN
    RETURN jsonb_build_object('found', false, 'status', v_partner.status, 'partner_id', v_partner.id,
      'error', 'Partner account is not active.');
  END IF;

  RETURN jsonb_build_object(
    'found', true,
    'partner_id', v_partner.id,
    'email', LOWER(TRIM(v_partner.email)),
    'has_auth_link', (v_partner.auth_user_id IS NOT NULL)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_resolve_partner_login_identifier(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_resolve_partner_login_identifier(TEXT) TO anon, authenticated, service_role;

-- Resolves and safely links authenticated partner session without RLS chicken-and-egg lockouts
CREATE OR REPLACE FUNCTION public.fn_verify_or_link_partner_session()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_uid       UUID := auth.uid();
  v_auth_user RECORD;
  v_partner   RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('authenticated', false, 'diagnostic', 'NO_AUTH_SESSION');
  END IF;

  SELECT id, email, email_confirmed_at, raw_user_meta_data
  INTO v_auth_user
  FROM auth.users
  WHERE id = v_uid
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('authenticated', false, 'diagnostic', 'AUTH_USER_NOT_FOUND');
  END IF;

  -- Primary lookup by auth_user_id
  SELECT * INTO v_partner
  FROM public.referral_partners
  WHERE auth_user_id = v_uid
  LIMIT 1;

  -- Safe self-healing link ONLY when auth user email is confirmed and partner email matches uniquely
  IF NOT FOUND AND v_auth_user.email IS NOT NULL AND v_auth_user.email_confirmed_at IS NOT NULL THEN
    SELECT * INTO v_partner
    FROM public.referral_partners
    WHERE LOWER(TRIM(email)) = LOWER(TRIM(v_auth_user.email))
      AND (auth_user_id IS NULL OR auth_user_id = v_uid)
    LIMIT 1;

    IF FOUND AND v_partner.auth_user_id IS NULL THEN
      UPDATE public.referral_partners
      SET auth_user_id = v_uid, updated_at = NOW()
      WHERE id = v_partner.id AND auth_user_id IS NULL;

      SELECT * INTO v_partner
      FROM public.referral_partners
      WHERE id = v_partner.id;
    END IF;
  END IF;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'authenticated', false,
      'diagnostic', 'PARTNER_PROFILE_NOT_LINKED',
      'error', 'Authenticated account is not linked to any registered partner record.'
    );
  END IF;

  IF v_partner.status <> 'active' THEN
    RETURN jsonb_build_object(
      'authenticated', false,
      'diagnostic', 'PARTNER_INACTIVE_' || UPPER(v_partner.status),
      'status', v_partner.status,
      'partner_id', v_partner.id,
      'error', 'Partner account (' || v_partner.id || ') status is ' || v_partner.status
    );
  END IF;

  RETURN jsonb_build_object(
    'authenticated', true,
    'partner', to_jsonb(v_partner),
    'must_change_password', COALESCE((v_auth_user.raw_user_meta_data ->> 'must_change_password')::boolean, false),
    'password_setup_status', COALESCE(v_auth_user.raw_user_meta_data ->> 'password_setup_status', 'completed'),
    'temp_password_expires_at', v_auth_user.raw_user_meta_data ->> 'temp_password_expires_at'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_verify_or_link_partner_session() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_verify_or_link_partner_session() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ==============================================================================
-- VERIFICATION QUERIES (Run manually after applying migration 039)
-- ==============================================================================
-- SELECT id, business_type_id, name, status, is_active FROM public.product_editions ORDER BY sort_order;
-- SELECT id, name, tier, product_edition_id, max_users, max_branches, trial_days FROM public.subscription_plans;
-- SELECT proname, prosecdef FROM pg_proc WHERE proname IN ('fn_get_client_entitlements','fn_assert_entitlement','fn_admin_create_client_with_edition','fn_resolve_partner_login_identifier','fn_verify_or_link_partner_session');
