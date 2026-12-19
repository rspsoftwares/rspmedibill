-- ==============================================================================
-- RSP MEDIBILL PORTAL MIGRATION 041
-- File: supabase/migrations/portal/041_supplier_erp_rpcs.sql
-- Depends On: 039_editions_plans_and_partner_login_fix.sql, 040_supplier_erp_schema.sql
-- Purpose:
--   Atomic, transaction-safe SECURITY DEFINER RPCs for RSP MediBill ERP:
--     1. fn_supplier_lookup_registered_retailer(p_query)
--     2. fn_supplier_add_branch(...)         (enforces max_branches entitlement)
--     3. fn_supplier_register_staff(...)     (enforces max_users entitlement)
--     4. fn_supplier_record_purchase(...)    (purchase + batch upsert + ledger)
--     5. fn_supplier_finalize_invoice(...)   (idempotent, advisory-locked, FOR UPDATE stock)
--     6. fn_supplier_cancel_invoice(...)     (atomic stock + ledger reversal)
--     7. fn_supplier_record_payment(...)     (allocations + ledger + invoice balance)
--     8. fn_supplier_record_sales_return(...) (credit note + batch restock)
--     9. fn_supplier_transfer_stock(...)     (inter-branch atomic stock transfer)
--
-- Safety Rules:
--   - Fixed search_path = public, pg_temp on every SECURITY DEFINER function.
--   - Explicit caller authorization via fn_can_access_supplier_branch / is_admin().
--   - Subscription status & feature entitlements verified on backend before mutations.
--   - Never modifies retailer stock, retailer purchases, or retailer invoices.
-- ==============================================================================

BEGIN;

-- ==============================================================================
-- 1. EXPLICIT RETAILER DIRECTORY LOOKUP (Safe Tenant-Isolated Read)
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.fn_supplier_lookup_registered_retailer(p_query TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean TEXT := LOWER(TRIM(COALESCE(p_query, '')));
  v_digits TEXT;
  v_caller RECORD;
  v_rows JSONB := '[]'::jsonb;
BEGIN
  SELECT * INTO v_caller FROM public.fn_supplier_current_user() LIMIT 1;
  IF NOT FOUND AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only authorized Supplier ERP users may query retailer directory'
      USING ERRCODE = '42501';
  END IF;

  IF length(v_clean) < 2 THEN
    RETURN jsonb_build_object('success', true, 'items', '[]'::jsonb);
  END IF;

  v_digits := regexp_replace(v_clean, '[^0-9]', '', 'g');

  SELECT COALESCE(jsonb_agg(row_to_json(r)), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT
      t.id AS tenant_id,
      t.name AS shop_name,
      t.admin_name AS owner_name,
      t.admin_phone AS mobile,
      c.city,
      c.district,
      c.state,
      c.pincode,
      c.address,
      c.gst_no AS gstin,
      c.drug_license_no,
      c.email
    FROM public.tenants t
    LEFT JOIN public.clients c ON c.tenant_id = t.id
    WHERE t.active IS TRUE
      AND COALESCE(t.business_type_id, 'retailer') = 'retailer'
      AND t.id NOT LIKE 'T_PROBE%'
      AND (
        LOWER(t.id) = v_clean
        OR LOWER(t.name) LIKE '%' || v_clean || '%'
        OR (c.gst_no IS NOT NULL AND UPPER(c.gst_no) = UPPER(TRIM(p_query)))
        OR (length(v_digits) >= 6 AND t.admin_phone LIKE '%' || v_digits || '%')
      )
    ORDER BY t.name ASC
    LIMIT 15
  ) r;

  RETURN jsonb_build_object('success', true, 'items', v_rows);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_supplier_lookup_registered_retailer(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_supplier_lookup_registered_retailer(TEXT) TO authenticated, service_role;

-- ==============================================================================
-- 2. MULTI-BRANCH & STAFF QUOTA ENFORCEMENT RPCS
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.fn_supplier_add_branch(
  p_company_id      TEXT,
  p_branch_code     TEXT,
  p_branch_name     TEXT,
  p_address         TEXT DEFAULT NULL,
  p_city            TEXT DEFAULT NULL,
  p_district        TEXT DEFAULT NULL,
  p_state           TEXT DEFAULT 'Karnataka',
  p_pincode         TEXT DEFAULT NULL,
  p_contact_person  TEXT DEFAULT NULL,
  p_phone           TEXT DEFAULT NULL,
  p_gstin           TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company       RECORD;
  v_ent           JSONB;
  v_max_branches  INTEGER;
  v_cur_count     INTEGER;
  v_branch_id     TEXT;
BEGIN
  IF NOT public.fn_can_access_supplier_branch(p_company_id, NULL, ARRAY['supplier_owner']) THEN
    RAISE EXCEPTION 'Only Company Owner or Super Admin can add branches' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_company FROM public.supplier_companies WHERE id = p_company_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Supplier company % not found', p_company_id USING ERRCODE = '22023';
  END IF;

  v_ent := public.fn_assert_entitlement(v_company.tenant_id, NULL);
  v_max_branches := COALESCE((v_ent ->> 'max_branches')::integer, 1);

  SELECT COUNT(*) INTO v_cur_count
  FROM public.supplier_branches
  WHERE company_id = p_company_id AND status = 'active';

  IF v_cur_count >= v_max_branches THEN
    RAISE EXCEPTION 'Branch limit reached (% / % allowed by plan %). Upgrade subscription to add more branches.',
      v_cur_count, v_max_branches, COALESCE(v_ent ->> 'plan_id', 'current')
      USING ERRCODE = '42501';
  END IF;

  v_branch_id := 'BR-' || UPPER(regexp_replace(p_company_id || '-' || p_branch_code, '[^A-Za-z0-9\-]', '', 'g'));

  INSERT INTO public.supplier_branches (
    id, company_id, branch_code, branch_name, is_head_office,
    address, city, district, state, pincode, contact_person, phone, gstin, status
  ) VALUES (
    v_branch_id,
    p_company_id,
    UPPER(TRIM(p_branch_code)),
    TRIM(p_branch_name),
    false,
    NULLIF(TRIM(COALESCE(p_address, '')), ''),
    NULLIF(TRIM(COALESCE(p_city, '')), ''),
    NULLIF(TRIM(COALESCE(p_district, '')), ''),
    COALESCE(NULLIF(TRIM(p_state), ''), v_company.state, 'Karnataka'),
    NULLIF(TRIM(COALESCE(p_pincode, '')), ''),
    NULLIF(TRIM(COALESCE(p_contact_person, '')), ''),
    NULLIF(TRIM(COALESCE(p_phone, '')), ''),
    NULLIF(UPPER(TRIM(COALESCE(p_gstin, ''))), ''),
    'active'
  );

  INSERT INTO public.supplier_audit_logs (
    id, company_id, branch_id, actor_id, actor_name, actor_role, action, entity_type, entity_id, new_data
  ) VALUES (
    'SAL-' || to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSMS'),
    p_company_id, v_branch_id, auth.uid(), 'Owner/Admin', 'supplier_owner',
    'CREATE_BRANCH', 'supplier_branch', v_branch_id,
    jsonb_build_object('branch_code', p_branch_code, 'branch_name', p_branch_name)
  );

  RETURN jsonb_build_object('success', true, 'branch_id', v_branch_id);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_supplier_add_branch(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_supplier_add_branch(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_supplier_register_staff(
  p_company_id   TEXT,
  p_branch_id    TEXT,
  p_full_name    TEXT,
  p_phone        TEXT,
  p_email        TEXT DEFAULT NULL,
  p_role         TEXT DEFAULT 'staff',
  p_permissions  JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company    RECORD;
  v_ent        JSONB;
  v_max_users  INTEGER;
  v_cur_count  INTEGER;
  v_user_id    TEXT;
BEGIN
  IF NOT public.fn_can_access_supplier_branch(p_company_id, p_branch_id, ARRAY['supplier_owner', 'branch_manager']) THEN
    RAISE EXCEPTION 'Unauthorized to add supplier staff' USING ERRCODE = '42501';
  END IF;

  IF p_role NOT IN ('supplier_owner', 'branch_manager', 'accountant', 'staff') THEN
    RAISE EXCEPTION 'Invalid supplier role: %', p_role USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_company FROM public.supplier_companies WHERE id = p_company_id;
  v_ent := public.fn_assert_entitlement(v_company.tenant_id, NULL);
  v_max_users := COALESCE((v_ent ->> 'max_users')::integer, 5);

  SELECT COUNT(*) INTO v_cur_count
  FROM public.supplier_users
  WHERE company_id = p_company_id AND is_active IS TRUE;

  IF v_cur_count >= v_max_users THEN
    RAISE EXCEPTION 'User quota reached (% / % allowed by plan). Upgrade subscription to add more staff.',
      v_cur_count, v_max_users
      USING ERRCODE = '42501';
  END IF;

  v_user_id := 'SU-' || to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS') || '-' || substr(md5(random()::text), 1, 4);

  INSERT INTO public.supplier_users (
    id, company_id, branch_id, full_name, phone, email, role, permissions, is_active
  ) VALUES (
    v_user_id, p_company_id, p_branch_id, TRIM(p_full_name), TRIM(p_phone),
    NULLIF(TRIM(COALESCE(p_email, '')), ''), p_role, COALESCE(p_permissions, '{}'::jsonb), true
  );

  RETURN jsonb_build_object('success', true, 'user_id', v_user_id);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_supplier_register_staff(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_supplier_register_staff(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) TO authenticated, service_role;

-- ==============================================================================
-- 3. ATOMIC SUPPLIER PURCHASE RECORDING (Updates Branch Batch Inventory)
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.fn_supplier_record_purchase(
  p_company_id    TEXT,
  p_branch_id     TEXT,
  p_vendor_name   TEXT,
  p_vendor_gstin  TEXT,
  p_vendor_phone  TEXT,
  p_bill_number   TEXT,
  p_purchase_date DATE,
  p_payment_mode  TEXT,
  p_amount_paid   NUMERIC,
  p_notes         TEXT,
  p_items         JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company     RECORD;
  v_purchase_id TEXT;
  v_item        JSONB;
  v_batch_id    TEXT;
  v_qty         INTEGER;
  v_free_qty    INTEGER;
  v_total_units INTEGER;
  v_rate        NUMERIC(12,2);
  v_mrp         NUMERIC(12,2);
  v_sell_rate   NUMERIC(12,2);
  v_gst         NUMERIC(5,2);
  v_line_sub    NUMERIC(14,2);
  v_line_tax    NUMERIC(14,2);
  v_subtotal    NUMERIC(14,2) := 0;
  v_tax_total   NUMERIC(14,2) := 0;
  v_grand_total NUMERIC(14,2) := 0;
  v_paid        NUMERIC(14,2) := GREATEST(COALESCE(p_amount_paid, 0), 0);
  v_new_qty     INTEGER;
BEGIN
  IF NOT public.fn_can_access_supplier_branch(p_company_id, p_branch_id, ARRAY['supplier_owner', 'branch_manager', 'staff']) THEN
    RAISE EXCEPTION 'Unauthorized branch access' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_company FROM public.supplier_companies WHERE id = p_company_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Supplier company % not found', p_company_id;
  END IF;

  PERFORM public.fn_assert_entitlement(v_company.tenant_id, NULL);

  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'At least one medicine item is required' USING ERRCODE = '22023';
  END IF;

  v_purchase_id := 'SPUR-' || to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSMS') || '-' || substr(md5(random()::text), 1, 4);

  INSERT INTO public.supplier_purchases (
    id, company_id, branch_id, vendor_name, vendor_gstin, vendor_phone,
    bill_number, purchase_date, payment_mode, amount_paid, notes, created_by
  ) VALUES (
    v_purchase_id, p_company_id, p_branch_id, TRIM(p_vendor_name),
    NULLIF(UPPER(TRIM(COALESCE(p_vendor_gstin, ''))), ''),
    NULLIF(TRIM(COALESCE(p_vendor_phone, '')), ''),
    TRIM(p_bill_number), COALESCE(p_purchase_date, CURRENT_DATE),
    COALESCE(NULLIF(TRIM(p_payment_mode), ''), 'Credit'), v_paid, p_notes, auth.uid()
  );

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := COALESCE((v_item ->> 'qty')::integer, 0);
    v_free_qty := COALESCE((v_item ->> 'free_qty')::integer, 0);
    v_total_units := v_qty + v_free_qty;
    v_rate := COALESCE((v_item ->> 'purchase_rate')::numeric, 0);
    v_sell_rate := COALESCE((v_item ->> 'selling_rate')::numeric, v_rate);
    v_mrp := COALESCE((v_item ->> 'mrp')::numeric, v_sell_rate);
    v_gst := COALESCE((v_item ->> 'gst_percent')::numeric, 12);

    IF v_qty < 0 OR v_free_qty < 0 OR v_total_units <= 0 THEN
      RAISE EXCEPTION 'Invalid quantity for product %', v_item ->> 'medicine_name' USING ERRCODE = '22023';
    END IF;

    v_line_sub := round(v_qty * v_rate, 2);
    v_line_tax := round(v_line_sub * (v_gst / 100.0), 2);
    v_subtotal := v_subtotal + v_line_sub;
    v_tax_total := v_tax_total + v_line_tax;

    -- Upsert branch batch cleanly
    INSERT INTO public.supplier_batches (
      id, company_id, branch_id, product_id, batch_number, expiry_date,
      qty_available, free_qty_available, purchase_rate, selling_rate, mrp, gst_percent, status
    ) VALUES (
      'SB-' || substr(md5(p_company_id || p_branch_id || (v_item ->> 'product_id') || UPPER(TRIM(v_item ->> 'batch_number'))), 1, 14),
      p_company_id, p_branch_id, v_item ->> 'product_id',
      UPPER(TRIM(v_item ->> 'batch_number')),
      (v_item ->> 'expiry_date')::date,
      v_total_units, v_free_qty, v_rate, v_sell_rate, v_mrp, v_gst, 'active'
    )
    ON CONFLICT (company_id, branch_id, product_id, batch_number) DO UPDATE SET
      qty_available = public.supplier_batches.qty_available + v_total_units,
      free_qty_available = public.supplier_batches.free_qty_available + v_free_qty,
      purchase_rate = EXCLUDED.purchase_rate,
      selling_rate = EXCLUDED.selling_rate,
      mrp = EXCLUDED.mrp,
      expiry_date = EXCLUDED.expiry_date,
      status = 'active',
      updated_at = NOW()
    RETURNING id, qty_available INTO v_batch_id, v_new_qty;

    INSERT INTO public.supplier_purchase_items (
      id, purchase_id, company_id, branch_id, product_id, batch_id,
      medicine_name, batch_number, expiry_date, qty, free_qty,
      purchase_rate, selling_rate, mrp, gst_percent, line_total
    ) VALUES (
      'SPI-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14),
      v_purchase_id, p_company_id, p_branch_id, v_item ->> 'product_id', v_batch_id,
      v_item ->> 'medicine_name', UPPER(TRIM(v_item ->> 'batch_number')), (v_item ->> 'expiry_date')::date,
      v_qty, v_free_qty, v_rate, v_sell_rate, v_mrp, v_gst, v_line_sub + v_line_tax
    );

    INSERT INTO public.supplier_stock_movements (
      id, company_id, branch_id, product_id, batch_id, batch_number,
      movement_type, qty_change, balance_after, reference_id, reference_no, notes, created_by
    ) VALUES (
      'SSM-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14),
      p_company_id, p_branch_id, v_item ->> 'product_id', v_batch_id, UPPER(TRIM(v_item ->> 'batch_number')),
      'purchase', v_total_units, v_new_qty, v_purchase_id, p_bill_number, 'Supplier inward purchase', auth.uid()
    );
  END LOOP;

  v_grand_total := round(v_subtotal + v_tax_total, 2);

  UPDATE public.supplier_purchases
  SET subtotal = v_subtotal,
      tax_amount = v_tax_total,
      grand_total = v_grand_total,
      balance_due = GREATEST(v_grand_total - v_paid, 0)
  WHERE id = v_purchase_id;

  INSERT INTO public.supplier_ledger_entries (
    id, company_id, branch_id, ledger_type, party_id, party_name,
    entry_date, reference_type, reference_id, reference_no,
    debit_amount, credit_amount, balance_after, narration
  ) VALUES (
    'SLE-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14),
    p_company_id, p_branch_id, 'vendor', TRIM(p_vendor_name), TRIM(p_vendor_name),
    COALESCE(p_purchase_date, CURRENT_DATE), 'purchase', v_purchase_id, p_bill_number,
    v_paid, v_grand_total, GREATEST(v_grand_total - v_paid, 0),
    'Purchase Bill ' || p_bill_number
  );

  INSERT INTO public.supplier_audit_logs (
    id, company_id, branch_id, actor_id, actor_name, actor_role, action, entity_type, entity_id, new_data
  ) VALUES (
    'SAL-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14),
    p_company_id, p_branch_id, auth.uid(), 'Staff', 'branch_user',
    'RECORD_PURCHASE', 'supplier_purchase', v_purchase_id,
    jsonb_build_object('bill_number', p_bill_number, 'grand_total', v_grand_total)
  );

  RETURN jsonb_build_object('success', true, 'purchase_id', v_purchase_id, 'grand_total', v_grand_total);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_supplier_record_purchase(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, NUMERIC, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_supplier_record_purchase(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, NUMERIC, TEXT, JSONB) TO authenticated, service_role;

-- ==============================================================================
-- 4. ATOMIC TRANSACTION-SAFE INVOICE FINALIZATION (With Idempotency & Stock Lock)
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.fn_supplier_finalize_invoice(
  p_company_id         TEXT,
  p_branch_id          TEXT,
  p_customer_id        TEXT,
  p_invoice_date       DATE DEFAULT CURRENT_DATE,
  p_due_date           DATE DEFAULT NULL,
  p_additional_charges NUMERIC DEFAULT 0,
  p_amount_received    NUMERIC DEFAULT 0,
  p_payment_method     TEXT DEFAULT 'upi',
  p_payment_ref        TEXT DEFAULT NULL,
  p_notes              TEXT DEFAULT NULL,
  p_idempotency_key    TEXT DEFAULT NULL,
  p_items              JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company        RECORD;
  v_branch         RECORD;
  v_customer       RECORD;
  v_existing_inv   RECORD;
  v_item           JSONB;
  v_batch          RECORD;
  v_product        RECORD;
  v_qty            INTEGER;
  v_free_qty       INTEGER;
  v_total_deduct   INTEGER;
  v_rate           NUMERIC(12,2);
  v_disc_pct       NUMERIC(5,2);
  v_gross          NUMERIC(14,2);
  v_disc_amt       NUMERIC(14,2);
  v_taxable        NUMERIC(14,2);
  v_gst_pct        NUMERIC(5,2);
  v_gst_amt        NUMERIC(14,2);
  v_cgst           NUMERIC(12,2);
  v_sgst           NUMERIC(12,2);
  v_igst           NUMERIC(12,2);
  v_line_total     NUMERIC(14,2);
  v_tax_mode       TEXT;
  v_subtotal       NUMERIC(14,2) := 0;
  v_disc_total     NUMERIC(14,2) := 0;
  v_taxable_total  NUMERIC(14,2) := 0;
  v_cgst_total     NUMERIC(14,2) := 0;
  v_sgst_total     NUMERIC(14,2) := 0;
  v_igst_total     NUMERIC(14,2) := 0;
  v_exact_total    NUMERIC(14,2) := 0;
  v_grand_total    NUMERIC(14,2) := 0;
  v_round_off      NUMERIC(8,2) := 0;
  v_received       NUMERIC(14,2);
  v_balance_due    NUMERIC(14,2);
  v_pay_status     TEXT;
  v_fy             TEXT;
  v_seq_no         INTEGER;
  v_invoice_no     TEXT;
  v_invoice_id     TEXT;
  v_payment_id     TEXT := NULL;
  v_new_cust_bal   NUMERIC(14,2);
  v_new_batch_qty  INTEGER;
BEGIN
  -- 1. Branch & Company Authorization
  IF NOT public.fn_can_access_supplier_branch(p_company_id, p_branch_id, ARRAY['supplier_owner', 'branch_manager', 'accountant', 'staff']) THEN
    RAISE EXCEPTION 'Unauthorized to finalize invoices in this branch' USING ERRCODE = '42501';
  END IF;

  -- 2. Lock per company + idempotency check BEFORE any mutations
  PERFORM pg_advisory_xact_lock(hashtext('supplier_invoice:' || p_company_id || ':' || p_branch_id));

  IF NULLIF(TRIM(COALESCE(p_idempotency_key, '')), '') IS NOT NULL THEN
    SELECT id, invoice_number, grand_total
    INTO v_existing_inv
    FROM public.supplier_sales_invoices
    WHERE company_id = p_company_id AND idempotency_key = TRIM(p_idempotency_key)
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'success', true,
        'idempotent_replay', true,
        'invoice_id', v_existing_inv.id,
        'invoice_number', v_existing_inv.invoice_number,
        'grand_total', v_existing_inv.grand_total
      );
    END IF;
  END IF;

  -- 3. Validate Company, Branch, Subscription & Customer
  SELECT * INTO v_company FROM public.supplier_companies WHERE id = p_company_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Company % not found', p_company_id;
  END IF;

  PERFORM public.fn_assert_entitlement(v_company.tenant_id, NULL);

  SELECT * INTO v_branch FROM public.supplier_branches
  WHERE id = p_branch_id AND company_id = p_company_id AND status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active branch % not found for company %', p_branch_id, p_company_id;
  END IF;

  SELECT * INTO v_customer FROM public.supplier_retailer_customers
  WHERE id = p_customer_id AND company_id = p_company_id AND status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active retailer customer % not found for company %', p_customer_id, p_company_id;
  END IF;

  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Invoice must include at least one medicine line' USING ERRCODE = '22023';
  END IF;

  -- Intra-state (CGST+SGST) vs Inter-state (IGST) determination
  v_tax_mode := CASE
    WHEN LOWER(TRIM(COALESCE(v_branch.state, v_company.state))) = LOWER(TRIM(COALESCE(v_customer.state, v_company.state)))
    THEN 'intra_state'
    ELSE 'inter_state'
  END;

  -- 4. Allocate monotonic gap-free invoice number per branch & fiscal year
  v_fy := CASE
    WHEN EXTRACT(MONTH FROM COALESCE(p_invoice_date, CURRENT_DATE)) >= 4
    THEN to_char(COALESCE(p_invoice_date, CURRENT_DATE), 'YY') || '-' || to_char(COALESCE(p_invoice_date, CURRENT_DATE) + INTERVAL '1 year', 'YY')
    ELSE to_char(COALESCE(p_invoice_date, CURRENT_DATE) - INTERVAL '1 year', 'YY') || '-' || to_char(COALESCE(p_invoice_date, CURRENT_DATE), 'YY')
  END;

  INSERT INTO public.supplier_invoice_counters (company_id, branch_id, fiscal_year, last_number)
  VALUES (p_company_id, p_branch_id, v_fy, 1)
  ON CONFLICT (company_id, branch_id, fiscal_year) DO UPDATE SET
    last_number = public.supplier_invoice_counters.last_number + 1,
    updated_at = NOW()
  RETURNING last_number INTO v_seq_no;

  v_invoice_no := COALESCE(NULLIF(TRIM(v_company.invoice_prefix), ''), 'INV')
    || '-' || UPPER(v_branch.branch_code)
    || '-' || lpad(v_seq_no::text, 5, '0');
  v_invoice_id := 'SINV-' || substr(md5(p_company_id || v_invoice_no || clock_timestamp()::text), 1, 16);

  INSERT INTO public.supplier_sales_invoices (
    id, company_id, branch_id, customer_id, invoice_number, invoice_date, due_date,
    status, tax_mode, place_of_supply, customer_name, customer_gstin, customer_phone,
    billing_address, shipping_address, payment_terms, additional_charges,
    notes, idempotency_key, created_by, finalized_at
  ) VALUES (
    v_invoice_id, p_company_id, p_branch_id, v_customer.id, v_invoice_no,
    COALESCE(p_invoice_date, CURRENT_DATE),
    COALESCE(p_due_date, COALESCE(p_invoice_date, CURRENT_DATE) + 30),
    'finalized', v_tax_mode, v_customer.state, v_customer.shop_name, v_customer.gstin, v_customer.mobile,
    v_customer.address, v_customer.address, v_customer.payment_terms,
    COALESCE(p_additional_charges, 0), p_notes, NULLIF(TRIM(COALESCE(p_idempotency_key, '')), ''),
    auth.uid(), NOW()
  );

  -- 5. Lock batches FOR UPDATE, validate stock, compute GST totals, deduct & log movements
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_batch
    FROM public.supplier_batches
    WHERE id = (v_item ->> 'batch_id')
      AND company_id = p_company_id
      AND branch_id = p_branch_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Batch % not found in branch %', v_item ->> 'batch_id', v_branch.branch_name;
    END IF;

    SELECT * INTO v_product
    FROM public.supplier_products
    WHERE id = v_batch.product_id AND company_id = p_company_id;

    v_qty := COALESCE((v_item ->> 'qty')::integer, 0);
    v_free_qty := COALESCE((v_item ->> 'free_qty')::integer, 0);
    v_total_deduct := v_qty + v_free_qty;

    IF v_qty <= 0 OR v_free_qty < 0 THEN
      RAISE EXCEPTION 'Invalid quantity for %', COALESCE(v_product.medicine_name, 'item') USING ERRCODE = '22023';
    END IF;

    IF NOT v_company.allow_negative_stock AND v_batch.qty_available < v_total_deduct THEN
      RAISE EXCEPTION 'Insufficient batch stock for % (Batch %): available %, requested %',
        v_product.medicine_name, v_batch.batch_number, v_batch.qty_available, v_total_deduct
        USING ERRCODE = 'P0001';
    END IF;

    v_rate := COALESCE((v_item ->> 'selling_rate')::numeric, v_batch.selling_rate);
    v_disc_pct := LEAST(GREATEST(COALESCE((v_item ->> 'discount_percent')::numeric, 0), 0), 100);
    v_gross := round(v_qty * v_rate, 2);
    v_disc_amt := round(v_gross * (v_disc_pct / 100.0), 2);
    v_taxable := v_gross - v_disc_amt;
    v_gst_pct := COALESCE((v_item ->> 'gst_percent')::numeric, v_batch.gst_percent, v_product.gst_percent, 12);
    v_gst_amt := round(v_taxable * (v_gst_pct / 100.0), 2);

    IF v_tax_mode = 'intra_state' THEN
      v_cgst := round(v_gst_amt / 2.0, 2);
      v_sgst := v_gst_amt - v_cgst;
      v_igst := 0;
    ELSE
      v_cgst := 0;
      v_sgst := 0;
      v_igst := v_gst_amt;
    END IF;

    v_line_total := v_taxable + v_cgst + v_sgst + v_igst;

    v_subtotal := v_subtotal + v_gross;
    v_disc_total := v_disc_total + v_disc_amt;
    v_taxable_total := v_taxable_total + v_taxable;
    v_cgst_total := v_cgst_total + v_cgst;
    v_sgst_total := v_sgst_total + v_sgst;
    v_igst_total := v_igst_total + v_igst;

    v_new_batch_qty := v_batch.qty_available - v_total_deduct;

    UPDATE public.supplier_batches
    SET qty_available = v_new_batch_qty,
        status = CASE WHEN v_new_batch_qty <= 0 THEN 'depleted' ELSE status END,
        updated_at = NOW()
    WHERE id = v_batch.id;

    INSERT INTO public.supplier_sales_invoice_items (
      id, invoice_id, company_id, branch_id, product_id, batch_id,
      medicine_name, hsn_code, pack_size, batch_number, expiry_date,
      qty, free_qty, mrp, selling_rate, discount_percent, discount_amount,
      gst_percent, taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total
    ) VALUES (
      'SII-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14),
      v_invoice_id, p_company_id, p_branch_id, v_product.id, v_batch.id,
      v_product.medicine_name, COALESCE(v_product.hsn_code, '3004'), v_product.pack_size,
      v_batch.batch_number, v_batch.expiry_date,
      v_qty, v_free_qty, v_batch.mrp, v_rate, v_disc_pct, v_disc_amt,
      v_gst_pct, v_taxable, v_cgst, v_sgst, v_igst, v_line_total
    );

    INSERT INTO public.supplier_stock_movements (
      id, company_id, branch_id, product_id, batch_id, batch_number,
      movement_type, qty_change, balance_after, reference_id, reference_no, notes, created_by
    ) VALUES (
      'SSM-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14),
      p_company_id, p_branch_id, v_product.id, v_batch.id, v_batch.batch_number,
      'sale', -v_total_deduct, v_new_batch_qty, v_invoice_id, v_invoice_no,
      'Sales Invoice ' || v_invoice_no, auth.uid()
    );
  END LOOP;

  -- 6. Totals, Rounding & Balance Update
  v_exact_total := v_taxable_total + v_cgst_total + v_sgst_total + v_igst_total + COALESCE(p_additional_charges, 0);
  v_grand_total := round(v_exact_total, 0);
  v_round_off := round(v_grand_total - v_exact_total, 2);
  v_received := LEAST(GREATEST(COALESCE(p_amount_received, 0), 0), v_grand_total);
  v_balance_due := GREATEST(v_grand_total - v_received, 0);
  v_pay_status := CASE
    WHEN v_balance_due <= 0 THEN 'paid'
    WHEN v_received > 0 THEN 'partial'
    ELSE 'unpaid'
  END;

  UPDATE public.supplier_sales_invoices
  SET subtotal = v_subtotal,
      discount_total = v_disc_total,
      taxable_value = v_taxable_total,
      cgst_total = v_cgst_total,
      sgst_total = v_sgst_total,
      igst_total = v_igst_total,
      round_off = v_round_off,
      grand_total = v_grand_total,
      amount_received = v_received,
      balance_due = v_balance_due,
      payment_status = v_pay_status,
      updated_at = NOW()
  WHERE id = v_invoice_id;

  -- 7. Update Customer Balance & Customer Ledger (Debit for Invoice)
  v_new_cust_bal := COALESCE(v_customer.current_balance, 0) + v_grand_total;
  INSERT INTO public.supplier_ledger_entries (
    id, company_id, branch_id, ledger_type, party_id, party_name,
    entry_date, reference_type, reference_id, reference_no,
    debit_amount, credit_amount, balance_after, narration
  ) VALUES (
    'SLE-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14),
    p_company_id, p_branch_id, 'customer', v_customer.id, v_customer.shop_name,
    COALESCE(p_invoice_date, CURRENT_DATE), 'sales_invoice', v_invoice_id, v_invoice_no,
    v_grand_total, 0, v_new_cust_bal, 'Tax Invoice ' || v_invoice_no
  );

  -- 8. Record Immediate Payment & Allocation if Received > 0
  IF v_received > 0 THEN
    v_payment_id := 'SPAY-' || substr(md5(v_invoice_id || clock_timestamp()::text), 1, 14);
    INSERT INTO public.supplier_payments (
      id, company_id, branch_id, customer_id, receipt_number, payment_date,
      payment_method, reference_number, amount, unallocated_amount, notes, created_by
    ) VALUES (
      v_payment_id, p_company_id, p_branch_id, v_customer.id,
      'RCPT-' || v_invoice_no, COALESCE(p_invoice_date, CURRENT_DATE),
      COALESCE(NULLIF(LOWER(TRIM(p_payment_method)), ''), 'upi'),
      p_payment_ref, v_received, 0, 'Against Invoice ' || v_invoice_no, auth.uid()
    );

    INSERT INTO public.supplier_payment_allocations (
      id, payment_id, invoice_id, company_id, amount
    ) VALUES (
      'SPA-' || substr(md5(v_payment_id || v_invoice_id), 1, 14),
      v_payment_id, v_invoice_id, p_company_id, v_received
    );

    v_new_cust_bal := v_new_cust_bal - v_received;

    INSERT INTO public.supplier_ledger_entries (
      id, company_id, branch_id, ledger_type, party_id, party_name,
      entry_date, reference_type, reference_id, reference_no,
      debit_amount, credit_amount, balance_after, narration
    ) VALUES (
      'SLE-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14),
      p_company_id, p_branch_id, 'customer', v_customer.id, v_customer.shop_name,
      COALESCE(p_invoice_date, CURRENT_DATE), 'payment', v_payment_id, 'RCPT-' || v_invoice_no,
      0, v_received, v_new_cust_bal, 'Payment against ' || v_invoice_no
    );
  END IF;

  UPDATE public.supplier_retailer_customers
  SET current_balance = v_new_cust_bal, updated_at = NOW()
  WHERE id = v_customer.id;

  -- 9. Audit Log
  INSERT INTO public.supplier_audit_logs (
    id, company_id, branch_id, actor_id, actor_name, actor_role, action, entity_type, entity_id, new_data
  ) VALUES (
    'SAL-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14),
    p_company_id, p_branch_id, auth.uid(), 'Staff', 'branch_user',
    'FINALIZE_INVOICE', 'supplier_sales_invoice', v_invoice_id,
    jsonb_build_object('invoice_number', v_invoice_no, 'grand_total', v_grand_total, 'amount_received', v_received)
  );

  RETURN jsonb_build_object(
    'success', true,
    'invoice_id', v_invoice_id,
    'invoice_number', v_invoice_no,
    'grand_total', v_grand_total,
    'balance_due', v_balance_due,
    'payment_id', v_payment_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_supplier_finalize_invoice(
  TEXT, TEXT, TEXT, DATE, DATE, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT, JSONB
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_supplier_finalize_invoice(
  TEXT, TEXT, TEXT, DATE, DATE, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT, JSONB
) TO authenticated, service_role;

-- ==============================================================================
-- 5. ATOMIC INVOICE CANCELLATION (Restores Stock + Reverses Customer Ledger)
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.fn_supplier_cancel_invoice(
  p_company_id  TEXT,
  p_invoice_id  TEXT,
  p_reason      TEXT DEFAULT 'Cancelled by authorized user'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_inv        RECORD;
  v_cust       RECORD;
  v_item       RECORD;
  v_new_qty    INTEGER;
  v_new_bal    NUMERIC(14,2);
BEGIN
  SELECT * INTO v_inv
  FROM public.supplier_sales_invoices
  WHERE id = p_invoice_id AND company_id = p_company_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice % not found', p_invoice_id;
  END IF;

  IF NOT public.fn_can_access_supplier_branch(p_company_id, v_inv.branch_id, ARRAY['supplier_owner', 'branch_manager', 'accountant']) THEN
    RAISE EXCEPTION 'Only Owner, Branch Manager, or Accountant may cancel finalized invoices' USING ERRCODE = '42501';
  END IF;

  IF v_inv.status = 'cancelled' THEN
    RETURN jsonb_build_object('success', true, 'already_cancelled', true, 'invoice_number', v_inv.invoice_number);
  END IF;

  -- Restore batch quantities
  FOR v_item IN SELECT * FROM public.supplier_sales_invoice_items WHERE invoice_id = v_inv.id LOOP
    IF v_item.batch_id IS NOT NULL THEN
      UPDATE public.supplier_batches
      SET qty_available = qty_available + v_item.qty + v_item.free_qty,
          status = 'active',
          updated_at = NOW()
      WHERE id = v_item.batch_id
      RETURNING qty_available INTO v_new_qty;

      INSERT INTO public.supplier_stock_movements (
        id, company_id, branch_id, product_id, batch_id, batch_number,
        movement_type, qty_change, balance_after, reference_id, reference_no, notes, created_by
      ) VALUES (
        'SSM-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14),
        p_company_id, v_inv.branch_id, v_item.product_id, v_item.batch_id, v_item.batch_number,
        'sale_cancel', (v_item.qty + v_item.free_qty), COALESCE(v_new_qty, 0), v_inv.id, v_inv.invoice_number,
        'Cancelled: ' || COALESCE(p_reason, ''), auth.uid()
      );
    END IF;
  END LOOP;

  UPDATE public.supplier_sales_invoices
  SET status = 'cancelled',
      cancelled_at = NOW(),
      cancel_reason = p_reason,
      balance_due = 0,
      updated_at = NOW()
  WHERE id = v_inv.id;

  SELECT * INTO v_cust FROM public.supplier_retailer_customers WHERE id = v_inv.customer_id FOR UPDATE;
  v_new_bal := COALESCE(v_cust.current_balance, 0) - v_inv.grand_total;

  UPDATE public.supplier_retailer_customers SET current_balance = v_new_bal, updated_at = NOW() WHERE id = v_cust.id;

  INSERT INTO public.supplier_ledger_entries (
    id, company_id, branch_id, ledger_type, party_id, party_name,
    entry_date, reference_type, reference_id, reference_no,
    debit_amount, credit_amount, balance_after, narration
  ) VALUES (
    'SLE-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14),
    p_company_id, v_inv.branch_id, 'customer', v_cust.id, v_cust.shop_name,
    CURRENT_DATE, 'invoice_cancel', v_inv.id, v_inv.invoice_number,
    0, v_inv.grand_total, v_new_bal, 'Invoice Cancelled: ' || COALESCE(p_reason, '')
  );

  INSERT INTO public.supplier_audit_logs (
    id, company_id, branch_id, actor_id, actor_name, actor_role, action, entity_type, entity_id, new_data
  ) VALUES (
    'SAL-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14),
    p_company_id, v_inv.branch_id, auth.uid(), 'Manager/Accountant', 'supplier_admin',
    'CANCEL_INVOICE', 'supplier_sales_invoice', v_inv.id,
    jsonb_build_object('invoice_number', v_inv.invoice_number, 'reason', p_reason)
  );

  RETURN jsonb_build_object('success', true, 'invoice_id', v_inv.id, 'invoice_number', v_inv.invoice_number);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_supplier_cancel_invoice(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_supplier_cancel_invoice(TEXT, TEXT, TEXT) TO authenticated, service_role;

-- ==============================================================================
-- 6. ATOMIC CUSTOMER PAYMENT COLLECTION & INVOICE ALLOCATION
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.fn_supplier_record_payment(
  p_company_id      TEXT,
  p_branch_id       TEXT,
  p_customer_id     TEXT,
  p_amount          NUMERIC,
  p_payment_method  TEXT DEFAULT 'upi',
  p_payment_date    DATE DEFAULT CURRENT_DATE,
  p_reference_no    TEXT DEFAULT NULL,
  p_notes           TEXT DEFAULT NULL,
  p_allocations     JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company      RECORD;
  v_cust         RECORD;
  v_payment_id   TEXT;
  v_receipt_no   TEXT;
  v_remaining    NUMERIC(14,2) := COALESCE(p_amount, 0);
  v_alloc        JSONB;
  v_inv          RECORD;
  v_alloc_amt    NUMERIC(14,2);
  v_new_inv_rec  NUMERIC(14,2);
  v_new_inv_due  NUMERIC(14,2);
  v_new_cust_bal NUMERIC(14,2);
BEGIN
  IF NOT public.fn_can_access_supplier_branch(p_company_id, p_branch_id, ARRAY['supplier_owner', 'branch_manager', 'accountant', 'staff']) THEN
    RAISE EXCEPTION 'Unauthorized to record payment' USING ERRCODE = '42501';
  END IF;

  IF v_remaining <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_company FROM public.supplier_companies WHERE id = p_company_id;
  PERFORM public.fn_assert_entitlement(v_company.tenant_id, NULL);

  SELECT * INTO v_cust FROM public.supplier_retailer_customers
  WHERE id = p_customer_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer % not found', p_customer_id;
  END IF;

  v_receipt_no := 'RCPT-' || to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS');
  v_payment_id := 'SPAY-' || substr(md5(p_company_id || v_receipt_no || random()::text), 1, 14);

  INSERT INTO public.supplier_payments (
    id, company_id, branch_id, customer_id, receipt_number, payment_date,
    payment_method, reference_number, amount, unallocated_amount, notes, created_by
  ) VALUES (
    v_payment_id, p_company_id, p_branch_id, v_cust.id, v_receipt_no,
    COALESCE(p_payment_date, CURRENT_DATE),
    COALESCE(NULLIF(LOWER(TRIM(p_payment_method)), ''), 'upi'),
    p_reference_no, p_amount, p_amount, p_notes, auth.uid()
  );

  -- Apply explicit allocations or auto-FIFO open invoices when allocations omitted
  IF jsonb_typeof(p_allocations) = 'array' AND jsonb_array_length(p_allocations) > 0 THEN
    FOR v_alloc IN SELECT * FROM jsonb_array_elements(p_allocations) LOOP
      EXIT WHEN v_remaining <= 0;
      SELECT * INTO v_inv FROM public.supplier_sales_invoices
      WHERE id = (v_alloc ->> 'invoice_id') AND company_id = p_company_id AND customer_id = v_cust.id AND status = 'finalized'
      FOR UPDATE;
      IF FOUND AND v_inv.balance_due > 0 THEN
        v_alloc_amt := LEAST(v_remaining, v_inv.balance_due, COALESCE((v_alloc ->> 'amount')::numeric, v_inv.balance_due));
        IF v_alloc_amt > 0 THEN
          INSERT INTO public.supplier_payment_allocations (id, payment_id, invoice_id, company_id, amount)
          VALUES ('SPA-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14), v_payment_id, v_inv.id, p_company_id, v_alloc_amt);

          v_new_inv_rec := v_inv.amount_received + v_alloc_amt;
          v_new_inv_due := GREATEST(v_inv.grand_total - v_new_inv_rec, 0);
          UPDATE public.supplier_sales_invoices
          SET amount_received = v_new_inv_rec,
              balance_due = v_new_inv_due,
              payment_status = CASE WHEN v_new_inv_due <= 0 THEN 'paid' ELSE 'partial' END,
              updated_at = NOW()
          WHERE id = v_inv.id;

          v_remaining := v_remaining - v_alloc_amt;
        END IF;
      END IF;
    END LOOP;
  ELSE
    FOR v_inv IN
      SELECT * FROM public.supplier_sales_invoices
      WHERE company_id = p_company_id AND customer_id = v_cust.id AND status = 'finalized' AND balance_due > 0
      ORDER BY invoice_date ASC, created_at ASC
      FOR UPDATE
    LOOP
      EXIT WHEN v_remaining <= 0;
      v_alloc_amt := LEAST(v_remaining, v_inv.balance_due);
      IF v_alloc_amt > 0 THEN
        INSERT INTO public.supplier_payment_allocations (id, payment_id, invoice_id, company_id, amount)
        VALUES ('SPA-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14), v_payment_id, v_inv.id, p_company_id, v_alloc_amt);

        v_new_inv_rec := v_inv.amount_received + v_alloc_amt;
        v_new_inv_due := GREATEST(v_inv.grand_total - v_new_inv_rec, 0);
        UPDATE public.supplier_sales_invoices
        SET amount_received = v_new_inv_rec,
            balance_due = v_new_inv_due,
            payment_status = CASE WHEN v_new_inv_due <= 0 THEN 'paid' ELSE 'partial' END,
            updated_at = NOW()
        WHERE id = v_inv.id;

        v_remaining := v_remaining - v_alloc_amt;
      END IF;
    END LOOP;
  END IF;

  UPDATE public.supplier_payments SET unallocated_amount = GREATEST(v_remaining, 0) WHERE id = v_payment_id;

  v_new_cust_bal := COALESCE(v_cust.current_balance, 0) - p_amount;
  UPDATE public.supplier_retailer_customers SET current_balance = v_new_cust_bal, updated_at = NOW() WHERE id = v_cust.id;

  INSERT INTO public.supplier_ledger_entries (
    id, company_id, branch_id, ledger_type, party_id, party_name,
    entry_date, reference_type, reference_id, reference_no,
    debit_amount, credit_amount, balance_after, narration
  ) VALUES (
    'SLE-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14),
    p_company_id, p_branch_id, 'customer', v_cust.id, v_cust.shop_name,
    COALESCE(p_payment_date, CURRENT_DATE), 'payment', v_payment_id, v_receipt_no,
    0, p_amount, v_new_cust_bal, 'Collection via ' || UPPER(COALESCE(p_payment_method, 'UPI'))
  );

  INSERT INTO public.supplier_audit_logs (
    id, company_id, branch_id, actor_id, actor_name, actor_role, action, entity_type, entity_id, new_data
  ) VALUES (
    'SAL-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14),
    p_company_id, p_branch_id, auth.uid(), 'Accounts', 'accountant',
    'RECORD_PAYMENT', 'supplier_payment', v_payment_id,
    jsonb_build_object('receipt_number', v_receipt_no, 'amount', p_amount, 'customer_id', v_cust.id)
  );

  RETURN jsonb_build_object('success', true, 'payment_id', v_payment_id, 'receipt_number', v_receipt_no, 'balance_after', v_new_cust_bal);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_supplier_record_payment(TEXT, TEXT, TEXT, NUMERIC, TEXT, DATE, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_supplier_record_payment(TEXT, TEXT, TEXT, NUMERIC, TEXT, DATE, TEXT, TEXT, JSONB) TO authenticated, service_role;

-- ==============================================================================
-- 7. ATOMIC SALES RETURN (Credit Note & Restock) & INTER-BRANCH STOCK TRANSFER
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.fn_supplier_record_sales_return(
  p_company_id  TEXT,
  p_branch_id   TEXT,
  p_customer_id TEXT,
  p_invoice_id  TEXT,
  p_return_date DATE,
  p_reason      TEXT,
  p_items       JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company   RECORD;
  v_cust      RECORD;
  v_return_id TEXT;
  v_ret_no    TEXT;
  v_item      JSONB;
  v_batch     RECORD;
  v_qty       INTEGER;
  v_rate      NUMERIC(12,2);
  v_gst       NUMERIC(5,2);
  v_line_sub  NUMERIC(14,2);
  v_line_tax  NUMERIC(14,2);
  v_subtotal  NUMERIC(14,2) := 0;
  v_tax_tot   NUMERIC(14,2) := 0;
  v_grand_tot NUMERIC(14,2) := 0;
  v_new_qty   INTEGER;
  v_new_bal   NUMERIC(14,2);
BEGIN
  IF NOT public.fn_can_access_supplier_branch(p_company_id, p_branch_id, ARRAY['supplier_owner', 'branch_manager', 'accountant', 'staff']) THEN
    RAISE EXCEPTION 'Unauthorized branch access' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_company FROM public.supplier_companies WHERE id = p_company_id;
  PERFORM public.fn_assert_entitlement(v_company.tenant_id, NULL);

  SELECT * INTO v_cust FROM public.supplier_retailer_customers WHERE id = p_customer_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer not found';
  END IF;

  v_ret_no := 'SR-' || to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS');
  v_return_id := 'SRET-' || substr(md5(p_company_id || v_ret_no || random()::text), 1, 14);

  INSERT INTO public.supplier_sales_returns (
    id, company_id, branch_id, customer_id, invoice_id, return_number, return_date, reason, created_by
  ) VALUES (
    v_return_id, p_company_id, p_branch_id, v_cust.id, NULLIF(TRIM(COALESCE(p_invoice_id, '')), ''),
    v_ret_no, COALESCE(p_return_date, CURRENT_DATE), p_reason, auth.uid()
  );

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_batch FROM public.supplier_batches
    WHERE id = (v_item ->> 'batch_id') AND company_id = p_company_id AND branch_id = p_branch_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Batch % not found in branch', v_item ->> 'batch_id';
    END IF;

    v_qty := COALESCE((v_item ->> 'qty')::integer, 0);
    IF v_qty <= 0 THEN RAISE EXCEPTION 'Return qty must be > 0'; END IF;
    v_rate := COALESCE((v_item ->> 'rate')::numeric, v_batch.selling_rate);
    v_gst := COALESCE((v_item ->> 'gst_percent')::numeric, v_batch.gst_percent, 12);
    v_line_sub := round(v_qty * v_rate, 2);
    v_line_tax := round(v_line_sub * (v_gst / 100.0), 2);
    v_subtotal := v_subtotal + v_line_sub;
    v_tax_tot := v_tax_tot + v_line_tax;

    UPDATE public.supplier_batches
    SET qty_available = qty_available + v_qty, status = 'active', updated_at = NOW()
    WHERE id = v_batch.id
    RETURNING qty_available INTO v_new_qty;

    INSERT INTO public.supplier_sales_return_items (
      id, return_id, company_id, branch_id, product_id, batch_id, medicine_name, batch_number, qty, rate, gst_percent, line_total
    ) VALUES (
      'SSRI-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14),
      v_return_id, p_company_id, p_branch_id, v_batch.product_id, v_batch.id,
      COALESCE(v_item ->> 'medicine_name', 'Medicine'), v_batch.batch_number, v_qty, v_rate, v_gst, v_line_sub + v_line_tax
    );

    INSERT INTO public.supplier_stock_movements (
      id, company_id, branch_id, product_id, batch_id, batch_number,
      movement_type, qty_change, balance_after, reference_id, reference_no, notes, created_by
    ) VALUES (
      'SSM-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14),
      p_company_id, p_branch_id, v_batch.product_id, v_batch.id, v_batch.batch_number,
      'sales_return', v_qty, v_new_qty, v_return_id, v_ret_no, COALESCE(p_reason, 'Sales Return'), auth.uid()
    );
  END LOOP;

  v_grand_tot := round(v_subtotal + v_tax_tot, 2);
  UPDATE public.supplier_sales_returns SET subtotal = v_subtotal, tax_amount = v_tax_tot, grand_total = v_grand_tot WHERE id = v_return_id;

  v_new_bal := COALESCE(v_cust.current_balance, 0) - v_grand_tot;
  UPDATE public.supplier_retailer_customers SET current_balance = v_new_bal, updated_at = NOW() WHERE id = v_cust.id;

  INSERT INTO public.supplier_ledger_entries (
    id, company_id, branch_id, ledger_type, party_id, party_name,
    entry_date, reference_type, reference_id, reference_no,
    debit_amount, credit_amount, balance_after, narration
  ) VALUES (
    'SLE-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14),
    p_company_id, p_branch_id, 'customer', v_cust.id, v_cust.shop_name,
    COALESCE(p_return_date, CURRENT_DATE), 'sales_return', v_return_id, v_ret_no,
    0, v_grand_tot, v_new_bal, 'Credit Note / Return ' || v_ret_no
  );

  RETURN jsonb_build_object('success', true, 'return_id', v_return_id, 'return_number', v_ret_no, 'grand_total', v_grand_tot);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_supplier_record_sales_return(TEXT, TEXT, TEXT, TEXT, DATE, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_supplier_record_sales_return(TEXT, TEXT, TEXT, TEXT, DATE, TEXT, JSONB) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_supplier_transfer_stock(
  p_company_id     TEXT,
  p_from_branch_id TEXT,
  p_to_branch_id   TEXT,
  p_batch_id       TEXT,
  p_qty            INTEGER,
  p_notes          TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company     RECORD;
  v_src_batch   RECORD;
  v_dst_batch   RECORD;
  v_transfer_id TEXT;
  v_transfer_no TEXT;
  v_src_after   INTEGER;
  v_dst_after   INTEGER;
BEGIN
  IF NOT public.fn_can_access_supplier_branch(p_company_id, p_from_branch_id, ARRAY['supplier_owner', 'branch_manager']) THEN
    RAISE EXCEPTION 'Unauthorized inter-branch transfer permission' USING ERRCODE = '42501';
  END IF;

  IF p_from_branch_id = p_to_branch_id OR p_qty <= 0 THEN
    RAISE EXCEPTION 'Source and destination branches must differ and quantity must be positive' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_company FROM public.supplier_companies WHERE id = p_company_id;
  PERFORM public.fn_assert_entitlement(v_company.tenant_id, 'interBranchTransfer');

  SELECT * INTO v_src_batch FROM public.supplier_batches
  WHERE id = p_batch_id AND company_id = p_company_id AND branch_id = p_from_branch_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Source batch % not found', p_batch_id;
  END IF;

  IF v_src_batch.qty_available < p_qty THEN
    RAISE EXCEPTION 'Insufficient stock to transfer (Available %, Requested %)', v_src_batch.qty_available, p_qty;
  END IF;

  v_src_after := v_src_batch.qty_available - p_qty;
  UPDATE public.supplier_batches SET qty_available = v_src_after, updated_at = NOW() WHERE id = v_src_batch.id;

  INSERT INTO public.supplier_batches (
    id, company_id, branch_id, product_id, batch_number, expiry_date,
    qty_available, free_qty_available, purchase_rate, selling_rate, mrp, gst_percent, status
  ) VALUES (
    'SB-' || substr(md5(p_company_id || p_to_branch_id || v_src_batch.product_id || v_src_batch.batch_number), 1, 14),
    p_company_id, p_to_branch_id, v_src_batch.product_id, v_src_batch.batch_number, v_src_batch.expiry_date,
    p_qty, 0, v_src_batch.purchase_rate, v_src_batch.selling_rate, v_src_batch.mrp, v_src_batch.gst_percent, 'active'
  )
  ON CONFLICT (company_id, branch_id, product_id, batch_number) DO UPDATE SET
    qty_available = public.supplier_batches.qty_available + p_qty,
    status = 'active',
    updated_at = NOW()
  RETURNING id, qty_available INTO v_dst_batch;

  v_dst_after := v_dst_batch.qty_available;
  v_transfer_no := 'TRF-' || to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS');
  v_transfer_id := 'STRF-' || substr(md5(p_company_id || v_transfer_no || random()::text), 1, 14);

  INSERT INTO public.supplier_stock_transfers (
    id, company_id, transfer_no, from_branch_id, to_branch_id, product_id, batch_id, batch_number, qty, notes, created_by
  ) VALUES (
    v_transfer_id, p_company_id, v_transfer_no, p_from_branch_id, p_to_branch_id,
    v_src_batch.product_id, v_src_batch.id, v_src_batch.batch_number, p_qty, p_notes, auth.uid()
  );

  INSERT INTO public.supplier_stock_movements (
    id, company_id, branch_id, product_id, batch_id, batch_number,
    movement_type, qty_change, balance_after, reference_id, reference_no, notes, created_by
  ) VALUES
  (
    'SSM-' || substr(md5(random()::text || 'out' || clock_timestamp()::text), 1, 14),
    p_company_id, p_from_branch_id, v_src_batch.product_id, v_src_batch.id, v_src_batch.batch_number,
    'transfer_out', -p_qty, v_src_after, v_transfer_id, v_transfer_no, 'Transfer out to ' || p_to_branch_id, auth.uid()
  ),
  (
    'SSM-' || substr(md5(random()::text || 'in' || clock_timestamp()::text), 1, 14),
    p_company_id, p_to_branch_id, v_src_batch.product_id, v_dst_batch.id, v_src_batch.batch_number,
    'transfer_in', p_qty, v_dst_after, v_transfer_id, v_transfer_no, 'Transfer in from ' || p_from_branch_id, auth.uid()
  );

  RETURN jsonb_build_object('success', true, 'transfer_id', v_transfer_id, 'transfer_no', v_transfer_no);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_supplier_transfer_stock(TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_supplier_transfer_stock(TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ==============================================================================
-- VERIFICATION QUERIES (Run manually after applying migration 041)
-- ==============================================================================
-- SELECT proname, prosecdef FROM pg_proc WHERE proname LIKE 'fn_supplier_%' ORDER BY proname;
