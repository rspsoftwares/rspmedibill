-- Supplier tenant mapping for clients that already have a Retailer tenant.
-- The clients.tenant_id association is intentionally left unchanged.
BEGIN;

CREATE OR REPLACE FUNCTION public.fn_provision_supplier_tenant_mapping(
  p_client_id TEXT,
  p_source_tenant_id TEXT,
  p_candidate_tenant_id TEXT,
  p_company_name TEXT,
  p_owner_name TEXT,
  p_phone TEXT,
  p_email TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_client public.clients%ROWTYPE;
  v_tenant public.tenants%ROWTYPE;
  v_company public.supplier_companies%ROWTYPE;
  v_tenant_id TEXT;
  v_company_id TEXT;
  v_company_status TEXT;
  v_candidate_num BIGINT;
  v_direct_supplier BOOLEAN := FALSE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_client
  FROM public.clients
  WHERE id = TRIM(COALESCE(p_client_id, ''))
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Supplier client not found.');
  END IF;

  IF v_client.business_type <> 'supplier_distributor' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Client is not registered as a Supplier.');
  END IF;

  IF v_client.account_status NOT IN ('demo', 'active') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Supplier account is inactive.');
  END IF;

  IF COALESCE(v_client.tenant_id, '') <> COALESCE(NULLIF(TRIM(p_source_tenant_id), ''), '') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Supplier client tenant association changed; reload and retry.');
  END IF;

  -- Serialize per client. A retry reuses its existing Supplier company/tenant.
  PERFORM pg_advisory_xact_lock(hashtext('supplier_tenant_mapping:' || v_client.id));

  SELECT sc.* INTO v_company
  FROM public.supplier_companies sc
  JOIN public.tenants t ON t.id = sc.tenant_id AND t.type = 'Supplier'
  WHERE sc.client_id = v_client.id
    AND t.app_access @> ARRAY['supplier_erp']::TEXT[]
  ORDER BY sc.created_at
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true,
      'tenant_id', v_company.tenant_id,
      'company_id', v_company.id,
      'reused', true
    );
  END IF;

  -- Existing direct Supplier tenants are reused. A Retailer tenant is never
  -- updated or repurposed; a separate tenant is created below instead.
  IF NULLIF(TRIM(COALESCE(v_client.tenant_id, '')), '') IS NOT NULL THEN
    SELECT * INTO v_tenant FROM public.tenants WHERE id = v_client.tenant_id;
    v_direct_supplier := FOUND
      AND v_tenant.type = 'Supplier'
      AND v_tenant.app_access @> ARRAY['supplier_erp']::TEXT[];
  END IF;

  IF v_direct_supplier THEN
    v_tenant_id := v_tenant.id;
  ELSE
    v_tenant_id := UPPER(TRIM(COALESCE(p_candidate_tenant_id, '')));
    IF v_tenant_id !~ '^T[0-9]{6}$' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Generated Supplier tenant ID is invalid.');
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('supplier_tenant_id_generation'));
    v_candidate_num := SUBSTRING(v_tenant_id FROM 2)::BIGINT;
    WHILE EXISTS (SELECT 1 FROM public.tenants WHERE id = v_tenant_id) LOOP
      v_candidate_num := (v_candidate_num + 1) % 1000000;
      v_tenant_id := 'T' || LPAD(v_candidate_num::TEXT, 6, '0');
    END LOOP;

    INSERT INTO public.tenants (
      id, name, type, active, app_access, activation_status,
      business_email, admin_name, admin_phone, features, store_key,
      created_at, updated_at
    ) VALUES (
      v_tenant_id,
      COALESCE(NULLIF(TRIM(p_company_name), ''), v_client.shop_name),
      'Supplier', true, ARRAY['supplier_erp']::TEXT[], 'pending_first_login',
      NULLIF(LOWER(TRIM(COALESCE(p_email, v_client.email, ''))), ''),
      COALESCE(NULLIF(TRIM(p_owner_name), ''), v_client.owner_name),
      COALESCE(NULLIF(TRIM(p_phone), ''), v_client.phone),
      jsonb_build_object('account_status', v_client.account_status),
      'rsp_store::' || v_tenant_id,
      NOW(), NOW()
    );
  END IF;

  v_company_id := 'SUP-' || REGEXP_REPLACE(v_tenant_id, '[^A-Za-z0-9]', '', 'g');
  v_company_status := CASE WHEN v_client.account_status = 'demo' THEN 'demo' ELSE 'active' END;

  INSERT INTO public.supplier_companies (
    id, client_id, tenant_id, product_edition_id, company_name, owner_name,
    contact_person, mobile, email, status, created_at, updated_at
  ) VALUES (
    v_company_id, v_client.id, v_tenant_id, 'rsp_medibill_erp',
    COALESCE(NULLIF(TRIM(p_company_name), ''), v_client.shop_name),
    COALESCE(NULLIF(TRIM(p_owner_name), ''), v_client.owner_name),
    COALESCE(NULLIF(TRIM(p_owner_name), ''), v_client.owner_name),
    COALESCE(NULLIF(TRIM(p_phone), ''), v_client.phone),
    NULLIF(LOWER(TRIM(COALESCE(p_email, v_client.email, ''))), ''),
    v_company_status, NOW(), NOW()
  );

  INSERT INTO public.supplier_branches (
    id, company_id, branch_code, branch_name, is_head_office,
    contact_person, phone, status, created_at, updated_at
  ) VALUES (
    'BR-' || REGEXP_REPLACE(v_tenant_id, '[^A-Za-z0-9]', '', 'g') || '-HQ',
    v_company_id,
    'HQ-01',
    COALESCE(NULLIF(TRIM(p_company_name), ''), v_client.shop_name) || ' (Head Office)',
    TRUE,
    COALESCE(NULLIF(TRIM(p_owner_name), ''), v_client.owner_name),
    COALESCE(NULLIF(TRIM(p_phone), ''), v_client.phone),
    'active', NOW(), NOW()
  ) ON CONFLICT (company_id, branch_code) DO NOTHING;

  RETURN jsonb_build_object(
    'success', true,
    'tenant_id', v_tenant_id,
    'company_id', v_company_id,
    'reused', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_provision_supplier_tenant_mapping(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_provision_supplier_tenant_mapping(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT)
  TO service_role;

-- Replace Migration 053's direct clients.tenant_id equality so a Supplier ERP
-- record can reference the same client while preserving its Retailer tenant.
CREATE OR REPLACE FUNCTION public.fn_complete_first_login_activation(
  p_tenant_id TEXT,
  p_auth_user_id UUID,
  p_client_id TEXT
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant_id TEXT := TRIM(COALESCE(p_tenant_id, ''));
  v_company_count INTEGER := 0;
  v_profile_count INTEGER := 0;
  v_tenant_count INTEGER := 0;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required.' USING ERRCODE = '42501';
  END IF;

  IF v_tenant_id = '' OR p_auth_user_id IS NULL OR NULLIF(TRIM(COALESCE(p_client_id, '')), '') IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'Tenant ID, Auth user ID, and client ID are required.');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.tenants t
    WHERE t.id = v_tenant_id AND t.type = 'Supplier'
      AND t.app_access @> ARRAY['supplier_erp']::TEXT[]
      AND t.activation_status = 'pending_first_login'
  ) THEN
    RETURN json_build_object('success', false, 'error', 'Supplier ERP tenant not found or not authorized.');
  END IF;

  SELECT COUNT(*) INTO v_company_count
  FROM public.supplier_companies sc
  JOIN public.clients c ON c.id = sc.client_id
  WHERE sc.tenant_id = v_tenant_id
    AND sc.client_id = p_client_id
    AND c.business_type = 'supplier_distributor'
    AND (
      c.account_status = 'active'
      OR (
        c.account_status = 'demo'
        AND COALESCE(
          c.demo_expiry_date,
          (SELECT cs.expiry_date::DATE FROM public.client_subscriptions cs WHERE cs.client_id = c.id LIMIT 1)
        ) > CURRENT_DATE
      )
    );

  IF v_company_count <> 1 THEN
    RETURN json_build_object('success', false, 'error', 'Mapped active Supplier record not found.');
  END IF;

  UPDATE public.profiles p
  SET must_change_password = false, active = true, updated_at = now()
  WHERE p.id = p_auth_user_id
    AND p.tenant_id = v_tenant_id
    AND p.role = 'Admin'
    AND p.must_change_password IS TRUE;
  GET DIAGNOSTICS v_profile_count = ROW_COUNT;

  IF v_profile_count <> 1 THEN
    RETURN json_build_object('success', false, 'error', 'Matching Supplier Admin profile was not found.');
  END IF;

  UPDATE public.tenants
  SET activation_status = 'active', active = true, updated_at = now()
  WHERE id = v_tenant_id AND type = 'Supplier'
    AND app_access @> ARRAY['supplier_erp']::TEXT[]
    AND activation_status = 'pending_first_login';
  GET DIAGNOSTICS v_tenant_count = ROW_COUNT;

  IF v_tenant_count <> 1 THEN
    RAISE EXCEPTION 'Supplier tenant activation failed.';
  END IF;

  RETURN json_build_object(
    'success', true,
    'tenant_id', v_tenant_id,
    'activation_status', 'active',
    'must_change_password', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_complete_first_login_activation(TEXT, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_complete_first_login_activation(TEXT, UUID, TEXT)
  TO service_role;

-- Supplier demo access expires against the linked client row. These helpers
-- preserve the original clients.tenant_id while keeping all ERP reads/writes
-- scoped to the mapped Supplier company.
CREATE OR REPLACE FUNCTION public.fn_can_access_supplier_company(p_company_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_admin()
    OR EXISTS (
      SELECT 1
      FROM public.supplier_users su
      JOIN public.supplier_companies sc ON sc.id = su.company_id
      JOIN public.clients c ON c.id = sc.client_id
      LEFT JOIN public.client_subscriptions cs ON cs.client_id = c.id
      WHERE su.auth_user_id = auth.uid()
        AND su.is_active IS TRUE
        AND su.company_id = p_company_id
        AND sc.status IN ('trial', 'demo', 'active', 'expired')
        AND c.business_type = 'supplier_distributor'
        AND (
          c.account_status = 'active'
          OR (c.account_status = 'demo' AND COALESCE(c.demo_expiry_date, cs.expiry_date::DATE) > CURRENT_DATE)
        )
    );
$$;

CREATE OR REPLACE FUNCTION public.fn_can_access_supplier_branch(
  p_company_id TEXT,
  p_branch_id TEXT,
  p_allowed_roles TEXT[] DEFAULT ARRAY['supplier_owner', 'branch_manager', 'accountant', 'staff']
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_admin()
    OR EXISTS (
      SELECT 1
      FROM public.supplier_users su
      JOIN public.supplier_companies sc ON sc.id = su.company_id
      JOIN public.clients c ON c.id = sc.client_id
      LEFT JOIN public.client_subscriptions cs ON cs.client_id = c.id
      WHERE su.auth_user_id = auth.uid()
        AND su.is_active IS TRUE
        AND su.company_id = p_company_id
        AND sc.status IN ('trial', 'demo', 'active', 'expired')
        AND c.business_type = 'supplier_distributor'
        AND (
          c.account_status = 'active'
          OR (c.account_status = 'demo' AND COALESCE(c.demo_expiry_date, cs.expiry_date::DATE) > CURRENT_DATE)
        )
        AND (
          p_allowed_roles IS NULL
          OR lower(su.role) = ANY (SELECT lower(r) FROM unnest(p_allowed_roles) AS r)
        )
        AND (
          su.role = 'supplier_owner'
          OR su.branch_id IS NULL
          OR p_branch_id IS NULL
          OR su.branch_id = p_branch_id
        )
    );
$$;

REVOKE ALL ON FUNCTION public.fn_can_access_supplier_company(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_can_access_supplier_company(TEXT) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_can_access_supplier_branch(TEXT, TEXT, TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_can_access_supplier_branch(TEXT, TEXT, TEXT[]) TO authenticated, service_role;

COMMIT;
