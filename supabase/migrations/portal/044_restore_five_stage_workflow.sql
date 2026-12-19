-- ==============================================================================
-- RSP MEDIBILL PORTAL MIGRATION 044 (CORRECTIVE)
-- File: supabase/migrations/portal/044_restore_five_stage_workflow.sql
-- Depends On: 011_five_stage_workflow_and_audit.sql, 042_superadmin_dashboard_clients_delete.sql
--
-- PURPOSE:
--   1. Restore the canonical 5-Stage Client Installation Workflow from Migration 011:
--        Stage 0: cancelled_or_rejected   (Terminal - Cancelled / Rejected)
--        Stage 1: new_registration        (New Registration)
--        Stage 2: demo_approved           (Demo Approved)
--        Stage 3: installation_scheduled  (Installation Scheduled)
--        Stage 4: successfully_installed  (Successfully Installed)
--        Stage 5: active_customer         (Active Customer — triggers ₹1,000 bonus once)
--   2. Non-destructively map any client records saved under temporary 10-stage keys/indices
--      back to their verified original 5-stage equivalent without deleting or rewriting
--      historical `client_installation_logs` rows.
--   3. Keep `chk_stage_index_range` validating future log inserts against (0..5) using
--      NOT VALID so existing historical audit logs remain preserved cleanly.
--   4. Update `fn_superadmin_dashboard_metrics` to aggregate ONLY Stages 1–5 plus accurate
--      non-double-counted Referral Partner Commission & Payout accounting metrics.
--
-- SAFETY:
--   - DO NOT EXECUTE against remote production without explicit Super Admin authorization.
--   - Does NOT delete clients, installation logs, sales, commissions, or payouts.
-- ==============================================================================

BEGIN;

-- 1. Canonical 5-Stage Mapper (preserves Stage 0..5 & verified 10->5 compatibility)
CREATE OR REPLACE FUNCTION public.fn_map_client_stage_5(
  p_stage_idx      INTEGER,
  p_stage_key      TEXT,
  p_account_status TEXT,
  p_paid_start     TIMESTAMPTZ DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_key TEXT := LOWER(TRIM(COALESCE(p_stage_key, '')));
  v_acc TEXT := LOWER(TRIM(COALESCE(p_account_status, '')));
BEGIN
  -- Terminal cancelled/rejected always stays Stage 0
  IF v_key = 'cancelled_or_rejected' OR COALESCE(p_stage_idx, 1) = 0 OR v_acc = 'cancelled' THEN
    RETURN 0;
  END IF;

  -- Active Customer (Stage 5) or temporary 10-stage idx 9
  IF v_key = 'active_customer' OR p_stage_idx = 9 OR (p_stage_idx = 5 AND v_key IN ('', 'active_customer')) THEN
    RETURN 5;
  END IF;

  -- Successfully Installed (Stage 4), or temporary stage 7 / stage 8 (installed awaiting payment)
  IF v_key IN ('successfully_installed', 'subscription_pending')
     OR p_stage_idx IN (7, 8)
     OR (p_stage_idx = 4 AND v_key IN ('', 'successfully_installed')) THEN
    RETURN 4;
  END IF;

  -- Installation Scheduled / In Progress / Training (Stage 3), or temporary stage 4, 5, 6
  IF v_key IN ('installation_scheduled', 'installation_in_progress', 'training_in_progress')
     OR p_stage_idx IN (4, 5, 6)
     OR (p_stage_idx = 3 AND v_key IN ('', 'installation_scheduled')) THEN
    RETURN 3;
  END IF;

  -- Demo Approved / Demo Created (Stage 2)
  IF v_key IN ('demo_approved', 'demo_created') OR (p_stage_idx = 2 AND v_key <> 'new_registration') THEN
    RETURN 2;
  END IF;

  -- Lapsed/Expired status (temporary stage 10 / key expired_or_churned):
  -- Use paid_subscription_start to determine prior stage accurately instead of guessing
  IF v_key = 'expired_or_churned' OR p_stage_idx = 10 THEN
    IF p_paid_start IS NOT NULL THEN
      RETURN 5;
    END IF;
    RETURN 2;
  END IF;

  RETURN 1;
END;
$$;

-- 2. Reconcile active clients that carry temporary 10-stage keys or indices > 5
--    (Preserves T908675, T721964, and all historical installation audit rows untouched)
UPDATE public.clients
SET
  installation_stage_idx = public.fn_map_client_stage_5(
    installation_stage_idx, installation_status, account_status, paid_subscription_start
  ),
  installation_status = CASE public.fn_map_client_stage_5(
    installation_stage_idx, installation_status, account_status, paid_subscription_start
  )
    WHEN 0 THEN 'cancelled_or_rejected'
    WHEN 2 THEN 'demo_approved'
    WHEN 3 THEN 'installation_scheduled'
    WHEN 4 THEN 'successfully_installed'
    WHEN 5 THEN 'active_customer'
    ELSE 'new_registration'
  END
WHERE installation_stage_idx > 5
   OR installation_status IN (
     'demo_created',
     'installation_in_progress',
     'training_in_progress',
     'subscription_pending',
     'expired_or_churned'
   );

-- 3. Restore 5-Stage insert check on client_installation_logs without rewriting history
ALTER TABLE public.client_installation_logs
  DROP CONSTRAINT IF EXISTS chk_stage_index_range;

ALTER TABLE public.client_installation_logs
  ADD CONSTRAINT chk_stage_index_range
  CHECK (stage_index IN (0, 1, 2, 3, 4, 5)) NOT VALID;

-- 4. Update Super Admin Dashboard Metrics RPC strictly to Stages 1–5 + Partner Accounting
CREATE OR REPLACE FUNCTION public.fn_superadmin_dashboard_metrics(
  p_start       TIMESTAMPTZ,
  p_end         TIMESTAMPTZ,
  p_granularity TEXT DEFAULT 'month'
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_start         TIMESTAMPTZ := COALESCE(p_start, date_trunc('month', NOW()));
  v_end           TIMESTAMPTZ := COALESCE(p_end, NOW());
  v_span          INTERVAL    := GREATEST(v_end - v_start, INTERVAL '1 day');
  v_prev_start    TIMESTAMPTZ := v_start - v_span;
  v_prev_end      TIMESTAMPTZ := v_start;
  v_trunc_unit    TEXT        := CASE WHEN p_granularity IN ('day', 'week', 'month') THEN p_granularity ELSE 'month' END;
  v_kpis          JSONB;
  v_stages        JSONB;
  v_series        JSONB;
  v_total_earned  NUMERIC;
  v_unmarked_aprv NUMERIC;
  v_paid_wd_all   NUMERIC;
  v_pending_liab  NUMERIC;
BEGIN
  IF NOT (public.is_admin() OR auth.role() = 'service_role') THEN
    RAISE EXCEPTION 'Access denied: Main Admin required' USING ERRCODE = '42501';
  END IF;

  -- Lifetime approved commissions & paid withdrawals up to v_end (no double counting)
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE status IN ('approved', 'available', 'paid')), 0),
    COALESCE(SUM(amount) FILTER (WHERE status IN ('approved', 'available')), 0)
  INTO v_total_earned, v_unmarked_aprv
  FROM public.referral_commissions
  WHERE created_at <= v_end;

  SELECT COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0)
  INTO v_paid_wd_all
  FROM public.withdrawal_requests
  WHERE COALESCE(payment_date, updated_at, created_at) <= v_end;

  v_pending_liab := LEAST(v_unmarked_aprv, GREATEST(0, v_total_earned - v_paid_wd_all));

  SELECT jsonb_build_object(
    'total_clients', (
      SELECT COUNT(*) FROM public.clients
      WHERE archived_at IS NULL AND created_at >= v_start AND created_at <= v_end
    ),
    'active_clients', (
      SELECT COUNT(*) FROM public.clients
      WHERE archived_at IS NULL AND account_status = 'active' AND created_at <= v_end
    ),
    'demo_trial_clients', (
      SELECT COUNT(*) FROM public.clients
      WHERE archived_at IS NULL AND account_status = 'demo' AND created_at <= v_end
    ),
    'paid_clients', (
      SELECT COUNT(*) FROM public.clients
      WHERE archived_at IS NULL
        AND (payment_status = 'paid' OR paid_subscription_start IS NOT NULL OR account_status = 'active')
        AND COALESCE(paid_subscription_start, created_at) >= v_start
        AND COALESCE(paid_subscription_start, created_at) <= v_end
    ),
    'pending_payment_clients', (
      SELECT COUNT(*) FROM public.clients
      WHERE archived_at IS NULL
        AND account_status NOT IN ('cancelled', 'suspended')
        AND COALESCE(payment_status, CASE WHEN paid_subscription_start IS NOT NULL OR account_status = 'active' THEN 'paid' ELSE 'pending' END) IN ('pending', 'overdue')
    ),
    'expired_subscriptions', (
      SELECT COUNT(*) FROM public.clients
      WHERE archived_at IS NULL
        AND (
          account_status = 'expired'
          OR (
            account_status IN ('active', 'demo')
            AND COALESCE(subscription_expires_at, demo_expiry_date) IS NOT NULL
            AND COALESCE(subscription_expires_at, demo_expiry_date) < NOW()
          )
        )
    ),
    'upcoming_renewals', (
      SELECT COUNT(*) FROM public.clients
      WHERE archived_at IS NULL
        AND account_status NOT IN ('cancelled', 'suspended', 'expired')
        AND COALESCE(subscription_expires_at, demo_expiry_date) IS NOT NULL
        AND COALESCE(subscription_expires_at, demo_expiry_date) BETWEEN NOW() AND (NOW() + INTERVAL '30 days')
    ),
    'new_leads', (
      SELECT COUNT(*) FROM public.partner_shop_leads
      WHERE created_at >= v_start AND created_at <= v_end
    ),
    -- Strictly clarified Partner Program Accounting Metrics (NOT company revenue)
    'total_referral_partners', (
      SELECT COUNT(*) FROM public.referral_partners WHERE status = 'active'
    ),
    'total_commissions_earned', (
      SELECT COALESCE(SUM(amount), 0)
      FROM public.referral_commissions
      WHERE status IN ('approved', 'available', 'paid')
        AND COALESCE(approved_at, created_at) >= v_start
        AND COALESCE(approved_at, created_at) <= v_end
    ),
    'pending_partner_commissions', v_pending_liab,
    'commissions_paid', (
      SELECT COALESCE(SUM(amount), 0)
      FROM public.withdrawal_requests
      WHERE status = 'paid'
        AND COALESCE(payment_date, updated_at, created_at) >= v_start
        AND COALESCE(payment_date, updated_at, created_at) <= v_end
    )
  ) INTO v_kpis;

  -- Stage 1..5 Breakdown (excluding cancelled Stage 0 from eligible completion denominator)
  WITH stage_defs(stage_idx, stage_name) AS (
    VALUES
      (1, 'New Registration'),
      (2, 'Demo Approved'),
      (3, 'Installation Scheduled'),
      (4, 'Successfully Installed'),
      (5, 'Active Customer')
  ),
  curr AS (
    SELECT public.fn_map_client_stage_5(installation_stage_idx, installation_status, account_status, paid_subscription_start) AS st,
           COUNT(*) AS cnt
    FROM public.clients
    WHERE archived_at IS NULL AND created_at >= v_start AND created_at <= v_end
    GROUP BY 1
  ),
  prev AS (
    SELECT public.fn_map_client_stage_5(installation_stage_idx, installation_status, account_status, paid_subscription_start) AS st,
           COUNT(*) AS cnt
    FROM public.clients
    WHERE archived_at IS NULL AND created_at >= v_prev_start AND created_at < v_prev_end
    GROUP BY 1
  ),
  tot AS (
    SELECT SUM(cnt) AS total_cnt FROM curr WHERE st BETWEEN 1 AND 5
  )
  SELECT jsonb_agg(
    jsonb_build_object(
      'stage_idx', sd.stage_idx,
      'stage_name', sd.stage_name,
      'count', COALESCE(c.cnt, 0),
      'prev_count', COALESCE(p.cnt, 0),
      'completion_pct', CASE WHEN COALESCE(t.total_cnt, 0) > 0
        THEN ROUND((COALESCE(c.cnt, 0)::numeric / t.total_cnt::numeric) * 100, 1)
        ELSE 0 END
    ) ORDER BY sd.stage_idx
  )
  INTO v_stages
  FROM stage_defs sd
  CROSS JOIN tot t
  LEFT JOIN curr c ON c.st = sd.stage_idx
  LEFT JOIN prev p ON p.st = sd.stage_idx;

  -- Multi-Series Time Bucket Aggregation
  WITH buckets AS (
    SELECT generate_series(
      date_trunc(v_trunc_unit, v_start AT TIME ZONE 'Asia/Kolkata'),
      date_trunc(v_trunc_unit, v_end AT TIME ZONE 'Asia/Kolkata'),
      ('1 ' || v_trunc_unit)::interval
    ) AS bucket_ts
  ),
  c_agg AS (
    SELECT
      date_trunc(v_trunc_unit, created_at AT TIME ZONE 'Asia/Kolkata') AS b,
      COUNT(*) FILTER (WHERE archived_at IS NULL) AS new_clients,
      COUNT(*) FILTER (WHERE archived_at IS NULL AND public.fn_map_client_stage_5(installation_stage_idx, installation_status, account_status, paid_subscription_start) IN (4, 5)) AS completed_installations,
      COUNT(*) FILTER (WHERE archived_at IS NULL AND (payment_status = 'paid' OR paid_subscription_start IS NOT NULL)) AS paid_subscriptions,
      COUNT(*) FILTER (WHERE archived_at IS NULL AND renewal_status = 'auto_renew' AND paid_subscription_start IS NOT NULL AND last_payment_date IS NOT NULL) AS renewals
    FROM public.clients
    WHERE created_at >= v_start AND created_at <= v_end
    GROUP BY 1
  ),
  l_agg AS (
    SELECT
      date_trunc(v_trunc_unit, created_at AT TIME ZONE 'Asia/Kolkata') AS b,
      COUNT(*) AS new_leads
    FROM public.partner_shop_leads
    WHERE created_at >= v_start AND created_at <= v_end
    GROUP BY 1
  )
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'bucket', to_char(bk.bucket_ts, CASE WHEN v_trunc_unit IN ('day', 'week') THEN 'DD Mon' ELSE 'Mon YYYY' END),
      'bucket_iso', to_char(bk.bucket_ts, 'YYYY-MM-DD'),
      'new_clients', COALESCE(ca.new_clients, 0),
      'new_leads', COALESCE(la.new_leads, 0),
      'completed_installations', COALESCE(ca.completed_installations, 0),
      'paid_subscriptions', COALESCE(ca.paid_subscriptions, 0),
      'renewals', COALESCE(ca.renewals, 0)
    ) ORDER BY bk.bucket_ts
  ), '[]'::jsonb)
  INTO v_series
  FROM buckets bk
  LEFT JOIN c_agg ca ON ca.b = bk.bucket_ts
  LEFT JOIN l_agg la ON la.b = bk.bucket_ts;

  RETURN jsonb_build_object(
    'kpis', v_kpis,
    'stages', COALESCE(v_stages, '[]'::jsonb),
    'series', v_series
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_superadmin_dashboard_metrics(TIMESTAMPTZ, TIMESTAMPTZ, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_superadmin_dashboard_metrics(TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
