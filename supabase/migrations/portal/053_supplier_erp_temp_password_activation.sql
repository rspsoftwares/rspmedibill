-- =============================================================================
-- MIGRATION 053: Supplier ERP First-Login Activation
-- Retailer workflow is preserved.
-- Supplier activation happens only after the Supplier Admin changes password.
-- =============================================================================

BEGIN;

-- Keep existing and future Retailer records active by default.
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS activation_status TEXT NOT NULL DEFAULT 'active';

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS activation_status TEXT NOT NULL DEFAULT 'active';

-- Supplier ERP access is represented explicitly on tenants. This column was
-- absent from the earlier portal migrations, so add it before using it below.
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS app_access TEXT[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE public.clients
  ALTER COLUMN activation_status SET DEFAULT 'active';

ALTER TABLE public.tenants
  ALTER COLUMN activation_status SET DEFAULT 'active';

-- Supplier-only activation RPC.
-- Remove the earlier two-argument Supplier activation overload if it exists;
-- it cannot bind activation to a specific client and must not remain callable.
DROP FUNCTION IF EXISTS public.fn_complete_first_login_activation(TEXT, UUID);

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
  v_profile_count INTEGER := 0;
  v_client_count INTEGER := 0;
  v_tenant_count INTEGER := 0;
BEGIN
  -- Service-role only.
  IF NOT (
    COALESCE(auth.role(), '') = 'service_role'
    OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
  ) THEN
    RAISE EXCEPTION 'Service role required.'
      USING ERRCODE = '42501';
  END IF;

  IF v_tenant_id = '' OR p_auth_user_id IS NULL OR NULLIF(TRIM(COALESCE(p_client_id, '')), '') IS NULL THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Tenant ID, Auth user ID, and client ID are required.'
    );
  END IF;

  -- Confirm this is a Supplier ERP tenant.
  IF NOT EXISTS (
    SELECT 1
    FROM public.tenants t
    WHERE t.id = v_tenant_id
      AND t.type = 'Supplier'
      AND t.app_access @> ARRAY['supplier_erp']::text[]
      AND t.activation_status = 'pending_first_login'
  ) THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Supplier ERP tenant not found or not authorized.'
    );
  END IF;

  -- Confirm a Supplier client belongs to this tenant.
  SELECT COUNT(*)
  INTO v_client_count
  FROM public.clients c
  WHERE c.id = p_client_id
    AND c.tenant_id = v_tenant_id
    AND c.business_type = 'supplier_distributor'
    AND c.activation_status = 'pending_first_login';

  IF v_client_count <> 1 THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Supplier client record not found.'
    );
  END IF;

  -- Update only the exact Supplier Admin profile.
  UPDATE public.profiles p
  SET must_change_password = false,
      active = true,
      updated_at = now()
  WHERE p.id = p_auth_user_id
    AND p.tenant_id = v_tenant_id
    AND p.role = 'Admin'
    AND p.must_change_password IS TRUE;

  GET DIAGNOSTICS v_profile_count = ROW_COUNT;

  IF v_profile_count <> 1 THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Matching Supplier Admin profile was not found.'
    );
  END IF;

  UPDATE public.tenants
  SET activation_status = 'active',
      active = true,
      updated_at = now()
  WHERE id = v_tenant_id
    AND type = 'Supplier'
    AND app_access @> ARRAY['supplier_erp']::text[]
    AND activation_status = 'pending_first_login';

  GET DIAGNOSTICS v_tenant_count = ROW_COUNT;

  IF v_tenant_count <> 1 THEN
    RAISE EXCEPTION 'Supplier tenant activation failed.';
  END IF;

  UPDATE public.clients
  SET activation_status = 'active',
      updated_at = now()
  WHERE tenant_id = v_tenant_id
    AND id = p_client_id
    AND business_type = 'supplier_distributor'
    AND activation_status = 'pending_first_login';

  GET DIAGNOSTICS v_client_count = ROW_COUNT;

  IF v_client_count = 0 THEN
    RAISE EXCEPTION 'Supplier client activation failed.';
  END IF;

  RETURN json_build_object(
    'success', true,
    'tenant_id', v_tenant_id,
    'activation_status', 'active',
    'must_change_password', false
  );
END;
$$;

REVOKE ALL ON FUNCTION
  public.fn_complete_first_login_activation(TEXT, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.fn_complete_first_login_activation(TEXT, UUID, TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
