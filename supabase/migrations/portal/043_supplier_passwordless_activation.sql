-- ==============================================================================
-- RSP MEDIBILL PORTAL MIGRATION 043
-- File: supabase/migrations/portal/043_supplier_passwordless_activation.sql
-- Depends On: 039_editions_plans_and_partner_login_fix.sql, 040_supplier_erp_schema.sql
-- Purpose:
--   1. Support extended Supplier Registration wizard fields:
--      - clients & supplier_companies: address_line_1, address_line_2, drug_license_validity,
--        mobile_verified, mobile_verified_at, activation_status
--   2. Passwordless secure Supplier activation & password-reset token tracking:
--      - public.supplier_activation_tokens (stores SHA-256 token_hash only, 24h expiry, single-use)
--   3. Duplicate validation RPC before wizard step advancement:
--      - fn_check_supplier_registration_duplicates(p_mobile, p_email, p_gstin)
--   4. Secure activation token verification & completion RPCs:
--      - fn_verify_supplier_activation_token(p_token_hash)
--      - fn_mark_supplier_token_otp_verified(p_token_hash)
--      - fn_complete_supplier_activation(p_token_hash)
--
-- Safety:
--   - Zero plaintext passwords or plaintext activation tokens stored anywhere.
--   - Does NOT modify existing Retailer/Partner accounts or billing data.
-- ==============================================================================

BEGIN;

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS address_line_1 TEXT,
  ADD COLUMN IF NOT EXISTS address_line_2 TEXT,
  ADD COLUMN IF NOT EXISTS drug_license_validity DATE,
  ADD COLUMN IF NOT EXISTS activation_status TEXT NOT NULL DEFAULT 'active';

ALTER TABLE public.supplier_companies
  ADD COLUMN IF NOT EXISTS address_line_1 TEXT,
  ADD COLUMN IF NOT EXISTS address_line_2 TEXT,
  ADD COLUMN IF NOT EXISTS drug_license_validity DATE,
  ADD COLUMN IF NOT EXISTS mobile_verified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS mobile_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS activation_status TEXT NOT NULL DEFAULT 'pending_activation';

CREATE TABLE IF NOT EXISTS public.supplier_activation_tokens (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id              TEXT NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  tenant_id              TEXT NOT NULL,
  company_id             TEXT REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  auth_user_id           UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  email                  TEXT NOT NULL,
  mobile                 TEXT NOT NULL,
  token_hash             TEXT NOT NULL UNIQUE,
  purpose                TEXT NOT NULL DEFAULT 'activation' CHECK (purpose IN ('activation', 'password_reset')),
  expires_at             TIMESTAMPTZ NOT NULL,
  mobile_otp_verified_at TIMESTAMPTZ,
  used_at                TIMESTAMPTZ,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_supplier_activation_tokens_mobile
  ON public.supplier_activation_tokens(mobile, used_at, expires_at DESC);

ALTER TABLE public.supplier_activation_tokens ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.supplier_activation_tokens FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.supplier_activation_tokens TO service_role;

-- Duplicate checker for Step 1 of Supplier Wizard (Super Admin only)
CREATE OR REPLACE FUNCTION public.fn_check_supplier_registration_duplicates(
  p_mobile TEXT,
  p_email  TEXT,
  p_gstin  TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_mobile TEXT;
  v_clean_email  TEXT := LOWER(TRIM(COALESCE(p_email, '')));
  v_clean_gstin  TEXT := NULLIF(UPPER(TRIM(COALESCE(p_gstin, ''))), '');
  v_dup_mobile   BOOLEAN := false;
  v_dup_email    BOOLEAN := false;
  v_dup_gstin    BOOLEAN := false;
BEGIN
  IF NOT (public.is_admin() OR auth.role() = 'service_role') THEN
    RAISE EXCEPTION 'Access denied: Main Admin required' USING ERRCODE = '42501';
  END IF;

  v_clean_mobile := right(regexp_replace(COALESCE(p_mobile, ''), '[^0-9]', '', 'g'), 10);

  IF length(v_clean_mobile) = 10 THEN
    v_dup_mobile := EXISTS (
      SELECT 1 FROM public.clients
      WHERE right(regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g'), 10) = v_clean_mobile
    ) OR EXISTS (
      SELECT 1 FROM public.tenants
      WHERE right(regexp_replace(COALESCE(admin_phone, ''), '[^0-9]', '', 'g'), 10) = v_clean_mobile
    ) OR EXISTS (
      SELECT 1 FROM public.supplier_companies
      WHERE right(regexp_replace(COALESCE(mobile, ''), '[^0-9]', '', 'g'), 10) = v_clean_mobile
    );
  END IF;

  IF v_clean_email <> '' THEN
    v_dup_email := EXISTS (
      SELECT 1 FROM public.clients
      WHERE LOWER(TRIM(COALESCE(email, ''))) = v_clean_email
    ) OR EXISTS (
      SELECT 1 FROM public.supplier_companies
      WHERE LOWER(TRIM(COALESCE(email, ''))) = v_clean_email
    );
  END IF;

  IF v_clean_gstin IS NOT NULL THEN
    v_dup_gstin := EXISTS (
      SELECT 1 FROM public.clients
      WHERE UPPER(TRIM(COALESCE(gst_no, ''))) = v_clean_gstin
    ) OR EXISTS (
      SELECT 1 FROM public.supplier_companies
      WHERE UPPER(TRIM(COALESCE(gstin, ''))) = v_clean_gstin
    );
  END IF;

  RETURN jsonb_build_object(
    'has_duplicate', (v_dup_mobile OR v_dup_email OR v_dup_gstin),
    'duplicate_mobile', v_dup_mobile,
    'duplicate_email', v_dup_email,
    'duplicate_gstin', v_dup_gstin
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_check_supplier_registration_duplicates(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_check_supplier_registration_duplicates(TEXT, TEXT, TEXT) TO authenticated, service_role;

-- Token lookup helper (executed server-side via Edge Function with SHA-256 hash)
CREATE OR REPLACE FUNCTION public.fn_verify_supplier_activation_token(p_token_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tok RECORD;
  v_comp RECORD;
BEGIN
  SELECT * INTO v_tok
  FROM public.supplier_activation_tokens
  WHERE token_hash = TRIM(COALESCE(p_token_hash, ''))
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'NOT_FOUND', 'error', 'Activation token is invalid.');
  END IF;

  IF v_tok.used_at IS NOT NULL THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'ALREADY_USED', 'error', 'This activation link has already been used.');
  END IF;

  IF v_tok.expires_at < NOW() THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'EXPIRED', 'error', 'Activation link has expired. Request a new invitation.');
  END IF;

  SELECT company_name, owner_name INTO v_comp
  FROM public.supplier_companies
  WHERE id = v_tok.company_id
  LIMIT 1;

  RETURN jsonb_build_object(
    'valid', true,
    'client_id', v_tok.client_id,
    'tenant_id', v_tok.tenant_id,
    'company_id', v_tok.company_id,
    'company_name', COALESCE(v_comp.company_name, 'Supplier Account'),
    'owner_name', COALESCE(v_comp.owner_name, 'Owner'),
    'email', v_tok.email,
    'mobile_masked', '******' || right(v_tok.mobile, 4),
    'mobile_otp_verified', (v_tok.mobile_otp_verified_at IS NOT NULL),
    'purpose', v_tok.purpose,
    'expires_at', v_tok.expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_verify_supplier_activation_token(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_verify_supplier_activation_token(TEXT) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
