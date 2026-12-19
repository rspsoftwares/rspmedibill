-- ==============================================================================
-- MIGRATION 048: Calendar Expiry, Coupon Validation, Payment & Renewal RPCs
-- Location: supabase/migrations/portal/048_payment_verification_and_renewal_rpcs.sql
-- Depends On: 046_payment_verified_stage5_bonus.sql, 047_subscription_coupons.sql
--
-- PURPOSE:
--   1. fn_calculate_subscription_end(): Calendar-accurate Monthly (+1 month) and
--      Yearly (+1 year) expiry calculation in Asia/Kolkata calendar time
--      (handles month-end dates, February, and leap years).
--   2. fn_validate_subscription_coupon(): Server-side validation of all 9 coupon
--      rules & discount calculation.
--   3. fn_admin_save_pending_subscription_payment(): Saves pending payment
--      without activating subscription or crediting commission.
--   4. fn_admin_reject_subscription_payment(): Rejects pending payment safely
--      without modifying verified historical records.
--   5. fn_admin_confirm_paid_subscription(): Atomic Super Admin verification of
--      PhonePe UPI / Cash payment (initial or renewal), coupon redemption,
--      client activation & expiry update, and Stage 5 partner bonus trigger.
--   6. DO NOT EXECUTE on production without explicit authorization.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Calendar-Accurate Subscription Expiry Helper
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
-- 2. Server-Side Coupon Validation Helper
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
    OR (session_user IN ('postgres', 'supabase_admin', 'service_role') AND auth.uid() IS NULL)
  ) THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin or service_role privilege required.'
      USING ERRCODE = '42501';
  END IF;

  IF v_code = '' THEN
    RETURN json_build_object('valid', false, 'error', 'Coupon code is required.');
  END IF;

  SELECT id, name, price, billing_cycle, active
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
      RETURN json_build_object('valid', false, 'error', 'Client has already reached the maximum redemption limit for this coupon.');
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
    RETURN json_build_object(
      'valid', false,
      'error', 'Plan price does not meet the minimum amount (₹' || v_coupon.min_plan_amount || ') for this coupon.'
    );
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
  IF v_discount < 0 THEN
    v_discount := 0;
  END IF;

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
-- 3. Save Pending Payment (Does NOT Activate Subscription or Credit Commission)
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

  SELECT id, name, price, billing_cycle, active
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
    is_renewal,
    created_at,
    updated_at
  )
  VALUES (
    v_client.id,
    v_plan.id,
    v_plan.name,
    v_plan.billing_cycle,
    v_plan.price,
    v_coupon_code,
    v_discount,
    v_payable,
    GREATEST(0, COALESCE(p_paid_amount, 0)),
    GREATEST(0, COALESCE(p_paid_amount, 0)),
    v_method,
    v_method,
    NULLIF(TRIM(COALESCE(p_transaction_reference, '')), ''),
    NULLIF(TRIM(COALESCE(p_received_by, '')), ''),
    COALESCE(p_payment_date, now()),
    'pending',
    NULLIF(TRIM(COALESCE(p_payment_notes, '')), ''),
    NULLIF(TRIM(COALESCE(p_payment_notes, '')), ''),
    NULLIF(TRIM(COALESCE(p_payment_screenshot_path, '')), ''),
    COALESCE(p_is_renewal, false),
    now(),
    now()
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
-- 4. Reject Pending Payment (Immutable Historical Verified Records)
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
-- 5. Atomic Payment Verification, Subscription Activation & Renewal RPC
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
  -- 1. Strict Authorization Check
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
    RETURN json_build_object('success', false, 'error', 'Payment method must be PhonePe – Online UPI or Cash.');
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
      'error', 'Free or ₹0 plans cannot be activated as paid subscriptions or trigger partner commission.'
    );
  END IF;

  -- 4. Duplicate Initial Activation Protection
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

  -- 5. PhonePe Duplicate UTR Protection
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

  -- 8. Insert or Verify Pending Payment Record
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

  -- 11. Trigger Stage 5 Partner Bonus ONLY on initial verified activation (not renewals)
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

-- Grants for all new functions
REVOKE ALL ON FUNCTION public.fn_calculate_subscription_end(TIMESTAMPTZ, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_calculate_subscription_end(TIMESTAMPTZ, TEXT, INTEGER) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_validate_subscription_coupon(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_validate_subscription_coupon(TEXT, TEXT, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_admin_save_pending_subscription_payment(TEXT, TEXT, TEXT, NUMERIC, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_save_pending_subscription_payment(TEXT, TEXT, TEXT, NUMERIC, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, BOOLEAN) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_admin_reject_subscription_payment(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_reject_subscription_payment(UUID, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_admin_confirm_paid_subscription(TEXT, TEXT, TEXT, NUMERIC, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_confirm_paid_subscription(TEXT, TEXT, TEXT, NUMERIC, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, UUID) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
