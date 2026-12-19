-- ==============================================================================
-- MIGRATION 012: Partner Wallet Ledger, Commission Sequence & Stage 5 Bonus RPC
-- Location: supabase/migrations/portal/012_partner_wallet_bonus.sql
--
-- VERIFIED PRODUCTION SCHEMA BASELINE:
--   - public.is_admin() and public.get_auth_partner_id() exist.
--   - public.seq_partner_id and public.seq_client_id exist (MUST NOT BE MODIFIED).
--   - public.seq_commission_id and public.fn_generate_commission_id() do not exist.
--   - public.referral_commissions exists (0 rows, id TEXT NOT NULL without default,
--     existing UNIQUE index referral_commissions_client_id_key on client_id).
--   - public.clients has NOT NULL installation_stage_idx, installation_status,
--     and updated_at (no archived_at column).
--   - public.referral_partners has NOT NULL updated_at, and lacks wallet_balance /
--     total_earnings columns.
--   - public.partner_wallet_transactions does not exist.
--
-- PURPOSE & RULES:
--   1. Create seq_commission_id (START WITH 1001) & restricted fn_generate_commission_id().
--   2. Create partner_wallet_transactions ledger table with strict FKs, checks & unique reference_id.
--   3. Add wallet_balance & total_earnings to referral_partners with safe 0.00 defaults.
--   4. Apply least-privilege RLS and grants after inspecting for permissive policies.
--   5. Implement atomic, idempotent fn_credit_stage5_partner_bonus() crediting ₹1,000 once
--      only when a locked active client reaches exact Stage 5 ('active_customer') under an
--      active referring partner.
--   6. Do NOT create duplicate unique indexes on referral_commissions.client_id.
--   7. Do NOT auto-credit any historical Stage 5 clients.
--   8. DO NOT EXECUTE on production without explicit DBA / Super Admin authorization.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Commission Sequence & Generator Function (Does NOT alter partner/client seqs)
-- ------------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.seq_commission_id
  START WITH 1001
  INCREMENT BY 1
  MINVALUE 1001;

REVOKE ALL ON SEQUENCE public.seq_commission_id FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.seq_commission_id TO service_role;

CREATE OR REPLACE FUNCTION public.fn_generate_commission_id()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT (
    public.is_admin()
    OR COALESCE(auth.role(), '') = 'service_role'
    OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
    OR (session_user IN ('postgres', 'supabase_admin', 'service_role') AND auth.uid() IS NULL)
  ) THEN
    RAISE EXCEPTION 'Unauthorized: only Super Admin or service_role can generate commission IDs.'
      USING ERRCODE = '42501';
  END IF;

  RETURN 'COMM' || nextval('public.seq_commission_id')::text;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_generate_commission_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_generate_commission_id() TO service_role;

-- ------------------------------------------------------------------------------
-- 2. Partner Wallet Columns on referral_partners (Safe Non-Null Defaults)
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'referral_partners'
      AND column_name = 'wallet_balance'
  ) THEN
    ALTER TABLE public.referral_partners
      ADD COLUMN wallet_balance NUMERIC(12, 2) NOT NULL DEFAULT 0.00
      CONSTRAINT chk_referral_partners_wallet_balance_non_negative CHECK (wallet_balance >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'referral_partners'
      AND column_name = 'total_earnings'
  ) THEN
    ALTER TABLE public.referral_partners
      ADD COLUMN total_earnings NUMERIC(12, 2) NOT NULL DEFAULT 0.00
      CONSTRAINT chk_referral_partners_total_earnings_non_negative CHECK (total_earnings >= 0);
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 3. Financial Ledger Table: public.partner_wallet_transactions
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.partner_wallet_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id TEXT NOT NULL REFERENCES public.referral_partners(id) ON DELETE RESTRICT,
  client_id TEXT REFERENCES public.clients(id) ON DELETE RESTRICT,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  type TEXT NOT NULL CHECK (type IN ('credit', 'debit', 'adjustment')),
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('pending', 'completed', 'failed', 'reversed')),
  description TEXT,
  reference_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_partner_wallet_ref_id
  ON public.partner_wallet_transactions (reference_id)
  WHERE reference_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_partner_wallet_tx_partner_created
  ON public.partner_wallet_transactions (partner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_partner_wallet_tx_client_id
  ON public.partner_wallet_transactions (client_id)
  WHERE client_id IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 4. Least-Privilege Grants & RLS (Inspecting for Permissive Policies First)
-- ------------------------------------------------------------------------------
-- Explicitly revoke all privileges from PUBLIC, anon, and authenticated first,
-- then grant SELECT ONLY to authenticated so partners (and any direct table client)
-- can never INSERT, UPDATE, or DELETE financial ledger rows. All ledger mutations
-- happen exclusively inside SECURITY DEFINER RPCs or via service_role.
REVOKE ALL ON TABLE public.partner_wallet_transactions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.partner_wallet_transactions TO authenticated;
GRANT ALL ON TABLE public.partner_wallet_transactions TO service_role;

ALTER TABLE public.partner_wallet_transactions ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  pol RECORD;
BEGIN
  -- Remove any existing policies on partner_wallet_transactions before creating strict ones
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'partner_wallet_transactions'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.partner_wallet_transactions;', pol.policyname);
    RAISE NOTICE 'Dropped pre-existing policy % on public.partner_wallet_transactions', pol.policyname;
  END LOOP;

  -- Inspect referral_commissions for overly permissive policies without touching valid ones
  FOR pol IN
    SELECT policyname, roles::text AS roles_txt, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'referral_commissions'
      AND (
        'anon' = ANY(roles)
        OR 'public' = ANY(roles)
        OR trim(coalesce(qual, '')) = 'true'
        OR trim(coalesce(with_check, '')) = 'true'
      )
  LOOP
    RAISE WARNING 'Permissive policy detected on public.referral_commissions (% roles=%, qual=%, with_check=%). Review/drop manually if unintended.',
      pol.policyname, pol.roles_txt, pol.qual, pol.with_check;
  END LOOP;
END $$;

CREATE POLICY "admin_all_partner_wallet_transactions"
  ON public.partner_wallet_transactions
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "partner_select_own_wallet_transactions"
  ON public.partner_wallet_transactions
  FOR SELECT
  TO authenticated
  USING (
    public.get_auth_partner_id() IS NOT NULL
    AND partner_id = public.get_auth_partner_id()
  );

-- Note: Do NOT add a duplicate unique index on public.referral_commissions.client_id.
-- Production already enforces uniqueness via referral_commissions_client_id_key.

-- ------------------------------------------------------------------------------
-- 5. Atomic Stage 5 Referral Bonus RPC (₹1,000 Exactly Once Per Eligible Shop)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_credit_stage5_partner_bonus(
  p_client_id TEXT,
  p_partner_id TEXT,
  p_technician TEXT DEFAULT NULL
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_client_id TEXT := TRIM(COALESCE(p_client_id, ''));
  v_partner_id TEXT := TRIM(COALESCE(p_partner_id, ''));
  v_tech TEXT := NULLIF(TRIM(COALESCE(p_technician, '')), '');
  v_ref_id TEXT;
  v_client RECORD;
  v_partner RECORD;
  v_existing_tx RECORD;
  v_existing_comm RECORD;
  v_tx_found BOOLEAN := false;
  v_comm_found BOOLEAN := false;
  v_tx_id UUID;
  v_comm_id TEXT;
  v_current_balance NUMERIC(12, 2);
  v_new_balance NUMERIC(12, 2);
  v_bonus_amount CONSTANT NUMERIC(12, 2) := 1000.00;
BEGIN
  -- 1. Strict Authorization Check (Admin or service_role only)
  IF NOT (
    public.is_admin()
    OR COALESCE(auth.role(), '') = 'service_role'
    OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
    OR (session_user IN ('postgres', 'supabase_admin', 'service_role') AND auth.uid() IS NULL)
  ) THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin or service_role privilege required.'
      USING ERRCODE = '42501';
  END IF;

  -- 2. Validate Required Parameters
  IF v_client_id = '' THEN
    RETURN json_build_object('success', false, 'credited', false, 'error', 'Client ID is required.');
  END IF;

  IF v_partner_id = '' THEN
    RETURN json_build_object('success', false, 'credited', false, 'error', 'Partner ID is required.');
  END IF;

  v_ref_id := 'BONUS-S5-' || v_client_id;

  -- 3. Lock & Validate Client Record First (Deterministic lock order: clients -> referral_partners)
  SELECT id, shop_name, partner_id, installation_stage_idx, installation_status
  INTO v_client
  FROM public.clients
  WHERE id = v_client_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'credited', false, 'error', 'Client record not found.');
  END IF;

  IF v_client.partner_id IS NULL OR TRIM(v_client.partner_id) <> v_partner_id THEN
    RETURN json_build_object(
      'success', false,
      'credited', false,
      'error', 'Client does not belong to the specified referral partner.'
    );
  END IF;

  -- Exact Stage 5 Active Customer validation
  IF COALESCE(v_client.installation_stage_idx, 0) <> 5
     OR LOWER(TRIM(COALESCE(v_client.installation_status, ''))) <> 'active_customer' THEN
    RETURN json_build_object(
      'success', false,
      'credited', false,
      'error', 'Client is not at Stage 5 (installation_stage_idx = 5 AND installation_status = active_customer).'
    );
  END IF;

  -- 4. Lock & Validate Referring Partner Record
  SELECT id, status, COALESCE(wallet_balance, 0.00) AS wallet_balance
  INTO v_partner
  FROM public.referral_partners
  WHERE id = v_partner_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'credited', false, 'error', 'Partner record not found.');
  END IF;

  IF LOWER(TRIM(COALESCE(v_partner.status, ''))) <> 'active' THEN
    RETURN json_build_object('success', false, 'credited', false, 'error', 'Partner account is not active.');
  END IF;

  v_current_balance := v_partner.wallet_balance;

  -- 5. Strict Idempotency & Cross-Ledger Reconciliation Check
  SELECT id, partner_id, client_id, amount, reference_id, status
  INTO v_existing_tx
  FROM public.partner_wallet_transactions
  WHERE reference_id = v_ref_id
  LIMIT 1;
  v_tx_found := FOUND;

  SELECT id, partner_id, client_id, amount, status
  INTO v_existing_comm
  FROM public.referral_commissions
  WHERE client_id = v_client_id
  LIMIT 1;
  v_comm_found := FOUND;

  IF v_tx_found AND NOT v_comm_found THEN
    RETURN json_build_object(
      'success', false,
      'credited', false,
      'already_credited', false,
      'reconciliation_required', true,
      'reference_id', v_ref_id,
      'transaction_id', v_existing_tx.id,
      'error', 'Reconciliation required: wallet transaction (' || v_existing_tx.id::text || ') exists for ' || v_ref_id || ' without a matching referral_commissions record.'
    );
  END IF;

  IF NOT v_tx_found AND v_comm_found THEN
    RETURN json_build_object(
      'success', false,
      'credited', false,
      'already_credited', false,
      'reconciliation_required', true,
      'reference_id', v_ref_id,
      'commission_id', v_existing_comm.id,
      'error', 'Reconciliation required: referral commission (' || v_existing_comm.id || ') exists for client ' || v_client_id || ' without a matching partner_wallet_transactions record.'
    );
  END IF;

  IF v_tx_found AND v_comm_found THEN
    IF TRIM(COALESCE(v_existing_tx.partner_id, '')) <> v_partner_id
       OR TRIM(COALESCE(v_existing_comm.partner_id, '')) <> v_partner_id
       OR TRIM(COALESCE(v_existing_tx.client_id, '')) <> v_client_id
       OR TRIM(COALESCE(v_existing_comm.client_id, '')) <> v_client_id
       OR COALESCE(v_existing_tx.amount, -1) <> v_bonus_amount
       OR COALESCE(v_existing_comm.amount, -1) <> v_bonus_amount
       OR COALESCE(v_existing_tx.reference_id, '') <> v_ref_id THEN
      RETURN json_build_object(
        'success', false,
        'credited', false,
        'already_credited', false,
        'reconciliation_required', true,
        'reference_id', v_ref_id,
        'transaction_id', v_existing_tx.id,
        'commission_id', v_existing_comm.id,
        'error', 'Reconciliation required: existing wallet transaction and referral commission do not consistently match partner_id, client_id, amount (₹1,000), and reference_id.'
      );
    END IF;

    RETURN json_build_object(
      'success', true,
      'credited', false,
      'already_credited', true,
      'bonus_amount', v_bonus_amount,
      'reference_id', v_ref_id,
      'transaction_id', v_existing_tx.id,
      'commission_id', v_existing_comm.id,
      'partner_id', v_partner_id,
      'wallet_balance', v_current_balance,
      'message', 'Stage 5 bonus has already been credited and verified across wallet and commission ledgers.'
    );
  END IF;

  -- 6. Atomic Subtransaction: Wallet Ledger + Referral Commission + Partner Totals
  BEGIN
    v_comm_id := public.fn_generate_commission_id();

    INSERT INTO public.partner_wallet_transactions (
      partner_id,
      client_id,
      amount,
      type,
      status,
      description,
      reference_id,
      created_at,
      updated_at
    ) VALUES (
      v_partner_id,
      v_client_id,
      v_bonus_amount,
      'credit',
      'completed',
      'Stage 5 Active Customer Bonus - ' || COALESCE(NULLIF(TRIM(v_client.shop_name), ''), v_client_id) ||
        COALESCE(' (Tech: ' || v_tech || ')', ''),
      v_ref_id,
      now(),
      now()
    )
    RETURNING id INTO v_tx_id;

    INSERT INTO public.referral_commissions (
      id,
      partner_id,
      client_id,
      amount,
      status,
      trigger_reason,
      notes,
      created_at,
      updated_at
    ) VALUES (
      v_comm_id,
      v_partner_id,
      v_client_id,
      v_bonus_amount,
      'available',
      'stage5_active_customer',
      'Automatic ₹1,000 bonus on Stage 5 active customer activation (Ref: ' || v_ref_id || ')',
      now(),
      now()
    );

    v_new_balance := v_current_balance + v_bonus_amount;

    UPDATE public.referral_partners
    SET wallet_balance = v_new_balance,
        total_earnings = COALESCE(total_earnings, 0.00) + v_bonus_amount,
        updated_at = now()
    WHERE id = v_partner_id;

    RETURN json_build_object(
      'success', true,
      'credited', true,
      'already_credited', false,
      'bonus_amount', v_bonus_amount,
      'reference_id', v_ref_id,
      'transaction_id', v_tx_id,
      'commission_id', v_comm_id,
      'partner_id', v_partner_id,
      'previous_balance', v_current_balance,
      'new_wallet_balance', v_new_balance
    );
  EXCEPTION
    WHEN unique_violation THEN
      -- Concurrent race safety: failed subtransaction rolled back; inspect both ledgers before responding
      SELECT id, partner_id, client_id, amount, reference_id, status
      INTO v_existing_tx
      FROM public.partner_wallet_transactions
      WHERE reference_id = v_ref_id
      LIMIT 1;
      v_tx_found := FOUND;

      SELECT id, partner_id, client_id, amount, status
      INTO v_existing_comm
      FROM public.referral_commissions
      WHERE client_id = v_client_id
      LIMIT 1;
      v_comm_found := FOUND;

      IF v_tx_found AND v_comm_found
         AND TRIM(COALESCE(v_existing_tx.partner_id, '')) = v_partner_id
         AND TRIM(COALESCE(v_existing_comm.partner_id, '')) = v_partner_id
         AND TRIM(COALESCE(v_existing_tx.client_id, '')) = v_client_id
         AND TRIM(COALESCE(v_existing_comm.client_id, '')) = v_client_id
         AND COALESCE(v_existing_tx.amount, -1) = v_bonus_amount
         AND COALESCE(v_existing_comm.amount, -1) = v_bonus_amount
         AND COALESCE(v_existing_tx.reference_id, '') = v_ref_id THEN
        RETURN json_build_object(
          'success', true,
          'credited', false,
          'already_credited', true,
          'bonus_amount', v_bonus_amount,
          'reference_id', v_ref_id,
          'transaction_id', v_existing_tx.id,
          'commission_id', v_existing_comm.id,
          'partner_id', v_partner_id,
          'wallet_balance', v_current_balance,
          'message', 'Concurrent call safely handled: Stage 5 bonus was already credited.'
        );
      END IF;

      RETURN json_build_object(
        'success', false,
        'credited', false,
        'already_credited', false,
        'reconciliation_required', true,
        'reference_id', v_ref_id,
        'transaction_id', CASE WHEN v_tx_found THEN v_existing_tx.id ELSE NULL END,
        'commission_id', CASE WHEN v_comm_found THEN v_existing_comm.id ELSE NULL END,
        'error', 'Reconciliation required after unique constraint conflict: wallet and commission records are incomplete or mismatched.'
      );
  END;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_credit_stage5_partner_bonus(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_credit_stage5_partner_bonus(TEXT, TEXT, TEXT) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 6. Explicit Function Ownership (postgres) & Internal EXECUTE Verification
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  -- Set ownership of sequence and both functions to postgres when deployment role permits
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres')
     AND pg_has_role(current_user, 'postgres', 'MEMBER') THEN
    ALTER SEQUENCE public.seq_commission_id OWNER TO postgres;
    ALTER FUNCTION public.fn_generate_commission_id() OWNER TO postgres;
    ALTER FUNCTION public.fn_credit_stage5_partner_bonus(TEXT, TEXT, TEXT) OWNER TO postgres;
  END IF;
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Deployment role "%" cannot reassign ownership to postgres; preserving deployer ownership and enforcing explicit internal grants.', current_user;
END $$;

DO $$
DECLARE
  v_rpc_owner TEXT;
  v_gen_owner TEXT;
BEGIN
  SELECT pg_get_userbyid(proowner)
  INTO v_rpc_owner
  FROM pg_proc
  WHERE oid = 'public.fn_credit_stage5_partner_bonus(text,text,text)'::regprocedure;

  SELECT pg_get_userbyid(proowner)
  INTO v_gen_owner
  FROM pg_proc
  WHERE oid = 'public.fn_generate_commission_id()'::regprocedure;

  IF v_rpc_owner IS NULL OR v_gen_owner IS NULL THEN
    RAISE EXCEPTION 'Required functions were not found in pg_proc after Migration 012 creation.';
  END IF;

  -- Enforce strict revocation on PUBLIC, anon, authenticated before explicit role grants
  REVOKE ALL ON SEQUENCE public.seq_commission_id FROM PUBLIC, anon, authenticated;
  REVOKE ALL ON FUNCTION public.fn_generate_commission_id() FROM PUBLIC, anon, authenticated;
  REVOKE ALL ON FUNCTION public.fn_credit_stage5_partner_bonus(TEXT, TEXT, TEXT) FROM PUBLIC, anon;

  -- Grant minimum required privileges to service_role and internal RPC/generator owners
  GRANT USAGE, SELECT ON SEQUENCE public.seq_commission_id TO service_role;
  GRANT EXECUTE ON FUNCTION public.fn_generate_commission_id() TO service_role;
  GRANT EXECUTE ON FUNCTION public.fn_credit_stage5_partner_bonus(TEXT, TEXT, TEXT) TO authenticated, service_role;

  IF v_rpc_owner NOT IN ('PUBLIC', 'anon', 'authenticated', 'service_role') THEN
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.fn_generate_commission_id() TO %I;', v_rpc_owner);
  END IF;

  IF v_gen_owner NOT IN ('PUBLIC', 'anon', 'authenticated', 'service_role') THEN
    EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE public.seq_commission_id TO %I;', v_gen_owner);
  END IF;

  -- Verify complete internal privilege chain
  IF NOT has_function_privilege(v_rpc_owner, 'public.fn_generate_commission_id()', 'EXECUTE') THEN
    RAISE EXCEPTION 'Security/privilege check failed: owner "%" of fn_credit_stage5_partner_bonus lacks EXECUTE on fn_generate_commission_id().', v_rpc_owner;
  END IF;

  IF NOT has_sequence_privilege(v_gen_owner, 'public.seq_commission_id', 'USAGE') THEN
    RAISE EXCEPTION 'Security/privilege check failed: owner "%" of fn_generate_commission_id() lacks USAGE on seq_commission_id.', v_gen_owner;
  END IF;

  RAISE NOTICE 'Verified Migration 012 ownership & privilege model: fn_credit_stage5_partner_bonus owner=%, fn_generate_commission_id owner=%.',
    v_rpc_owner, v_gen_owner;
END $$;

NOTIFY pgrst, 'reload schema';

-- ==============================================================================
-- NON-DESTRUCTIVE ROLLBACK PLAN (PRESERVES ALL FINANCIAL LEDGER DATA)
-- ==============================================================================
-- If this migration must be rolled back after deployment, DO NOT drop or
-- truncate public.partner_wallet_transactions, public.referral_commissions,
-- or referral_partners.wallet_balance / total_earnings if any credits exist.
-- Instead, disable bonus crediting and revoke execute permissions safely:
--
--   REVOKE ALL ON FUNCTION public.fn_credit_stage5_partner_bonus(TEXT, TEXT, TEXT)
--     FROM PUBLIC, anon, authenticated;
--   DROP FUNCTION IF EXISTS public.fn_credit_stage5_partner_bonus(TEXT, TEXT, TEXT);
--   REVOKE ALL ON FUNCTION public.fn_generate_commission_id()
--     FROM PUBLIC, anon, authenticated;
--   -- Only if zero rows exist in partner_wallet_transactions & referral_commissions
--   -- and ledger retention is confirmed unnecessary:
--   -- DROP POLICY IF EXISTS "partner_select_own_wallet_transactions" ON public.partner_wallet_transactions;
--   -- DROP POLICY IF EXISTS "admin_all_partner_wallet_transactions" ON public.partner_wallet_transactions;
--   -- DROP FUNCTION IF EXISTS public.fn_generate_commission_id();
--   -- DROP SEQUENCE IF EXISTS public.seq_commission_id;
-- ==============================================================================
