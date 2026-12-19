-- ==============================================================================
-- MIGRATION 050: Unified Production Payment, Coupon, Renewal & Stage 5 Bonus
-- Location: supabase/migrations/portal/050_production_payment_subscription_complete.sql
--
-- PRODUCTION PRE-STATE VERIFIED:
--   Missing in production:
--     - public.clients.subscription_expires_at
--     - public.subscription_payments
--     - public.subscription_coupons
--     - public.subscription_coupon_redemptions
--     - public.fn_admin_confirm_paid_subscription(13 args)
--     - public.fn_admin_save_pending_subscription_payment(11 args)
--     - public.fn_admin_reject_subscription_payment(2 args)
--   Already existing in production:
--     - public.clients (id, partner_id, plan_id, account_status,
--       installation_stage_idx, installation_status, paid_subscription_start, updated_at)
--     - public.subscription_plans (id, name, price, billing_cycle, duration_days, active)
--     - public.referral_partners, public.partner_wallet_transactions,
--       public.referral_commissions, public.fn_credit_stage5_partner_bonus,
--       public.is_admin(), public.get_auth_partner_id()
--
-- SAFETY & COMPATIBILITY:
--   - Additive and idempotent: preserves all existing clients, plans,
--     referral_partners, partner_wallet_transactions, and referral_commissions.
--   - Does NOT backfill or auto-credit historical Stage 5 clients.
--   - DO NOT EXECUTE against production without explicit review and approval.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Add Missing Subscription Columns on public.clients (Additive Only)
-- ------------------------------------------------------------------------------
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS subscription_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS renewal_status TEXT DEFAULT 'trial';

-- ------------------------------------------------------------------------------
-- 2. Payment Reference Sequence & public.subscription_payments Table
-- ------------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.seq_subscription_payment_ref
  INCREMENT 1
  START 1001
  MINVALUE 1001;

REVOKE ALL ON SEQUENCE public.seq_subscription_payment_ref FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.seq_subscription_payment_ref TO service_role;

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
  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('phonepe_upi', 'cash')),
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

CREATE UNIQUE INDEX IF NOT EXISTS uq_subscription_payments_verified_upi_ref
  ON public.subscription_payments (lower(trim(transaction_reference)))
  WHERE payment_status = 'verified'
    AND payment_method = 'phonepe_upi'
    AND transaction_reference IS NOT NULL
    AND length(trim(transaction_reference)) > 0;

CREATE UNIQUE INDEX IF NOT EXISTS uq_subscription_payments_client_verified_renewal
  ON public.subscription_payments (client_id, renewal_number)
  WHERE payment_status = 'verified';

CREATE INDEX IF NOT EXISTS idx_subscription_payments_client_status
  ON public.subscription_payments (client_id, payment_status, verified_at DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_subscription_payments_status_date
  ON public.subscription_payments (payment_status, payment_date DESC);

REVOKE ALL ON TABLE public.subscription_payments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.subscription_payments TO authenticated;
GRANT ALL ON TABLE public.subscription_payments TO service_role;

ALTER TABLE public.subscription_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_all_subscription_payments" ON public.subscription_payments;
CREATE POLICY "admin_all_subscription_payments"
  ON public.subscription_payments
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "partner_select_own_client_subscription_payments" ON public.subscription_payments;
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
-- 3. Private Storage Bucket for Optional Payment Screenshots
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
-- 4. Coupon Tables: subscription_coupons & subscription_coupon_redemptions
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.subscription_coupons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL CHECK (length(trim(code)) >= 2),
  description TEXT,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percentage', 'fixed')),
  discount_value NUMERIC(12, 2) NOT NULL CHECK (discount_value > 0),
  max_discount_amount NUMERIC(12, 2) CHECK (max_discount_amount IS NULL OR max_discount_amount > 0),
  min_plan_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (min_plan_amount >= 0),
  applicable_plan_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  applicable_billing_cycles JSONB NOT NULL DEFAULT '[]'::jsonb,
  starts_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  max_total_uses INTEGER CHECK (max_total_uses IS NULL OR max_total_uses > 0),
  max_uses_per_client INTEGER NOT NULL DEFAULT 1 CHECK (max_uses_per_client > 0),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  active BOOLEAN NOT NULL DEFAULT true,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_subscription_coupons_pct_cap
    CHECK (discount_type <> 'percentage' OR discount_value <= 100),
  CONSTRAINT chk_subscription_coupons_date_window
    CHECK (starts_at IS NULL OR expires_at IS NULL OR expires_at >= starts_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_subscription_coupons_code_ci
  ON public.subscription_coupons (upper(trim(code)));

CREATE INDEX IF NOT EXISTS idx_subscription_coupons_active
  ON public.subscription_coupons (active, expires_at);

CREATE TABLE IF NOT EXISTS public.subscription_coupon_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id UUID NOT NULL REFERENCES public.subscription_coupons(id) ON DELETE RESTRICT,
  coupon_code TEXT NOT NULL,
  client_id TEXT NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  payment_id UUID NOT NULL REFERENCES public.subscription_payments(id) ON DELETE RESTRICT,
  discount_amount NUMERIC(12, 2) NOT NULL CHECK (discount_amount >= 0),
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_coupon_redemptions_payment
  ON public.subscription_coupon_redemptions (payment_id);

CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_coupon_client
  ON public.subscription_coupon_redemptions (coupon_id, client_id);

REVOKE ALL ON TABLE public.subscription_coupons FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.subscription_coupons TO authenticated;
GRANT ALL ON TABLE public.subscription_coupons TO service_role;

REVOKE ALL ON TABLE public.subscription_coupon_redemptions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.subscription_coupon_redemptions TO authenticated;
GRANT ALL ON TABLE public.subscription_coupon_redemptions TO service_role;

ALTER TABLE public.subscription_coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_coupon_redemptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_all_subscription_coupons" ON public.subscription_coupons;
CREATE POLICY "admin_all_subscription_coupons"
  ON public.subscription_coupons
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "admin_all_subscription_coupon_redemptions" ON public.subscription_coupon_redemptions;
CREATE POLICY "admin_all_subscription_coupon_redemptions"
  ON public.subscription_coupon_redemptions
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ------------------------------------------------------------------------------
-- 5. Calendar-Accurate Subscription Expiry Helper
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_calculate_subscription_end(
  p_start TIMESTAMPTZ,
  p_billing_cycle TEXT,
  p_duration_days INTEGER DEFAULT NULL
)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_local_start TIMESTAMP;
  v_cycle TEXT := LOWER(TRIM(COALESCE(p_billing_cycle, 'monthly')));
  v_days INTEGER := COALESCE(NULLIF(p_duration_days, 0), 30);
BEGIN
  v_local_start := p_start AT TIME ZONE 'Asia/Kolkata';

  IF v_cycle = 'monthly' THEN
    RETURN (v_local_start + INTERVAL '1 month') AT TIME ZONE 'Asia/Kolkata';
  ELSIF v_cycle = 'yearly' THEN
    RETURN (v_local_start + INTERVAL '1 year') AT TIME ZONE 'Asia/Kolkata';
  ELSE
    RETURN (v_local_start + (v_days || ' days')::INTERVAL) AT TIME ZONE 'Asia/Kolkata';
  END IF;
END;
$$;

-- ------------------------------------------------------------------------------
-- 6. Payment-Verified Stage 5 Partner Bonus Gate (Preserves Migration 012 Data)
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

  SELECT
    id, shop_name, partner_id, plan_id, account_status,
    installation_stage_idx, installation_status, paid_subscription_start
  INTO v_client
  FROM public.clients
  WHERE id = v_client_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'credited', false, 'error', 'Client record not found.');
  END IF;

  IF v_client.partner_id IS NULL OR TRIM(v_client.partner_id) <> v_partner_id THEN
    RETURN json_build_object('success', false, 'credited', false, 'error', 'Client does not belong to the specified referral partner.');
  END IF;

  IF COALESCE(v_client.installation_stage_idx, 0) <> 5
     OR LOWER(TRIM(COALESCE(v_client.installation_status, ''))) <> 'active_customer' THEN
    RETURN json_build_object('success', false, 'credited', false, 'error', 'Client is not at Stage 5 active_customer.');
  END IF;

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
      'error', 'Verified paid subscription is required before Stage 5 bonus credit.'
    );
  END IF;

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
      'success', false, 'credited', false, 'already_credited', false,
      'reconciliation_required', true, 'reference_id', v_ref_id,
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
        'success', false, 'credited', false, 'already_credited', false,
        'reconciliation_required', true, 'reference_id', v_ref_id,
        'error', 'Reconciliation required: wallet transaction and referral commission records mismatch.'
      );
    END IF;

    RETURN json_build_object(
      'success', true, 'credited', false, 'already_credited', true,
      'bonus_amount', v_bonus_amount, 'reference_id', v_ref_id,
      'transaction_id', v_existing_tx.id, 'commission_id', v_existing_comm.id,
      'new_wallet_balance', v_current_balance
    );
  END IF;

  INSERT INTO public.partner_wallet_transactions (
    partner_id, client_id, amount, type, status, description, reference_id, created_at, updated_at
  )
  VALUES (
    v_partner_id, v_client_id, v_bonus_amount, 'credit', 'completed',
    'Stage 5 Active Customer & Verified Paid Subscription Bonus — ' || COALESCE(v_client.shop_name, v_client_id),
    v_ref_id, now(), now()
  )
  RETURNING id INTO v_tx_id;

  v_comm_id := public.fn_generate_commission_id();

  INSERT INTO public.referral_commissions (
    id, partner_id, client_id, amount, status, trigger_reason, notes, created_at, updated_at
  )
  VALUES (
    v_comm_id, v_partner_id, v_client_id, v_bonus_amount, 'available',
    'Stage 5 Active Customer + Verified Paid Subscription',
    'Auto-credited upon verified paid subscription & Stage 5 completion' || COALESCE(' (Tech: ' || v_tech || ')', ''),
    now(), now()
  );

  UPDATE public.referral_partners
  SET
    wallet_balance = COALESCE(wallet_balance, 0.00) + v_bonus_amount,
    total_earnings = COALESCE(total_earnings, 0.00) + v_bonus_amount,
    updated_at = now()
  WHERE id = v_partner_id
  RETURNING wallet_balance INTO v_new_balance;

  RETURN json_build_object(
    'success', true, 'credited', true, 'already_credited', false,
    'bonus_amount', v_bonus_amount, 'reference_id', v_ref_id,
    'transaction_id', v_tx_id, 'commission_id', v_comm_id,
    'new_wallet_balance', v_new_balance
  );
END;
$$;

-- ------------------------------------------------------------------------------
-- 7. Coupon Validation RPC
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_validate_subscription_coupon(
  p_coupon_code TEXT,
  p_client_id TEXT,
  p_plan_id TEXT
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_code TEXT := UPPER(TRIM(COALESCE(p_coupon_code, '')));
  v_client_id TEXT := TRIM(COALESCE(p_client_id, ''));
  v_plan_id TEXT := TRIM(COALESCE(p_plan_id, ''));
  v_plan RECORD;
  v_coupon RECORD;
  v_client_uses INTEGER := 0;
  v_discount NUMERIC(12, 2) := 0;
  v_payable NUMERIC(12, 2) := 0;
BEGIN
  IF NOT (
    public.is_admin()
    OR COALESCE(auth.role(), '') = 'service_role'
    OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
  ) THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin or service_role privilege required.'
      USING ERRCODE = '42501';
  END IF;

  IF v_code = '' THEN
    RETURN json_build_object('valid', false, 'error', 'Coupon code is required.');
  END IF;

  SELECT id, name, price, COALESCE(billing_cycle, 'monthly') AS billing_cycle, active
  INTO v_plan
  FROM public.subscription_plans
  WHERE id = v_plan_id;

  IF NOT FOUND OR NOT COALESCE(v_plan.active, false) THEN
    RETURN json_build_object('valid', false, 'error', 'Selected subscription plan is invalid or inactive.');
  END IF;

  SELECT *
  INTO v_coupon
  FROM public.subscription_coupons
  WHERE upper(trim(code)) = v_code
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN json_build_object('valid', false, 'error', 'Coupon code not found.');
  END IF;

  IF NOT COALESCE(v_coupon.active, false) THEN
    RETURN json_build_object('valid', false, 'error', 'Coupon is inactive.');
  END IF;

  IF v_coupon.starts_at IS NOT NULL AND now() < v_coupon.starts_at THEN
    RETURN json_build_object('valid', false, 'error', 'Coupon is not active yet.');
  END IF;

  IF v_coupon.expires_at IS NOT NULL AND now() > v_coupon.expires_at THEN
    RETURN json_build_object('valid', false, 'error', 'Coupon has expired.');
  END IF;

  IF v_coupon.max_total_uses IS NOT NULL AND v_coupon.used_count >= v_coupon.max_total_uses THEN
    RETURN json_build_object('valid', false, 'error', 'Coupon total usage limit has been reached.');
  END IF;

  IF v_client_id <> '' THEN
    SELECT COUNT(*)::INTEGER
    INTO v_client_uses
    FROM public.subscription_coupon_redemptions
    WHERE coupon_id = v_coupon.id
      AND client_id = v_client_id;

    IF v_client_uses >= COALESCE(v_coupon.max_uses_per_client, 1) THEN
      RETURN json_build_object('valid', false, 'error', 'Client coupon redemption limit reached.');
    END IF;
  END IF;

  IF jsonb_array_length(COALESCE(v_coupon.applicable_plan_ids, '[]'::jsonb)) > 0
     AND NOT (v_coupon.applicable_plan_ids ? v_plan.id) THEN
    RETURN json_build_object('valid', false, 'error', 'Coupon is not applicable to the selected plan.');
  END IF;

  IF jsonb_array_length(COALESCE(v_coupon.applicable_billing_cycles, '[]'::jsonb)) > 0
     AND NOT (v_coupon.applicable_billing_cycles ? v_plan.billing_cycle) THEN
    RETURN json_build_object('valid', false, 'error', 'Coupon is not applicable to this billing cycle.');
  END IF;

  IF COALESCE(v_plan.price, 0) < COALESCE(v_coupon.min_plan_amount, 0) THEN
    RETURN json_build_object('valid', false, 'error', 'Plan price does not meet coupon minimum amount.');
  END IF;

  IF v_coupon.discount_type = 'percentage' THEN
    v_discount := ROUND((v_plan.price * v_coupon.discount_value) / 100.0, 2);
    IF v_coupon.max_discount_amount IS NOT NULL AND v_discount > v_coupon.max_discount_amount THEN
      v_discount := v_coupon.max_discount_amount;
    END IF;
  ELSE
    v_discount := v_coupon.discount_value;
  END IF;

  v_discount := GREATEST(0, LEAST(v_plan.price, v_discount));
  v_payable := GREATEST(0, ROUND(v_plan.price - v_discount, 2));

  RETURN json_build_object(
    'valid', true,
    'coupon_id', v_coupon.id,
    'coupon_code', UPPER(TRIM(v_coupon.code)),
    'discount_type', v_coupon.discount_type,
    'discount_value', v_coupon.discount_value,
    'base_amount', v_plan.price,
    'discount_amount', v_discount,
    'payable_amount', v_payable
  );
END;
$$;

-- ------------------------------------------------------------------------------
-- 8. Save Pending Payment RPC (11 exact parameters matching frontend)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_admin_save_pending_subscription_payment(
  p_client_id TEXT,
  p_plan_id TEXT,
  p_payment_method TEXT,
  p_paid_amount NUMERIC,
  p_transaction_reference TEXT DEFAULT NULL,
  p_payment_date TIMESTAMPTZ DEFAULT now(),
  p_coupon_code TEXT DEFAULT NULL,
  p_received_by TEXT DEFAULT NULL,
  p_payment_notes TEXT DEFAULT NULL,
  p_payment_screenshot_path TEXT DEFAULT NULL,
  p_is_renewal BOOLEAN DEFAULT false
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_client RECORD;
  v_plan RECORD;
  v_method TEXT := LOWER(TRIM(COALESCE(p_payment_method, '')));
  v_coupon_code TEXT := NULLIF(UPPER(TRIM(COALESCE(p_coupon_code, ''))), '');
  v_coupon_res JSON;
  v_discount NUMERIC(12, 2) := 0;
  v_payable NUMERIC(12, 2) := 0;
  v_payment_id UUID;
  v_payment_ref TEXT;
BEGIN
  IF NOT (
    public.is_admin()
    OR COALESCE(auth.role(), '') = 'service_role'
    OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
  ) THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin or service_role privilege required.'
      USING ERRCODE = '42501';
  END IF;

  IF v_method NOT IN ('phonepe_upi', 'cash') THEN
    RETURN json_build_object('success', false, 'error', 'Payment method must be phonepe_upi or cash.');
  END IF;

  SELECT id INTO v_client FROM public.clients WHERE id = TRIM(COALESCE(p_client_id, ''));
  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Client not found.');
  END IF;

  SELECT id, name, price, COALESCE(billing_cycle, 'monthly') AS billing_cycle, active
  INTO v_plan
  FROM public.subscription_plans
  WHERE id = TRIM(COALESCE(p_plan_id, ''));
  IF NOT FOUND OR NOT COALESCE(v_plan.active, false) THEN
    RETURN json_build_object('success', false, 'error', 'Selected plan is invalid or inactive.');
  END IF;

  IF v_coupon_code IS NOT NULL THEN
    v_coupon_res := public.fn_validate_subscription_coupon(v_coupon_code, v_client.id, v_plan.id);
    IF NOT COALESCE((v_coupon_res->>'valid')::BOOLEAN, false) THEN
      RETURN json_build_object('success', false, 'error', COALESCE(v_coupon_res->>'error', 'Invalid coupon.'));
    END IF;
    v_discount := COALESCE((v_coupon_res->>'discount_amount')::NUMERIC, 0);
  END IF;

  v_payable := GREATEST(0, ROUND(v_plan.price - v_discount, 2));

  INSERT INTO public.subscription_payments (
    client_id, plan_id, plan_name, billing_cycle,
    base_amount, coupon_code, discount_amount, payable_amount, paid_amount, amount,
    payment_method, payment_mode, transaction_reference, received_by, payment_date,
    payment_status, payment_notes, notes, payment_screenshot_path, is_renewal,
    created_at, updated_at
  )
  VALUES (
    v_client.id, v_plan.id, v_plan.name, v_plan.billing_cycle,
    v_plan.price, v_coupon_code, v_discount, v_payable,
    GREATEST(0, COALESCE(p_paid_amount, 0)), GREATEST(0, COALESCE(p_paid_amount, 0)),
    v_method, v_method,
    NULLIF(TRIM(COALESCE(p_transaction_reference, '')), ''),
    NULLIF(TRIM(COALESCE(p_received_by, '')), ''),
    COALESCE(p_payment_date, now()),
    'pending',
    NULLIF(TRIM(COALESCE(p_payment_notes, '')), ''),
    NULLIF(TRIM(COALESCE(p_payment_notes, '')), ''),
    NULLIF(TRIM(COALESCE(p_payment_screenshot_path, '')), ''),
    COALESCE(p_is_renewal, false),
    now(), now()
  )
  RETURNING id, payment_reference INTO v_payment_id, v_payment_ref;

  RETURN json_build_object(
    'success', true,
    'payment_id', v_payment_id,
    'payment_reference', v_payment_ref,
    'payment_status', 'pending'
  );
END;
$$;

-- ------------------------------------------------------------------------------
-- 9. Reject Pending Payment RPC (2 exact parameters matching frontend)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_admin_reject_subscription_payment(
  p_payment_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row RECORD;
BEGIN
  IF NOT (
    public.is_admin()
    OR COALESCE(auth.role(), '') = 'service_role'
    OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
  ) THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin or service_role privilege required.'
      USING ERRCODE = '42501';
  END IF;

  SELECT id, payment_status INTO v_row
  FROM public.subscription_payments
  WHERE id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Payment record not found.');
  END IF;

  IF v_row.payment_status <> 'pending' THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Only pending payments can be rejected. Verified payments are immutable.'
    );
  END IF;

  UPDATE public.subscription_payments
  SET
    payment_status = 'rejected',
    rejection_reason = NULLIF(TRIM(COALESCE(p_reason, '')), ''),
    updated_at = now()
  WHERE id = p_payment_id;

  RETURN json_build_object('success', true, 'payment_id', p_payment_id, 'payment_status', 'rejected');
END;
$$;

-- ------------------------------------------------------------------------------
-- 10. Atomic Payment Confirmation, Subscription Activation & Renewal RPC
--     (13 exact parameters matching confirmPaidSubscription in admin-partner-supabase.ts)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_admin_confirm_paid_subscription(
  p_client_id TEXT,
  p_plan_id TEXT,
  p_payment_method TEXT,
  p_paid_amount NUMERIC,
  p_transaction_reference TEXT DEFAULT NULL,
  p_payment_date TIMESTAMPTZ DEFAULT now(),
  p_coupon_code TEXT DEFAULT NULL,
  p_received_by TEXT DEFAULT NULL,
  p_payment_notes TEXT DEFAULT NULL,
  p_payment_screenshot_path TEXT DEFAULT NULL,
  p_verified_by TEXT DEFAULT 'Super Admin',
  p_is_renewal BOOLEAN DEFAULT false,
  p_pending_payment_id UUID DEFAULT NULL
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_client_id TEXT := TRIM(COALESCE(p_client_id, ''));
  v_plan_id TEXT := TRIM(COALESCE(p_plan_id, ''));
  v_method TEXT := LOWER(TRIM(COALESCE(p_payment_method, '')));
  v_tx_ref TEXT := NULLIF(TRIM(COALESCE(p_transaction_reference, '')), '');
  v_coupon_code TEXT := NULLIF(UPPER(TRIM(COALESCE(p_coupon_code, ''))), '');
  v_verified_by TEXT := COALESCE(NULLIF(TRIM(COALESCE(p_verified_by, '')), ''), 'Super Admin');
  v_pay_date TIMESTAMPTZ := COALESCE(p_payment_date, now());
  v_is_renewal BOOLEAN := COALESCE(p_is_renewal, false);

  v_client RECORD;
  v_plan RECORD;
  v_coupon RECORD;
  v_client_uses INTEGER := 0;
  v_discount NUMERIC(12, 2) := 0;
  v_payable NUMERIC(12, 2) := 0;

  v_sub_start TIMESTAMPTZ;
  v_sub_end TIMESTAMPTZ;
  v_prev_expiry TIMESTAMPTZ;
  v_renewal_number INTEGER := 0;

  v_payment_id UUID;
  v_payment_ref TEXT;
  v_bonus_res JSON := NULL;
  v_already_verified_initial BOOLEAN := false;
BEGIN
  IF NOT (
    public.is_admin()
    OR COALESCE(auth.role(), '') = 'service_role'
    OR COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role'
    OR (session_user IN ('postgres', 'supabase_admin', 'service_role') AND auth.uid() IS NULL)
  ) THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin or service_role privilege required.'
      USING ERRCODE = '42501';
  END IF;

  IF v_method NOT IN ('phonepe_upi', 'cash') THEN
    RETURN json_build_object('success', false, 'error', 'Payment method must be phonepe_upi or cash.');
  END IF;

  IF v_method = 'phonepe_upi' AND (v_tx_ref IS NULL OR length(v_tx_ref) < 3) THEN
    RETURN json_build_object('success', false, 'error', 'UPI Transaction ID / UTR Number is required for PhonePe payments.');
  END IF;

  SELECT
    id, partner_id, plan_id, account_status,
    installation_stage_idx, installation_status,
    paid_subscription_start, subscription_expires_at
  INTO v_client
  FROM public.clients
  WHERE id = v_client_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Client record not found.');
  END IF;

  SELECT id, name, price, COALESCE(billing_cycle, 'monthly') AS billing_cycle, duration_days, active
  INTO v_plan
  FROM public.subscription_plans
  WHERE id = v_plan_id;

  IF NOT FOUND OR NOT COALESCE(v_plan.active, false) THEN
    RETURN json_build_object('success', false, 'error', 'Selected subscription plan does not exist or is inactive.');
  END IF;

  IF COALESCE(v_plan.price, 0) <= 0 THEN
    RETURN json_build_object('success', false, 'error', 'Free or ₹0 plans cannot be activated as paid subscriptions.');
  END IF;

  IF NOT v_is_renewal THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.subscription_payments
      WHERE client_id = v_client_id
        AND payment_status = 'verified'
        AND is_renewal = false
    ) INTO v_already_verified_initial;

    IF v_already_verified_initial THEN
      RETURN json_build_object(
        'success', false,
        'already_paid', true,
        'error', 'Initial paid subscription is already verified for this client. Use Renew Subscription for renewals.'
      );
    END IF;
  END IF;

  IF v_method = 'phonepe_upi' AND EXISTS (
    SELECT 1
    FROM public.subscription_payments
    WHERE payment_status = 'verified'
      AND payment_method = 'phonepe_upi'
      AND lower(trim(transaction_reference)) = lower(v_tx_ref)
      AND (p_pending_payment_id IS NULL OR id <> p_pending_payment_id)
  ) THEN
    RETURN json_build_object(
      'success', false,
      'error', 'This PhonePe UPI Transaction ID / UTR has already been used for another verified payment.'
    );
  END IF;

  IF v_coupon_code IS NOT NULL THEN
    SELECT *
    INTO v_coupon
    FROM public.subscription_coupons
    WHERE upper(trim(code)) = v_coupon_code
    FOR UPDATE;

    IF NOT FOUND OR NOT COALESCE(v_coupon.active, false) THEN
      RETURN json_build_object('success', false, 'error', 'Coupon code is invalid or inactive.');
    END IF;
    IF v_coupon.starts_at IS NOT NULL AND now() < v_coupon.starts_at THEN
      RETURN json_build_object('success', false, 'error', 'Coupon is not active yet.');
    END IF;
    IF v_coupon.expires_at IS NOT NULL AND now() > v_coupon.expires_at THEN
      RETURN json_build_object('success', false, 'error', 'Coupon has expired.');
    END IF;
    IF v_coupon.max_total_uses IS NOT NULL AND v_coupon.used_count >= v_coupon.max_total_uses THEN
      RETURN json_build_object('success', false, 'error', 'Coupon total usage limit reached.');
    END IF;

    SELECT COUNT(*)::INTEGER INTO v_client_uses
    FROM public.subscription_coupon_redemptions
    WHERE coupon_id = v_coupon.id AND client_id = v_client_id;

    IF v_client_uses >= COALESCE(v_coupon.max_uses_per_client, 1) THEN
      RETURN json_build_object('success', false, 'error', 'Client coupon redemption limit reached.');
    END IF;
    IF jsonb_array_length(COALESCE(v_coupon.applicable_plan_ids, '[]'::jsonb)) > 0
       AND NOT (v_coupon.applicable_plan_ids ? v_plan.id) THEN
      RETURN json_build_object('success', false, 'error', 'Coupon is not applicable to the selected plan.');
    END IF;
    IF jsonb_array_length(COALESCE(v_coupon.applicable_billing_cycles, '[]'::jsonb)) > 0
       AND NOT (v_coupon.applicable_billing_cycles ? v_plan.billing_cycle) THEN
      RETURN json_build_object('success', false, 'error', 'Coupon is not applicable to this billing cycle.');
    END IF;
    IF v_plan.price < COALESCE(v_coupon.min_plan_amount, 0) THEN
      RETURN json_build_object('success', false, 'error', 'Plan price does not meet coupon minimum amount.');
    END IF;

    IF v_coupon.discount_type = 'percentage' THEN
      v_discount := ROUND((v_plan.price * v_coupon.discount_value) / 100.0, 2);
      IF v_coupon.max_discount_amount IS NOT NULL AND v_discount > v_coupon.max_discount_amount THEN
        v_discount := v_coupon.max_discount_amount;
      END IF;
    ELSE
      v_discount := v_coupon.discount_value;
    END IF;
    v_discount := GREATEST(0, LEAST(v_plan.price, v_discount));
  END IF;

  v_payable := GREATEST(0, ROUND(v_plan.price - v_discount, 2));

  IF COALESCE(p_paid_amount, 0) <= 0 OR ROUND(COALESCE(p_paid_amount, 0), 2) <> v_payable THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Actual amount received (₹' || COALESCE(p_paid_amount, 0) || ') must match Final Payable Amount (₹' || v_payable || ').'
    );
  END IF;

  v_prev_expiry := v_client.subscription_expires_at;
  IF v_is_renewal THEN
    SELECT COALESCE(MAX(renewal_number), 0) + 1
    INTO v_renewal_number
    FROM public.subscription_payments
    WHERE client_id = v_client_id AND payment_status = 'verified';

    IF v_prev_expiry IS NOT NULL AND v_prev_expiry > now() THEN
      v_sub_start := v_prev_expiry;
    ELSE
      v_sub_start := v_pay_date;
    END IF;
  ELSE
    v_renewal_number := 0;
    v_sub_start := v_pay_date;
  END IF;

  v_sub_end := public.fn_calculate_subscription_end(v_sub_start, v_plan.billing_cycle, v_plan.duration_days);

  IF p_pending_payment_id IS NOT NULL THEN
    UPDATE public.subscription_payments
    SET
      plan_id = v_plan.id,
      plan_name = v_plan.name,
      billing_cycle = v_plan.billing_cycle,
      base_amount = v_plan.price,
      coupon_code = v_coupon_code,
      discount_amount = v_discount,
      payable_amount = v_payable,
      paid_amount = p_paid_amount,
      amount = p_paid_amount,
      payment_method = v_method,
      payment_mode = v_method,
      transaction_reference = v_tx_ref,
      received_by = NULLIF(TRIM(COALESCE(p_received_by, '')), ''),
      payment_date = v_pay_date,
      payment_status = 'verified',
      payment_notes = NULLIF(TRIM(COALESCE(p_payment_notes, '')), ''),
      notes = NULLIF(TRIM(COALESCE(p_payment_notes, '')), ''),
      payment_screenshot_path = COALESCE(NULLIF(TRIM(COALESCE(p_payment_screenshot_path, '')), ''), payment_screenshot_path),
      verified_by = v_verified_by,
      verified_at = now(),
      subscription_start = v_sub_start,
      subscription_end = v_sub_end,
      previous_expiry_at = v_prev_expiry,
      renewal_number = v_renewal_number,
      is_renewal = v_is_renewal,
      updated_at = now()
    WHERE id = p_pending_payment_id
      AND client_id = v_client_id
      AND payment_status = 'pending'
    RETURNING id, payment_reference INTO v_payment_id, v_payment_ref;

    IF NOT FOUND THEN
      RETURN json_build_object('success', false, 'error', 'Pending payment record not found or already processed.');
    END IF;
  ELSE
    INSERT INTO public.subscription_payments (
      client_id, plan_id, plan_name, billing_cycle,
      base_amount, coupon_code, discount_amount, payable_amount, paid_amount, amount,
      payment_method, payment_mode, transaction_reference, received_by, payment_date,
      payment_status, payment_notes, notes, payment_screenshot_path,
      verified_by, verified_at, subscription_start, subscription_end,
      previous_expiry_at, renewal_number, is_renewal, created_at, updated_at
    )
    VALUES (
      v_client_id, v_plan.id, v_plan.name, v_plan.billing_cycle,
      v_plan.price, v_coupon_code, v_discount, v_payable, p_paid_amount, p_paid_amount,
      v_method, v_method, v_tx_ref,
      NULLIF(TRIM(COALESCE(p_received_by, '')), ''), v_pay_date,
      'verified',
      NULLIF(TRIM(COALESCE(p_payment_notes, '')), ''),
      NULLIF(TRIM(COALESCE(p_payment_notes, '')), ''),
      NULLIF(TRIM(COALESCE(p_payment_screenshot_path, '')), ''),
      v_verified_by, now(), v_sub_start, v_sub_end,
      v_prev_expiry, v_renewal_number, v_is_renewal, now(), now()
    )
    RETURNING id, payment_reference INTO v_payment_id, v_payment_ref;
  END IF;

  IF v_coupon_code IS NOT NULL THEN
    INSERT INTO public.subscription_coupon_redemptions (
      coupon_id, coupon_code, client_id, payment_id, discount_amount, redeemed_at
    )
    VALUES (
      v_coupon.id, UPPER(TRIM(v_coupon.code)), v_client_id, v_payment_id, v_discount, now()
    );

    UPDATE public.subscription_coupons
    SET used_count = used_count + 1, updated_at = now()
    WHERE id = v_coupon.id;
  END IF;

  UPDATE public.clients
  SET
    plan_id = v_plan.id,
    account_status = 'active',
    paid_subscription_start = COALESCE(paid_subscription_start, v_sub_start),
    subscription_expires_at = v_sub_end,
    renewal_status = 'manual',
    updated_at = now()
  WHERE id = v_client_id;

  IF NOT v_is_renewal
     AND v_client.partner_id IS NOT NULL
     AND COALESCE(v_client.installation_stage_idx, 0) = 5
     AND LOWER(TRIM(COALESCE(v_client.installation_status, ''))) = 'active_customer' THEN
    v_bonus_res := public.fn_credit_stage5_partner_bonus(v_client_id, v_client.partner_id, NULL);
  END IF;

  RETURN json_build_object(
    'success', true,
    'payment_id', v_payment_id,
    'payment_reference', v_payment_ref,
    'client_id', v_client_id,
    'plan_id', v_plan.id,
    'payable_amount', v_payable,
    'paid_amount', p_paid_amount,
    'subscription_start', v_sub_start,
    'subscription_end', v_sub_end,
    'renewal_number', v_renewal_number,
    'is_renewal', v_is_renewal,
    'bonus_result', v_bonus_res
  );
END;
$$;

-- ------------------------------------------------------------------------------
-- 11. Least-Privilege Function Grants & PostgREST Schema Reload
-- ------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.fn_calculate_subscription_end(TIMESTAMPTZ, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_calculate_subscription_end(TIMESTAMPTZ, TEXT, INTEGER) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_credit_stage5_partner_bonus(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_credit_stage5_partner_bonus(TEXT, TEXT, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_validate_subscription_coupon(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_validate_subscription_coupon(TEXT, TEXT, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_admin_save_pending_subscription_payment(TEXT, TEXT, TEXT, NUMERIC, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_save_pending_subscription_payment(TEXT, TEXT, TEXT, NUMERIC, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, BOOLEAN) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_admin_reject_subscription_payment(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_reject_subscription_payment(UUID, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_admin_confirm_paid_subscription(TEXT, TEXT, TEXT, NUMERIC, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_confirm_paid_subscription(TEXT, TEXT, TEXT, NUMERIC, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, UUID) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
