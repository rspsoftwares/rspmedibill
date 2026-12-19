-- ==============================================================================
-- MIGRATION 046: Authoritative Subscription Payments Ledger & Stage 5 Bonus
-- Location: supabase/migrations/portal/046_payment_verified_stage5_bonus.sql
-- Depends On: 012_partner_wallet_bonus.sql, 039_editions_plans_and_partner_login_fix.sql
--
-- VERIFIED PRODUCTION SCHEMA RULES:
--   - public.clients has: id, partner_id, plan_id, account_status,
--     installation_stage_idx, installation_status, paid_subscription_start,
--     subscription_expires_at, renewal_status, updated_at.
--   - public.clients DOES NOT have payment_status or last_payment_date.
--   - public.subscription_plans has: id, name, price, billing_cycle, duration_days,
--     default_partner_bonus, active.
--   - No dedicated subscription payment table exists in production yet.
--
-- PURPOSE:
--   1. Create public.subscription_payments as the authoritative ledger for
--      manual Super Admin verified PhonePe UPI and Cash payments (initial + renewals).
--   2. Enforce strict constraints: non-negative amounts, PhonePe verified UTR
--      uniqueness, verified_by/verified_at on verified rows, unique payment_reference.
--   3. Configure least-privilege RLS and private payment-screenshots bucket.
--   4. Update fn_credit_stage5_partner_bonus() so ₹1,000 partner commission is
--      credited ONLY when:
--        a) Active referring partner exists
--        b) Client is at Stage 5 (installation_stage_idx = 5 AND installation_status = 'active_customer')
--        c) Client has a verified payment in public.subscription_payments (paid_amount > 0)
--        d) Subscription plan price > 0
--   5. Do NOT backfill or auto-credit historical Stage 5 clients.
--   6. DO NOT EXECUTE on production without explicit authorization.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Sequence for Human-Readable Payment References
-- ------------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.seq_subscription_payment_ref
  INCREMENT 1
  START 1001
  MINVALUE 1001;

REVOKE ALL ON SEQUENCE public.seq_subscription_payment_ref FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.seq_subscription_payment_ref TO service_role;

-- ------------------------------------------------------------------------------
-- 2. Authoritative Subscription Payments Table
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.subscription_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_reference TEXT NOT NULL UNIQUE DEFAULT (
    'PAY-' || to_char(now() AT TIME ZONE 'UTC', 'YYYYMMDD') || '-' || nextval('public.seq_subscription_payment_ref')::TEXT
  ),
  client_id TEXT NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  plan_id TEXT NOT NULL REFERENCES public.subscription_plans(id) ON DELETE RESTRICT,
  plan_name TEXT NOT NULL,
  billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'yearly', 'custom')),
  base_amount NUMERIC(12, 2) NOT NULL CHECK (base_amount >= 0),
  coupon_code TEXT,
  discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  payable_amount NUMERIC(12, 2) NOT NULL CHECK (payable_amount >= 0),
  paid_amount NUMERIC(12, 2) NOT NULL CHECK (paid_amount >= 0),
  -- Compatibility column mirroring paid_amount for existing queries
  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('phonepe_upi', 'cash')),
  -- Compatibility column mirroring payment_method
  payment_mode TEXT NOT NULL CHECK (
    payment_mode IN ('phonepe_upi', 'cash', 'upi', 'bank_transfer', 'neft_rtgs', 'imps', 'card', 'cheque', 'other')
  ),
  transaction_reference TEXT,
  received_by TEXT,
  payment_date TIMESTAMPTZ NOT NULL DEFAULT now(),
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (
    payment_status IN ('pending', 'verified', 'rejected')
  ),
  payment_notes TEXT,
  notes TEXT,
  payment_screenshot_path TEXT,
  verified_by TEXT,
  verified_at TIMESTAMPTZ,
  rejection_reason TEXT,
  subscription_start TIMESTAMPTZ,
  subscription_end TIMESTAMPTZ,
  previous_expiry_at TIMESTAMPTZ,
  renewal_number INTEGER NOT NULL DEFAULT 0 CHECK (renewal_number >= 0),
  is_renewal BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_subscription_payments_discount_bounds
    CHECK (discount_amount <= base_amount AND payable_amount = GREATEST(0, base_amount - discount_amount)),
  CONSTRAINT chk_subscription_payments_amount_sync
    CHECK (amount = paid_amount),
  CONSTRAINT chk_subscription_payments_phonepe_utr
    CHECK (
      payment_method <> 'phonepe_upi'
      OR payment_status <> 'verified'
      OR (transaction_reference IS NOT NULL AND length(trim(transaction_reference)) >= 3)
    ),
  CONSTRAINT chk_subscription_payments_verified_meta
    CHECK (
      payment_status <> 'verified'
      OR (
        verified_by IS NOT NULL
        AND length(trim(verified_by)) > 0
        AND verified_at IS NOT NULL
        AND paid_amount > 0
        AND subscription_start IS NOT NULL
        AND subscription_end IS NOT NULL
      )
    )
);

-- Reject duplicate successful PhonePe UPI references
CREATE UNIQUE INDEX IF NOT EXISTS uq_subscription_payments_verified_upi_ref
  ON public.subscription_payments (lower(trim(transaction_reference)))
  WHERE payment_status = 'verified'
    AND payment_method = 'phonepe_upi'
    AND transaction_reference IS NOT NULL
    AND length(trim(transaction_reference)) > 0;

-- Prevent duplicate renewal numbers per client
CREATE UNIQUE INDEX IF NOT EXISTS uq_subscription_payments_client_verified_renewal
  ON public.subscription_payments (client_id, renewal_number)
  WHERE payment_status = 'verified';

CREATE INDEX IF NOT EXISTS idx_subscription_payments_client_status
  ON public.subscription_payments (client_id, payment_status, verified_at DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_subscription_payments_status_date
  ON public.subscription_payments (payment_status, payment_date DESC);

-- ------------------------------------------------------------------------------
-- 3. Least-Privilege Grants & RLS on public.subscription_payments
-- ------------------------------------------------------------------------------
REVOKE ALL ON TABLE public.subscription_payments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.subscription_payments TO authenticated;
GRANT ALL ON TABLE public.subscription_payments TO service_role;

ALTER TABLE public.subscription_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_all_subscription_payments" ON public.subscription_payments;
DROP POLICY IF EXISTS "partner_select_own_client_subscription_payments" ON public.subscription_payments;
DROP POLICY IF EXISTS "client_select_own_subscription_payments" ON public.subscription_payments;

CREATE POLICY "admin_all_subscription_payments"
  ON public.subscription_payments
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "partner_select_own_client_subscription_payments"
  ON public.subscription_payments
  FOR SELECT
  TO authenticated
  USING (
    public.get_auth_partner_id() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.clients c
      WHERE c.id = subscription_payments.client_id
        AND c.partner_id = public.get_auth_partner_id()
    )
  );

-- ------------------------------------------------------------------------------
-- 4. Private Storage Bucket for Optional Payment Screenshots
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES (
    'payment-screenshots',
    'payment-screenshots',
    false,
    5242880,
    ARRAY['image/png', 'image/jpeg', 'image/webp', 'application/pdf']
  )
  ON CONFLICT (id) DO NOTHING;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

DO $$
BEGIN
  DROP POLICY IF EXISTS "admin_manage_payment_screenshots" ON storage.objects;
  CREATE POLICY "admin_manage_payment_screenshots"
    ON storage.objects
    FOR ALL
    TO authenticated
    USING (bucket_id = 'payment-screenshots' AND public.is_admin())
    WITH CHECK (bucket_id = 'payment-screenshots' AND public.is_admin());
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- ------------------------------------------------------------------------------
-- 5. Payment-Verified Stage 5 Partner Bonus RPC (Migration 012 Integration)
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
  v_plan_price NUMERIC(12, 2);
  v_has_verified_payment BOOLEAN := false;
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

  IF v_client_id = '' THEN
    RETURN json_build_object('success', false, 'credited', false, 'error', 'Client ID is required.');
  END IF;

  IF v_partner_id = '' THEN
    RETURN json_build_object('success', false, 'credited', false, 'error', 'Partner ID is required.');
  END IF;

  v_ref_id := 'BONUS-S5-' || v_client_id;

  -- 2. Lock & Validate Client Record First (Deterministic lock order: clients -> referral_partners)
  SELECT
    id,
    shop_name,
    partner_id,
    plan_id,
    account_status,
    installation_stage_idx,
    installation_status,
    paid_subscription_start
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

  -- 3. Exact Stage 5 Active Customer validation
  IF COALESCE(v_client.installation_stage_idx, 0) <> 5
     OR LOWER(TRIM(COALESCE(v_client.installation_status, ''))) <> 'active_customer' THEN
    RETURN json_build_object(
      'success', false,
      'credited', false,
      'error', 'Client is not at Stage 5 (installation_stage_idx = 5 AND installation_status = active_customer).'
    );
  END IF;

  -- 4. Paid Subscription Plan & Authoritative Verified Payment Check
  SELECT price INTO v_plan_price
  FROM public.subscription_plans
  WHERE id = v_client.plan_id;

  SELECT EXISTS (
    SELECT 1
    FROM public.subscription_payments sp
    JOIN public.subscription_plans pl ON pl.id = sp.plan_id
    WHERE sp.client_id = v_client_id
      AND sp.payment_status = 'verified'
      AND sp.paid_amount > 0
      AND pl.price > 0
  ) INTO v_has_verified_payment;

  IF LOWER(TRIM(COALESCE(v_client.account_status, ''))) <> 'active'
     OR v_client.paid_subscription_start IS NULL
     OR COALESCE(v_plan_price, 0) <= 0
     OR NOT v_has_verified_payment THEN
    RETURN json_build_object(
      'success', false,
      'credited', false,
      'payment_required', true,
      'error', 'Verified paid subscription is required before Stage 5 bonus credit (demo, ₹0/free, pending, or rejected payments are ineligible).'
    );
  END IF;

  -- 5. Lock & Validate Referring Partner Record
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

  -- 6. Strict Idempotency & Cross-Ledger Reconciliation Check
  SELECT id, partner_id, client_id, amount, reference_id
  INTO v_existing_tx
  FROM public.partner_wallet_transactions
  WHERE reference_id = v_ref_id
  LIMIT 1;
  v_tx_found := FOUND;

  SELECT id, partner_id, client_id, amount
  INTO v_existing_comm
  FROM public.referral_commissions
  WHERE client_id = v_client_id
  LIMIT 1;
  v_comm_found := FOUND;

  IF v_tx_found <> v_comm_found THEN
    RETURN json_build_object(
      'success', false,
      'credited', false,
      'already_credited', false,
      'reconciliation_required', true,
      'reference_id', v_ref_id,
      'error', 'Reconciliation required: partial wallet/commission ledger entry exists.'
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
        'error', 'Reconciliation required: wallet transaction and referral commission records mismatch.'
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
      'new_wallet_balance', v_current_balance,
      'message', 'Stage 5 bonus was already credited.'
    );
  END IF;

  -- 7. Atomic Insert into Wallet Ledger, Partner Balance, and Referral Commission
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
  )
  VALUES (
    v_partner_id,
    v_client_id,
    v_bonus_amount,
    'credit',
    'completed',
    'Stage 5 Active Customer & Verified Paid Subscription Bonus — ' || COALESCE(v_client.shop_name, v_client_id),
    v_ref_id,
    now(),
    now()
  )
  RETURNING id INTO v_tx_id;

  v_comm_id := public.fn_generate_commission_id();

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
  )
  VALUES (
    v_comm_id,
    v_partner_id,
    v_client_id,
    v_bonus_amount,
    'available',
    'Stage 5 Active Customer + Verified Paid Subscription',
    'Auto-credited upon verified paid subscription & Stage 5 completion' || COALESCE(' (Tech: ' || v_tech || ')', ''),
    now(),
    now()
  );

  UPDATE public.referral_partners
  SET
    wallet_balance = COALESCE(wallet_balance, 0.00) + v_bonus_amount,
    total_earnings = COALESCE(total_earnings, 0.00) + v_bonus_amount,
    updated_at = now()
  WHERE id = v_partner_id
  RETURNING wallet_balance INTO v_new_balance;

  RETURN json_build_object(
    'success', true,
    'credited', true,
    'already_credited', false,
    'bonus_amount', v_bonus_amount,
    'reference_id', v_ref_id,
    'transaction_id', v_tx_id,
    'commission_id', v_comm_id,
    'new_wallet_balance', v_new_balance
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_credit_stage5_partner_bonus(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_credit_stage5_partner_bonus(TEXT, TEXT, TEXT) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
