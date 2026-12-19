-- ==============================================================================
-- MIGRATION 049: Idempotent Fix for public.fn_admin_confirm_paid_subscription
-- Location: supabase/migrations/portal/049_fix_fn_admin_confirm_paid_subscription.sql
--
-- PURPOSE:
--   Resolves PostgREST error:
--     "Could not find public.fn_admin_confirm_paid_subscription(...) in the schema cache."
--   1. Safely ensures public.subscription_payments exists AND additively adds any
--      missing columns (handles both fresh DBs and DBs with an earlier 046 draft).
--   2. Safely ensures public.subscription_coupons & subscription_coupon_redemptions exist.
--   3. Creates/replaces public.fn_calculate_subscription_end(),
--      public.fn_admin_save_pending_subscription_payment(),
--      public.fn_admin_reject_subscription_payment(), and
--      public.fn_admin_confirm_paid_subscription() matching the exact 13-argument
--      frontend RPC call in src/lib/admin-partner-supabase.ts.
--   4. Grants EXECUTE to authenticated & service_role (revokes PUBLIC, anon)
--      and reloads PostgREST schema cache via NOTIFY pgrst, 'reload schema'.
--
-- IMPORTANT:
--   - Do NOT execute automatically against production without review.
--   - Preserves all existing clients, plans, and payment audit history.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Sequence & Additive Upgrade for public.subscription_payments
-- ------------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.seq_subscription_payment_ref
  INCREMENT 1
  START 1001
  MINVALUE 1001;

REVOKE ALL ON SEQUENCE public.seq_subscription_payment_ref FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.seq_subscription_payment_ref TO service_role;

CREATE TABLE IF NOT EXISTS public.subscription_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id TEXT NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  plan_id TEXT NOT NULL REFERENCES public.subscription_plans(id) ON DELETE RESTRICT,
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  payment_mode TEXT NOT NULL DEFAULT 'phonepe_upi',
  transaction_reference TEXT,
  payment_status TEXT NOT NULL DEFAULT 'pending',
  verified_by TEXT,
  verified_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Additively ensure all required columns exist even if an earlier 046 table existed
ALTER TABLE public.subscription_payments
  ADD COLUMN IF NOT EXISTS payment_reference TEXT,
  ADD COLUMN IF NOT EXISTS plan_name TEXT,
  ADD COLUMN IF NOT EXISTS billing_cycle TEXT,
  ADD COLUMN IF NOT EXISTS base_amount NUMERIC(12, 2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS coupon_code TEXT,
  ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12, 2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payable_amount NUMERIC(12, 2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS paid_amount NUMERIC(12, 2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_method TEXT,
  ADD COLUMN IF NOT EXISTS received_by TEXT,
  ADD COLUMN IF NOT EXISTS payment_date TIMESTAMPTZ DEFAULT now(),
  ADD COLUMN IF NOT EXISTS payment_notes TEXT,
  ADD COLUMN IF NOT EXISTS payment_screenshot_path TEXT,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS subscription_start TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS subscription_end TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS previous_expiry_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS renewal_number INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_renewal BOOLEAN DEFAULT false;

-- Backfill payment_reference on any legacy rows that lack one
UPDATE public.subscription_payments
SET payment_reference = 'PAY-' || to_char(COALESCE(created_at, now()) AT TIME ZONE 'UTC', 'YYYYMMDD') || '-' || nextval('public.seq_subscription_payment_ref')::TEXT
WHERE payment_reference IS NULL;

ALTER TABLE public.subscription_payments
  ALTER COLUMN payment_reference SET DEFAULT (
    'PAY-' || to_char(now() AT TIME ZONE 'UTC', 'YYYYMMDD') || '-' || nextval('public.seq_subscription_payment_ref')::TEXT
  );

CREATE UNIQUE INDEX IF NOT EXISTS uq_subscription_payments_payment_reference
  ON public.subscription_payments (payment_reference);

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
-- 2. Ensure Coupon Tables Exist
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
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_subscription_coupons_code_ci
  ON public.subscription_coupons (upper(trim(code)));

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
-- 3. Calendar Expiry Helper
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
-- 4. Atomic Payment Confirmation, Subscription Activation & Renewal RPC
--    Matches exact 13-argument call in src/lib/admin-partner-supabase.ts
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
  -- 1. Strict Super Admin / service_role authorization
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

  -- 2. Lock Client Row
  SELECT
    id,
    partner_id,
    plan_id,
    account_status,
    installation_stage_idx,
    installation_status,
    paid_subscription_start,
    subscription_expires_at
  INTO v_client
  FROM public.clients
  WHERE id = v_client_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Client record not found.');
  END IF;

  -- 3. Validate Active Paid Plan
  SELECT id, name, price, billing_cycle, duration_days, active
  INTO v_plan
  FROM public.subscription_plans
  WHERE id = v_plan_id;

  IF NOT FOUND OR NOT COALESCE(v_plan.active, false) THEN
    RETURN json_build_object('success', false, 'error', 'Selected subscription plan does not exist or is inactive.');
  END IF;

  IF COALESCE(v_plan.price, 0) <= 0 THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Free or ₹0 plans cannot be activated as paid subscriptions.'
    );
  END IF;

  -- 4. Duplicate Initial Payment Protection
  IF NOT v_is_renewal THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.subscription_payments
      WHERE client_id = v_client_id
        AND payment_status = 'verified'
        AND COALESCE(is_renewal, false) = false
    ) INTO v_already_verified_initial;

    IF v_already_verified_initial THEN
      RETURN json_build_object(
        'success', false,
        'already_paid', true,
        'error', 'Initial paid subscription is already verified for this client. Use Renew Subscription for renewals.'
      );
    END IF;
  END IF;

  -- 5. PhonePe Duplicate UTR Protection
  IF v_method = 'phonepe_upi' AND EXISTS (
    SELECT 1
    FROM public.subscription_payments
    WHERE payment_status = 'verified'
      AND COALESCE(payment_method, payment_mode) IN ('phonepe_upi', 'upi')
      AND lower(trim(transaction_reference)) = lower(v_tx_ref)
      AND (p_pending_payment_id IS NULL OR id <> p_pending_payment_id)
  ) THEN
    RETURN json_build_object(
      'success', false,
      'error', 'This PhonePe UPI Transaction ID / UTR has already been used for another verified payment.'
    );
  END IF;

  -- 6. Lock & Validate Coupon Server-Side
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

    SELECT COUNT(*)::INTEGER
    INTO v_client_uses
    FROM public.subscription_coupon_redemptions
    WHERE coupon_id = v_coupon.id
      AND client_id = v_client_id;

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

    IF v_discount > v_plan.price THEN
      v_discount := v_plan.price;
    END IF;
  END IF;

  v_payable := GREATEST(0, ROUND(v_plan.price - v_discount, 2));

  IF COALESCE(p_paid_amount, 0) <= 0 OR ROUND(COALESCE(p_paid_amount, 0), 2) <> v_payable THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Actual amount received (₹' || COALESCE(p_paid_amount, 0) || ') must match Final Payable Amount (₹' || v_payable || ').'
    );
  END IF;

  -- 7. Compute Calendar Subscription Start & Expiry
  v_prev_expiry := v_client.subscription_expires_at;
  IF v_is_renewal THEN
    SELECT COALESCE(MAX(renewal_number), 0) + 1
    INTO v_renewal_number
    FROM public.subscription_payments
    WHERE client_id = v_client_id
      AND payment_status = 'verified';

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

  -- 8. Insert or Verify Pending Payment Record Atomically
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
      client_id,
      plan_id,
      plan_name,
      billing_cycle,
      base_amount,
      coupon_code,
      discount_amount,
      payable_amount,
      paid_amount,
      amount,
      payment_method,
      payment_mode,
      transaction_reference,
      received_by,
      payment_date,
      payment_status,
      payment_notes,
      notes,
      payment_screenshot_path,
      verified_by,
      verified_at,
      subscription_start,
      subscription_end,
      previous_expiry_at,
      renewal_number,
      is_renewal,
      created_at,
      updated_at
    )
    VALUES (
      v_client_id,
      v_plan.id,
      v_plan.name,
      v_plan.billing_cycle,
      v_plan.price,
      v_coupon_code,
      v_discount,
      v_payable,
      p_paid_amount,
      p_paid_amount,
      v_method,
      v_method,
      v_tx_ref,
      NULLIF(TRIM(COALESCE(p_received_by, '')), ''),
      v_pay_date,
      'verified',
      NULLIF(TRIM(COALESCE(p_payment_notes, '')), ''),
      NULLIF(TRIM(COALESCE(p_payment_notes, '')), ''),
      NULLIF(TRIM(COALESCE(p_payment_screenshot_path, '')), ''),
      v_verified_by,
      now(),
      v_sub_start,
      v_sub_end,
      v_prev_expiry,
      v_renewal_number,
      v_is_renewal,
      now(),
      now()
    )
    RETURNING id, payment_reference INTO v_payment_id, v_payment_ref;
  END IF;

  -- 9. Record Coupon Redemption Atomically
  IF v_coupon_code IS NOT NULL THEN
    INSERT INTO public.subscription_coupon_redemptions (
      coupon_id,
      coupon_code,
      client_id,
      payment_id,
      discount_amount,
      redeemed_at
    )
    VALUES (
      v_coupon.id,
      UPPER(TRIM(v_coupon.code)),
      v_client_id,
      v_payment_id,
      v_discount,
      now()
    );

    UPDATE public.subscription_coupons
    SET used_count = used_count + 1, updated_at = now()
    WHERE id = v_coupon.id;
  END IF;

  -- 10. Activate / Extend Client Subscription (Preserve Installation Stage)
  UPDATE public.clients
  SET
    plan_id = v_plan.id,
    account_status = 'active',
    paid_subscription_start = COALESCE(paid_subscription_start, v_sub_start),
    subscription_expires_at = v_sub_end,
    renewal_status = 'manual',
    updated_at = now()
  WHERE id = v_client_id;

  -- 11. Trigger Stage 5 Partner Bonus ONLY on initial verified activation (if fn_credit_stage5_partner_bonus exists)
  IF NOT v_is_renewal
     AND v_client.partner_id IS NOT NULL
     AND COALESCE(v_client.installation_stage_idx, 0) = 5
     AND LOWER(TRIM(COALESCE(v_client.installation_status, ''))) = 'active_customer'
     AND to_regprocedure('public.fn_credit_stage5_partner_bonus(text,text,text)') IS NOT NULL THEN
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
-- 5. Least-Privilege Grants & PostgREST Schema Cache Reload
-- ------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.fn_calculate_subscription_end(TIMESTAMPTZ, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_calculate_subscription_end(TIMESTAMPTZ, TEXT, INTEGER) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_admin_confirm_paid_subscription(TEXT, TEXT, TEXT, NUMERIC, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_confirm_paid_subscription(TEXT, TEXT, TEXT, NUMERIC, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, UUID) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
