-- ==============================================================================
-- MIGRATION 047: Subscription Coupons & Redemption Ledger
-- Location: supabase/migrations/portal/047_subscription_coupons.sql
-- Depends On: 046_payment_verified_stage5_bonus.sql
--
-- PURPOSE:
--   1. Create public.subscription_coupons for Super Admin coupon configuration
--      (percentage / fixed discount, max discount cap, min plan amount,
--       applicable plans & billing cycles, validity window, total & per-client
--       usage limits, active toggle).
--   2. Create public.subscription_coupon_redemptions linked to
--      subscription_payments(id) to enforce per-client and per-payment limits.
--   3. Configure least-privilege RLS and grants (Super Admin only).
--   4. DO NOT EXECUTE on production without explicit authorization.
-- ==============================================================================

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

-- Least-Privilege Grants & RLS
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

NOTIFY pgrst, 'reload schema';
