-- ==============================================================================
-- RSP MEDIBILL PORTAL MIGRATION
-- File: supabase/migrations/portal/036_invoice_templates_and_share_tokens.sql
-- Purpose:
--   1. Per-tenant invoice template & QR customization (`shop_invoice_settings`)
--   2. Secure revocable & expirable customer invoice share tokens (`invoice_share_links`)
--   3. Anon-safe `SECURITY DEFINER` RPC `fn_get_shared_invoice(p_token)` returning
--      only sanitized invoice display snapshot (no `service_role` exposure,
--      no direct `sales` table anon SELECT, no purchase/margin/balance leaks).
-- ==============================================================================

BEGIN;

-- 1. Per-Tenant Invoice Template & Printing Settings
CREATE TABLE IF NOT EXISTS public.shop_invoice_settings (
  tenant_id  TEXT PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  settings   JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE public.shop_invoice_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.shop_invoice_settings FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.shop_invoice_settings TO authenticated, service_role;

DROP POLICY IF EXISTS shop_invoice_settings_superadmin_all ON public.shop_invoice_settings;
DROP POLICY IF EXISTS shop_invoice_settings_tenant_select ON public.shop_invoice_settings;
DROP POLICY IF EXISTS shop_invoice_settings_tenant_insert ON public.shop_invoice_settings;
DROP POLICY IF EXISTS shop_invoice_settings_tenant_update ON public.shop_invoice_settings;

CREATE POLICY shop_invoice_settings_superadmin_all
  ON public.shop_invoice_settings
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY shop_invoice_settings_tenant_select
  ON public.shop_invoice_settings
  FOR SELECT
  TO authenticated
  USING (
    public.is_authorized_tenant_user(
      tenant_id,
      ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier']
    )
  );

CREATE POLICY shop_invoice_settings_tenant_insert
  ON public.shop_invoice_settings
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_authorized_tenant_user(
      tenant_id,
      ARRAY['Admin', 'Manager']
    )
  );

CREATE POLICY shop_invoice_settings_tenant_update
  ON public.shop_invoice_settings
  FOR UPDATE
  TO authenticated
  USING (
    public.is_authorized_tenant_user(
      tenant_id,
      ARRAY['Admin', 'Manager']
    )
  )
  WITH CHECK (
    public.is_authorized_tenant_user(
      tenant_id,
      ARRAY['Admin', 'Manager']
    )
  );

-- 2. Cryptographically Hashed Customer Invoice Share Links
CREATE TABLE IF NOT EXISTS public.invoice_share_links (
  id               TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  sale_id          TEXT NOT NULL REFERENCES public.sales(id) ON DELETE CASCADE,
  token_hash       TEXT NOT NULL UNIQUE,
  invoice_snapshot JSONB NOT NULL,
  created_by       UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  expires_at       TIMESTAMPTZ,
  is_revoked       BOOLEAN NOT NULL DEFAULT FALSE,
  revoked_at       TIMESTAMPTZ,
  access_count     INTEGER NOT NULL DEFAULT 0,
  last_accessed_at TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),

  CONSTRAINT chk_invoice_share_token_hash_len CHECK (char_length(token_hash) = 64)
);

CREATE INDEX IF NOT EXISTS idx_invoice_share_links_tenant_sale
  ON public.invoice_share_links (tenant_id, sale_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_invoice_share_links_active_hash
  ON public.invoice_share_links (token_hash)
  WHERE is_revoked = FALSE;

ALTER TABLE public.invoice_share_links ENABLE ROW LEVEL SECURITY;

-- Strict Security: Anonymous clients NEVER read invoice_share_links directly.
REVOKE ALL ON TABLE public.invoice_share_links FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.invoice_share_links TO authenticated, service_role;

DROP POLICY IF EXISTS invoice_share_links_superadmin_all ON public.invoice_share_links;
DROP POLICY IF EXISTS invoice_share_links_tenant_select ON public.invoice_share_links;
DROP POLICY IF EXISTS invoice_share_links_tenant_insert ON public.invoice_share_links;
DROP POLICY IF EXISTS invoice_share_links_tenant_update ON public.invoice_share_links;

CREATE POLICY invoice_share_links_superadmin_all
  ON public.invoice_share_links
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY invoice_share_links_tenant_select
  ON public.invoice_share_links
  FOR SELECT
  TO authenticated
  USING (
    public.is_authorized_tenant_user(
      tenant_id,
      ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier']
    )
  );

CREATE POLICY invoice_share_links_tenant_insert
  ON public.invoice_share_links
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_authorized_tenant_user(
      tenant_id,
      ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier']
    )
  );

CREATE POLICY invoice_share_links_tenant_update
  ON public.invoice_share_links
  FOR UPDATE
  TO authenticated
  USING (
    public.is_authorized_tenant_user(
      tenant_id,
      ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier']
    )
  )
  WITH CHECK (
    public.is_authorized_tenant_user(
      tenant_id,
      ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier']
    )
  );

-- 3. Public Anon-Safe Token Verification RPC
CREATE OR REPLACE FUNCTION public.fn_get_shared_invoice(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_token TEXT := BTRIM(COALESCE(p_token, ''));
  v_hash        TEXT;
  v_row         public.invoice_share_links%ROWTYPE;
BEGIN
  IF char_length(v_clean_token) < 20 THEN
    RETURN jsonb_build_object('valid', FALSE, 'reason', 'not_found');
  END IF;

  v_hash := encode(sha256(convert_to(v_clean_token, 'UTF8')), 'hex');

  SELECT *
  INTO v_row
  FROM public.invoice_share_links
  WHERE token_hash = v_hash
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', FALSE, 'reason', 'not_found');
  END IF;

  IF v_row.is_revoked THEN
    RETURN jsonb_build_object('valid', FALSE, 'reason', 'revoked');
  END IF;

  IF v_row.expires_at IS NOT NULL AND v_row.expires_at <= clock_timestamp() THEN
    RETURN jsonb_build_object('valid', FALSE, 'reason', 'expired');
  END IF;

  UPDATE public.invoice_share_links
  SET access_count = COALESCE(access_count, 0) + 1,
      last_accessed_at = clock_timestamp()
  WHERE id = v_row.id;

  RETURN jsonb_build_object(
    'valid', TRUE,
    'expires_at', v_row.expires_at,
    'created_at', v_row.created_at,
    'invoice', v_row.invoice_snapshot
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_get_shared_invoice(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_get_shared_invoice(TEXT) TO anon, authenticated, service_role;

-- 4. Revoke All Active Share Links for a Specific Sale (Tenant Isolated)
CREATE OR REPLACE FUNCTION public.fn_revoke_invoice_share_links(
  p_tenant_id TEXT,
  p_sale_id   TEXT
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_tenant TEXT := BTRIM(COALESCE(p_tenant_id, ''));
  v_clean_sale   TEXT := BTRIM(COALESCE(p_sale_id, ''));
  v_uid          UUID := auth.uid();
  v_count        INTEGER := 0;
BEGIN
  IF v_clean_tenant = '' OR v_clean_sale = '' THEN
    RETURN 0;
  END IF;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF NOT public.is_admin()
     AND NOT public.is_authorized_tenant_user(
       v_clean_tenant,
       ARRAY['Admin', 'Manager', 'Pharmacist', 'Cashier']
     ) THEN
    RAISE EXCEPTION 'Unauthorized: Cannot revoke invoice share links for tenant %.', v_clean_tenant;
  END IF;

  UPDATE public.invoice_share_links
  SET is_revoked = TRUE,
      revoked_at = clock_timestamp()
  WHERE tenant_id = v_clean_tenant
    AND sale_id = v_clean_sale
    AND is_revoked = FALSE;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_revoke_invoice_share_links(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_revoke_invoice_share_links(TEXT, TEXT) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
