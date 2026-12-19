-- ==============================================================================
-- RSP MEDIBILL PORTAL MIGRATION 042
-- File: supabase/migrations/portal/042_superadmin_dashboard_clients_delete.sql
-- Purpose:
--   1. Extend installation pipeline support from Stages 1..5 to full Stages 1..10
--      while preserving 100% of existing client_installation_logs history.
--   2. Add additive archival & payment tracking fields on public.clients
--      (archived_at, archived_by, archive_reason, payment_status, last_payment_date).
--   3. Provide Super Admin Dashboard date-filtered analytics RPC:
--      fn_superadmin_dashboard_metrics(p_start_ts, p_end_ts, p_granularity)
--   4. Provide Server-Side Paginated & Filtered Clients Directory RPC:
--      fn_admin_list_clients_paginated(...)
--   5. Provide Safe Archive / Reactivate / Dependency Inspection / Legal-Retention-Guarded
--      Permanent Delete RPCs:
--      - fn_admin_archive_client_shop(...)
--      - fn_admin_reactivate_client_shop(...)
--      - fn_admin_inspect_client_dependencies(...)
--      - fn_admin_permanently_delete_client(...)
--
-- Safety:
--   - Does NOT touch production shop records (T908675, T721964, etc.).
--   - Does NOT depend on migrations 036, 037, or 038.
--   - DO NOT run remotely without explicit DBA review.
-- ==============================================================================

BEGIN;

-- ==============================================================================
-- 1. ADDITIVE CLIENT ARCHIVAL, PAYMENT & 10-STAGE CONSTRAINT EXTENSION
-- ==============================================================================

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS archived_by TEXT,
  ADD COLUMN IF NOT EXISTS archive_reason TEXT,
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS last_payment_date TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_clients_payment_status'
  ) THEN
    ALTER TABLE public.clients
      ADD CONSTRAINT chk_clients_payment_status
      CHECK (payment_status IN ('paid', 'pending', 'overdue', 'trial', 'waived'));
  END IF;
END $$;

-- Extend client_installation_logs constraint from 0..5 to 0..10 (non-destructive)
DO $$
BEGIN
  IF to_regclass('public.client_installation_logs') IS NOT NULL THEN
    ALTER TABLE public.client_installation_logs
      DROP CONSTRAINT IF EXISTS chk_stage_index_range;
    ALTER TABLE public.client_installation_logs
      ADD CONSTRAINT chk_stage_index_range CHECK (stage_index >= 0 AND stage_index <= 10);
  END IF;
END $$;

-- Deterministic mapping helper preserving legacy 5-stage records into Stages 1..10
CREATE OR REPLACE FUNCTION public.fn_map_client_stage_10(
  p_stage_idx      INTEGER,
  p_stage_key      TEXT,
  p_account_status TEXT,
  p_tenant_id      TEXT DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_key TEXT := LOWER(TRIM(COALESCE(p_stage_key, '')));
  v_st  TEXT := LOWER(TRIM(COALESCE(p_account_status, '')));
BEGIN
  IF v_key = 'cancelled_or_rejected' OR p_stage_idx = 0 OR v_st = 'cancelled' THEN
    RETURN 0;
  END IF;
  IF v_st = 'expired' OR v_key = 'expired_or_churned' OR p_stage_idx = 10 THEN
    RETURN 10;
  END IF;
  IF v_key = 'active_customer' OR p_stage_idx = 9 OR (p_stage_idx = 5 AND v_key IN ('', 'active_customer')) THEN
    RETURN 9;
  END IF;
  IF v_key = 'subscription_pending' OR p_stage_idx = 8 THEN
    RETURN 8;
  END IF;
  IF v_key = 'successfully_installed' OR p_stage_idx = 7 OR (p_stage_idx = 4 AND v_key IN ('', 'successfully_installed')) THEN
    RETURN 7;
  END IF;
  IF v_key = 'training_in_progress' OR p_stage_idx = 6 THEN
    RETURN 6;
  END IF;
  IF v_key = 'installation_in_progress' OR p_stage_idx = 5 THEN
    RETURN 5;
  END IF;
  IF v_key = 'installation_scheduled' OR p_stage_idx = 4 OR (p_stage_idx = 3 AND v_key IN ('', 'installation_scheduled')) THEN
    RETURN 4;
  END IF;
  IF v_key = 'demo_created' OR p_stage_idx = 3 THEN
    RETURN 3;
  END IF;
  IF v_key = 'demo_approved' OR p_stage_idx = 2 THEN
    IF NULLIF(TRIM(COALESCE(p_tenant_id, '')), '') IS NOT NULL THEN
      RETURN 3;
    END IF;
    RETURN 2;
  END IF;
  RETURN 1;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_clients_status_archived_created
  ON public.clients(account_status, archived_at, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_clients_payment_renewal
  ON public.clients(payment_status, subscription_expires_at, demo_expiry_date);
CREATE INDEX IF NOT EXISTS idx_clients_gst_no
  ON public.clients(UPPER(gst_no)) WHERE gst_no IS NOT NULL;

-- ==============================================================================
-- 2. SUPER ADMIN DASHBOARD DATE-FILTERED METRICS & TIME-SERIES RPC
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.fn_superadmin_dashboard_metrics(
  p_start_ts    TIMESTAMPTZ DEFAULT NULL,
  p_end_ts      TIMESTAMPTZ DEFAULT NULL,
  p_granularity TEXT DEFAULT 'month'
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_start       TIMESTAMPTZ := COALESCE(p_start_ts, '2020-01-01T00:00:00Z'::timestamptz);
  v_end         TIMESTAMPTZ := COALESCE(p_end_ts, NOW());
  v_span        INTERVAL;
  v_prev_start  TIMESTAMPTZ;
  v_prev_end    TIMESTAMPTZ;
  v_trunc_unit  TEXT;
  v_kpis        JSONB;
  v_stages      JSONB;
  v_series      JSONB;
BEGIN
  IF NOT (public.is_admin() OR auth.role() = 'service_role') THEN
    RAISE EXCEPTION 'Access denied: Main Admin required' USING ERRCODE = '42501';
  END IF;

  v_trunc_unit := CASE LOWER(TRIM(COALESCE(p_granularity, 'month')))
    WHEN 'day' THEN 'day'
    WHEN 'week' THEN 'week'
    ELSE 'month'
  END;

  v_span := GREATEST(v_end - v_start, INTERVAL '1 day');
  v_prev_end := v_start;
  v_prev_start := v_start - v_span;

  -- KPI Snapshot within [v_start, v_end]
  SELECT jsonb_build_object(
    'total_clients', COUNT(*) FILTER (WHERE archived_at IS NULL AND created_at >= v_start AND created_at <= v_end),
    'active_clients', COUNT(*) FILTER (WHERE archived_at IS NULL AND account_status = 'active' AND created_at <= v_end),
    'demo_trial_clients', COUNT(*) FILTER (WHERE archived_at IS NULL AND account_status = 'demo' AND created_at <= v_end),
    'paid_clients', COUNT(*) FILTER (
      WHERE archived_at IS NULL
        AND (payment_status = 'paid' OR paid_subscription_start IS NOT NULL OR account_status = 'active')
        AND COALESCE(paid_subscription_start, created_at) >= v_start
        AND COALESCE(paid_subscription_start, created_at) <= v_end
    ),
    'pending_payment_clients', COUNT(*) FILTER (
      WHERE archived_at IS NULL
        AND account_status NOT IN ('cancelled', 'suspended')
        AND payment_status IN ('pending', 'overdue')
        AND paid_subscription_start IS NULL
    ),
    'expired_subscriptions', COUNT(*) FILTER (
      WHERE archived_at IS NULL
        AND (
          account_status = 'expired'
          OR (
            COALESCE(subscription_expires_at, demo_expiry_date) IS NOT NULL
            AND COALESCE(subscription_expires_at, demo_expiry_date) < NOW()
            AND account_status NOT IN ('cancelled', 'suspended')
          )
        )
    ),
    'upcoming_renewals', COUNT(*) FILTER (
      WHERE archived_at IS NULL
        AND account_status IN ('active', 'demo')
        AND COALESCE(subscription_expires_at, demo_expiry_date) BETWEEN NOW() AND (NOW() + INTERVAL '30 days')
    ),
    'new_leads', (
      SELECT COUNT(*)
      FROM public.partner_shop_leads l
      WHERE l.created_at >= v_start AND l.created_at <= v_end
    )
  )
  INTO v_kpis
  FROM public.clients;

  -- Stage 1..10 Distribution + Comparison vs Previous Window
  WITH stage_defs AS (
    SELECT s AS stage_idx,
      CASE s
        WHEN 1 THEN 'New Registration'
        WHEN 2 THEN 'Demo Approved'
        WHEN 3 THEN 'Demo Created'
        WHEN 4 THEN 'Installation Scheduled'
        WHEN 5 THEN 'Installation In Progress'
        WHEN 6 THEN 'Staff Training'
        WHEN 7 THEN 'Successfully Installed'
        WHEN 8 THEN 'Subscription Pending'
        WHEN 9 THEN 'Active Customer'
        WHEN 10 THEN 'Expired / Churned'
      END AS stage_name
    FROM generate_series(1, 10) AS s
  ),
  curr AS (
    SELECT public.fn_map_client_stage_10(installation_stage_idx, installation_status, account_status, tenant_id) AS st,
           COUNT(*) AS cnt
    FROM public.clients
    WHERE archived_at IS NULL AND created_at >= v_start AND created_at <= v_end
    GROUP BY 1
  ),
  prev AS (
    SELECT public.fn_map_client_stage_10(installation_stage_idx, installation_status, account_status, tenant_id) AS st,
           COUNT(*) AS cnt
    FROM public.clients
    WHERE archived_at IS NULL AND created_at >= v_prev_start AND created_at < v_prev_end
    GROUP BY 1
  ),
  tot AS (
    SELECT GREATEST(SUM(cnt), 1) AS total_cnt FROM curr WHERE st BETWEEN 1 AND 10
  )
  SELECT jsonb_agg(
    jsonb_build_object(
      'stage_idx', sd.stage_idx,
      'stage_name', sd.stage_name,
      'count', COALESCE(c.cnt, 0),
      'prev_count', COALESCE(p.cnt, 0),
      'completion_pct', ROUND((COALESCE(c.cnt, 0)::numeric / t.total_cnt::numeric) * 100, 1)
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
      COUNT(*) FILTER (WHERE archived_at IS NULL AND public.fn_map_client_stage_10(installation_stage_idx, installation_status, account_status, tenant_id) IN (7, 9)) AS completed_installations,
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
      'bucket', to_char(bk.bucket_ts, CASE WHEN v_trunc_unit = 'day' THEN 'DD Mon' WHEN v_trunc_unit = 'week' THEN 'DD Mon' ELSE 'Mon YYYY' END),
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

-- ==============================================================================
-- 3. SERVER-SIDE PAGINATED CLIENTS DIRECTORY RPC
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.fn_admin_list_clients_paginated(
  p_page               INTEGER DEFAULT 1,
  p_page_size          INTEGER DEFAULT 15,
  p_status_filter      TEXT DEFAULT 'active',
  p_business_type_id   TEXT DEFAULT 'all',
  p_product_edition_id TEXT DEFAULT 'all',
  p_search             TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_page     INTEGER := GREATEST(COALESCE(p_page, 1), 1);
  v_size     INTEGER := LEAST(GREATEST(COALESCE(p_page_size, 15), 1), 100);
  v_offset   INTEGER := (v_page - 1) * v_size;
  v_status   TEXT := LOWER(TRIM(COALESCE(p_status_filter, 'active')));
  v_bt       TEXT := LOWER(TRIM(COALESCE(p_business_type_id, 'all')));
  v_ed       TEXT := LOWER(TRIM(COALESCE(p_product_edition_id, 'all')));
  v_q        TEXT := LOWER(TRIM(COALESCE(p_search, '')));
  v_total    INTEGER := 0;
  v_items    JSONB := '[]'::jsonb;
BEGIN
  IF NOT (public.is_admin() OR auth.role() = 'service_role') THEN
    RAISE EXCEPTION 'Access denied: Main Admin required' USING ERRCODE = '42501';
  END IF;

  WITH filtered AS (
    SELECT c.*
    FROM public.clients c
    WHERE
      (
        v_status = 'all' AND c.archived_at IS NULL
        OR (v_status = 'active' AND c.archived_at IS NULL AND c.account_status = 'active')
        OR (v_status = 'suspended' AND (c.account_status = 'suspended' OR c.archived_at IS NOT NULL))
        OR (v_status = 'expired' AND c.archived_at IS NULL AND (
            c.account_status = 'expired'
            OR (COALESCE(c.subscription_expires_at, c.demo_expiry_date) IS NOT NULL AND COALESCE(c.subscription_expires_at, c.demo_expiry_date) < NOW())
        ))
        OR (v_status = 'paid' AND c.archived_at IS NULL AND (c.payment_status = 'paid' OR c.paid_subscription_start IS NOT NULL))
        OR (v_status = 'payment_pending' AND c.archived_at IS NULL AND c.payment_status IN ('pending', 'overdue') AND c.paid_subscription_start IS NULL)
        OR (v_status = 'renewal_due' AND c.archived_at IS NULL AND COALESCE(c.subscription_expires_at, c.demo_expiry_date) BETWEEN NOW() AND (NOW() + INTERVAL '30 days'))
        OR (v_status = 'demo' AND c.archived_at IS NULL AND c.account_status = 'demo')
      )
      AND (v_bt = 'all' OR COALESCE(LOWER(c.business_type_id), 'retailer') = v_bt)
      AND (v_ed = 'all' OR COALESCE(LOWER(c.product_edition_id), 'rsp_medibill') = v_ed)
      AND (
        v_q = ''
        OR LOWER(c.id) LIKE '%' || v_q || '%'
        OR LOWER(COALESCE(c.tenant_id, '')) LIKE '%' || v_q || '%'
        OR LOWER(c.shop_name) LIKE '%' || v_q || '%'
        OR LOWER(c.owner_name) LIKE '%' || v_q || '%'
        OR LOWER(c.phone) LIKE '%' || v_q || '%'
        OR LOWER(COALESCE(c.gst_no, '')) LIKE '%' || v_q || '%'
      )
  )
  SELECT
    (SELECT COUNT(*) FROM filtered),
    COALESCE((
      SELECT jsonb_agg(row_to_json(paged))
      FROM (
        SELECT * FROM filtered
        ORDER BY created_at DESC
        LIMIT v_size OFFSET v_offset
      ) paged
    ), '[]'::jsonb)
  INTO v_total, v_items;

  RETURN jsonb_build_object(
    'total_count', v_total,
    'page', v_page,
    'page_size', v_size,
    'items', v_items
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_admin_list_clients_paginated(INTEGER, INTEGER, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_list_clients_paginated(INTEGER, INTEGER, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

-- ==============================================================================
-- 4. SHOP ARCHIVE / REACTIVATE & LEGAL-RETENTION-GUARDED PERMANENT DELETE
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.fn_admin_archive_client_shop(
  p_client_id TEXT,
  p_reason    TEXT DEFAULT 'Deactivated / archived by Super Admin'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_client RECORD;
BEGIN
  IF NOT (public.is_admin() OR auth.role() = 'service_role') THEN
    RAISE EXCEPTION 'Access denied: Main Admin required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_client FROM public.clients WHERE id = TRIM(p_client_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client % not found', p_client_id;
  END IF;

  IF v_client.tenant_id = 'T001' THEN
    RAISE EXCEPTION 'Protected primary system tenant cannot be archived' USING ERRCODE = '42501';
  END IF;

  UPDATE public.clients
  SET account_status = 'suspended',
      archived_at = NOW(),
      archived_by = COALESCE(auth.uid()::text, 'Main Admin'),
      archive_reason = COALESCE(NULLIF(TRIM(p_reason), ''), 'Deactivated / archived by Super Admin'),
      updated_at = NOW()
  WHERE id = v_client.id;

  IF v_client.tenant_id IS NOT NULL THEN
    UPDATE public.tenants SET active = false WHERE id = v_client.tenant_id;
    UPDATE public.profiles SET active = false WHERE tenant_id = v_client.tenant_id;
    IF to_regclass('public.supplier_companies') IS NOT NULL THEN
      UPDATE public.supplier_companies SET status = 'suspended', updated_at = NOW()
      WHERE tenant_id = v_client.tenant_id;
    END IF;
  END IF;

  INSERT INTO public.portal_audit_logs (
    id, actor_name, actor_role, action, entity_type, entity_id, new_value, created_at
  ) VALUES (
    'AUDIT-' || to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSMS'),
    'Main Admin', 'superadmin', 'ARCHIVE_CLIENT_SHOP', 'client', v_client.id,
    jsonb_build_object('tenant_id', v_client.tenant_id, 'reason', p_reason), NOW()
  );

  RETURN jsonb_build_object('success', true, 'client_id', v_client.id, 'tenant_id', v_client.tenant_id, 'status', 'suspended');
END;
$$;

REVOKE ALL ON FUNCTION public.fn_admin_archive_client_shop(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_archive_client_shop(TEXT, TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_admin_reactivate_client_shop(p_client_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_client RECORD;
BEGIN
  IF NOT (public.is_admin() OR auth.role() = 'service_role') THEN
    RAISE EXCEPTION 'Access denied: Main Admin required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_client FROM public.clients WHERE id = TRIM(p_client_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client % not found', p_client_id;
  END IF;

  UPDATE public.clients
  SET account_status = CASE WHEN paid_subscription_start IS NOT NULL THEN 'active' ELSE 'demo' END,
      archived_at = NULL,
      archived_by = NULL,
      archive_reason = NULL,
      updated_at = NOW()
  WHERE id = v_client.id;

  IF v_client.tenant_id IS NOT NULL THEN
    UPDATE public.tenants SET active = true WHERE id = v_client.tenant_id;
    UPDATE public.profiles SET active = true WHERE tenant_id = v_client.tenant_id;
    IF to_regclass('public.supplier_companies') IS NOT NULL THEN
      UPDATE public.supplier_companies SET status = 'active', updated_at = NOW()
      WHERE tenant_id = v_client.tenant_id;
    END IF;
  END IF;

  INSERT INTO public.portal_audit_logs (
    id, actor_name, actor_role, action, entity_type, entity_id, new_value, created_at
  ) VALUES (
    'AUDIT-' || to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSMS'),
    'Main Admin', 'superadmin', 'REACTIVATE_CLIENT_SHOP', 'client', v_client.id,
    jsonb_build_object('tenant_id', v_client.tenant_id), NOW()
  );

  RETURN jsonb_build_object('success', true, 'client_id', v_client.id);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_admin_reactivate_client_shop(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_reactivate_client_shop(TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_admin_inspect_client_dependencies(p_client_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_client   RECORD;
  v_tid      TEXT;
  v_counts   JSONB := '{}'::jsonb;
  v_cnt      BIGINT := 0;
  v_sales    BIGINT := 0;
  v_purch    BIGINT := 0;
  v_sup_inv  BIGINT := 0;
  v_sup_pay  BIGINT := 0;
  v_paid_com BIGINT := 0;
  v_tbl      TEXT;
  v_tables   TEXT[] := ARRAY[
    'profiles', 'employees', 'medicines', 'medicine_barcodes',
    'purchases', 'purchase_items', 'sales', 'sale_items',
    'customers', 'suppliers', 'loans', 'loan_transactions',
    'sales_returns', 'purchase_returns', 'storage_movements',
    'stock_adjustments', 'client_subscriptions'
  ];
  v_sup_comp_id TEXT;
BEGIN
  IF NOT (public.is_admin() OR auth.role() = 'service_role') THEN
    RAISE EXCEPTION 'Access denied: Main Admin required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_client FROM public.clients WHERE id = TRIM(p_client_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client % not found', p_client_id;
  END IF;

  v_tid := v_client.tenant_id;

  IF v_tid IS NOT NULL THEN
    FOREACH v_tbl IN ARRAY v_tables LOOP
      IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
        EXECUTE format('SELECT COUNT(*) FROM public.%I WHERE tenant_id = $1', v_tbl) INTO v_cnt USING v_tid;
        v_counts := v_counts || jsonb_build_object(v_tbl, v_cnt);
      END IF;
    END LOOP;

    v_sales := COALESCE((v_counts ->> 'sales')::bigint, 0);
    v_purch := COALESCE((v_counts ->> 'purchases')::bigint, 0);

    IF to_regclass('public.supplier_companies') IS NOT NULL THEN
      SELECT id INTO v_sup_comp_id FROM public.supplier_companies WHERE tenant_id = v_tid LIMIT 1;
      IF v_sup_comp_id IS NOT NULL THEN
        IF to_regclass('public.supplier_sales_invoices') IS NOT NULL THEN
          SELECT COUNT(*) INTO v_sup_inv FROM public.supplier_sales_invoices WHERE company_id = v_sup_comp_id;
        END IF;
        IF to_regclass('public.supplier_payments') IS NOT NULL THEN
          SELECT COUNT(*) INTO v_sup_pay FROM public.supplier_payments WHERE company_id = v_sup_comp_id;
        END IF;
        v_counts := v_counts || jsonb_build_object('supplier_sales_invoices', v_sup_inv, 'supplier_payments', v_sup_pay);
      END IF;
    END IF;
  END IF;

  SELECT COUNT(*) INTO v_paid_com
  FROM public.referral_commissions
  WHERE client_id = v_client.id AND status IN ('available', 'paid');

  v_counts := v_counts || jsonb_build_object(
    'referral_commissions_settled', v_paid_com,
    'client_installation_logs', (SELECT COUNT(*) FROM public.client_installation_logs WHERE client_id = v_client.id)
  );

  RETURN jsonb_build_object(
    'client_id', v_client.id,
    'tenant_id', v_tid,
    'shop_name', v_client.shop_name,
    'protected_system_account', (v_tid = 'T001' OR EXISTS (
      SELECT 1 FROM public.portal_admin_users pau
      JOIN public.profiles p ON p.id = pau.user_id
      WHERE p.tenant_id = v_tid
    )),
    'legal_retention_blocked', (v_sales > 0 OR v_purch > 0 OR v_sup_inv > 0 OR v_sup_pay > 0 OR v_paid_com > 0),
    'counts', v_counts
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_admin_inspect_client_dependencies(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_inspect_client_dependencies(TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_admin_permanently_delete_client(
  p_client_id         TEXT,
  p_confirm_client_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_client   RECORD;
  v_dep      JSONB;
  v_tid      TEXT;
  v_sup_comp TEXT;
BEGIN
  IF NOT (public.is_admin() OR auth.role() = 'service_role') THEN
    RAISE EXCEPTION 'Access denied: Only Super Admin can delete a client account' USING ERRCODE = '42501';
  END IF;

  IF TRIM(COALESCE(p_confirm_client_id, '')) <> TRIM(COALESCE(p_client_id, '')) THEN
    RETURN jsonb_build_object(
      'success', false,
      'deleted', false,
      'error', 'Confirmation Client ID does not match exactly.'
    );
  END IF;

  SELECT * INTO v_client FROM public.clients WHERE id = TRIM(p_client_id);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'deleted', false, 'error', 'Client not found.');
  END IF;

  v_dep := public.fn_admin_inspect_client_dependencies(v_client.id);

  IF COALESCE((v_dep ->> 'protected_system_account')::boolean, false) THEN
    RETURN jsonb_build_object(
      'success', false,
      'deleted', false,
      'retention_blocked', true,
      'error', 'Cannot delete a protected system or administrator-linked account.'
    );
  END IF;

  IF COALESCE((v_dep ->> 'legal_retention_blocked')::boolean, false) THEN
    RETURN jsonb_build_object(
      'success', false,
      'deleted', false,
      'retention_blocked', true,
      'counts', v_dep -> 'counts',
      'error', 'Legal accounting retention policy prevents permanent deletion because billing/invoice/payment/commission ledger records exist. Use Deactivate / Archive instead.'
    );
  END IF;

  v_tid := v_client.tenant_id;

  -- Child-first clean removal of empty / non-accounting test/draft records
  IF v_tid IS NOT NULL THEN
    IF to_regclass('public.supplier_companies') IS NOT NULL THEN
      SELECT id INTO v_sup_comp FROM public.supplier_companies WHERE tenant_id = v_tid LIMIT 1;
      IF v_sup_comp IS NOT NULL THEN
        DELETE FROM public.supplier_audit_logs WHERE company_id = v_sup_comp;
        DELETE FROM public.supplier_stock_movements WHERE company_id = v_sup_comp;
        DELETE FROM public.supplier_batches WHERE company_id = v_sup_comp;
        DELETE FROM public.supplier_products WHERE company_id = v_sup_comp;
        DELETE FROM public.supplier_retailer_customers WHERE company_id = v_sup_comp;
        DELETE FROM public.supplier_users WHERE company_id = v_sup_comp;
        DELETE FROM public.supplier_branches WHERE company_id = v_sup_comp;
        DELETE FROM public.supplier_companies WHERE id = v_sup_comp;
      END IF;
    END IF;

    IF to_regclass('public.client_subscriptions') IS NOT NULL THEN
      DELETE FROM public.client_subscriptions WHERE tenant_id = v_tid OR client_id = v_client.id;
    END IF;
    DELETE FROM public.medicines WHERE tenant_id = v_tid;
    DELETE FROM public.employees WHERE tenant_id = v_tid;
    DELETE FROM public.profiles WHERE tenant_id = v_tid;
    DELETE FROM public.tenants WHERE id = v_tid;
  END IF;

  DELETE FROM public.client_installation_logs WHERE client_id = v_client.id;
  DELETE FROM public.referral_commissions WHERE client_id = v_client.id AND status = 'pending';
  DELETE FROM public.clients WHERE id = v_client.id;

  INSERT INTO public.portal_audit_logs (
    id, actor_name, actor_role, action, entity_type, entity_id, previous_value, created_at
  ) VALUES (
    'AUDIT-' || to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSMS'),
    'Main Admin', 'superadmin', 'PERMANENT_DELETE_CLIENT_SHOP', 'client', v_client.id,
    jsonb_build_object('shop_name', v_client.shop_name, 'tenant_id', v_tid, 'counts', v_dep -> 'counts'),
    NOW()
  );

  RETURN jsonb_build_object('success', true, 'deleted', true, 'client_id', v_client.id);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_admin_permanently_delete_client(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_permanently_delete_client(TEXT, TEXT) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
