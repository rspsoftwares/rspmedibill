-- ==============================================================================
-- RSP MEDIBILL PORTAL MIGRATION 040
-- File: supabase/migrations/portal/040_supplier_erp_schema.sql
-- Depends On: 001_admin_identity_functions.sql, 039_editions_plans_and_partner_login_fix.sql
-- Purpose:
--   Complete normalized, company-isolated and branch-isolated PostgreSQL schema
--   for RSP MediBill ERP (Supplier / Distributor Edition):
--     - supplier_companies
--     - supplier_branches
--     - supplier_users
--     - supplier_retailer_customers (registered RSP MediBill retailers + external)
--     - supplier_products (company medicine master; separate from retailer medicines)
--     - supplier_batches (branch batch inventory)
--     - supplier_purchases & supplier_purchase_items
--     - supplier_invoice_counters
--     - supplier_sales_invoices & supplier_sales_invoice_items
--     - supplier_sales_returns & supplier_sales_return_items
--     - supplier_payments & supplier_payment_allocations
--     - supplier_ledger_entries
--     - supplier_stock_movements & supplier_stock_transfers
--     - supplier_audit_logs
--
-- Security:
--   - Zero access to anon or PUBLIC.
--   - Strict company-level and branch-level RLS policies + Super Admin override.
--   - Plaintext passwords are NEVER stored in any supplier ERP table.
--   - Does NOT touch retailer medicines, sales, purchases, or inventory tables.
-- ==============================================================================

BEGIN;

-- ==============================================================================
-- 1. COMPANY, BRANCH & USER IDENTITY
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.supplier_companies (
  id                  TEXT PRIMARY KEY,
  client_id           TEXT REFERENCES public.clients(id) ON DELETE SET NULL,
  tenant_id           TEXT NOT NULL UNIQUE,
  product_edition_id  TEXT NOT NULL DEFAULT 'rsp_medibill_erp'
    REFERENCES public.product_editions(id) ON DELETE RESTRICT,
  company_name        TEXT NOT NULL,
  owner_name          TEXT NOT NULL,
  contact_person      TEXT,
  mobile              TEXT NOT NULL,
  email               TEXT,
  gstin               TEXT,
  drug_license_no     TEXT,
  pan_no              TEXT,
  address             TEXT,
  state               TEXT NOT NULL DEFAULT 'Karnataka',
  district            TEXT,
  city                TEXT,
  pincode             TEXT,
  logo_url            TEXT,
  invoice_prefix      TEXT NOT NULL DEFAULT 'INV',
  terms_and_conditions TEXT DEFAULT '1. Goods once sold will not be taken back. 2. Subject to company jurisdiction. 3. Interest @ 18% p.a. on overdue invoices.',
  allow_negative_stock BOOLEAN NOT NULL DEFAULT false,
  status              TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('trial', 'demo', 'active', 'expired', 'suspended', 'inactive')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_supplier_companies_tenant ON public.supplier_companies(tenant_id);
CREATE INDEX IF NOT EXISTS idx_supplier_companies_status ON public.supplier_companies(status);

CREATE TABLE IF NOT EXISTS public.supplier_branches (
  id              TEXT PRIMARY KEY,
  company_id      TEXT NOT NULL REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  branch_code     TEXT NOT NULL,
  branch_name     TEXT NOT NULL,
  is_head_office  BOOLEAN NOT NULL DEFAULT false,
  address         TEXT,
  city            TEXT,
  district        TEXT,
  state           TEXT NOT NULL DEFAULT 'Karnataka',
  pincode         TEXT,
  contact_person  TEXT,
  phone           TEXT,
  gstin           TEXT,
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_supplier_branch_code UNIQUE (company_id, branch_code)
);

CREATE INDEX IF NOT EXISTS idx_supplier_branches_company ON public.supplier_branches(company_id, status);

CREATE TABLE IF NOT EXISTS public.supplier_users (
  id                   TEXT PRIMARY KEY,
  company_id           TEXT NOT NULL REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  branch_id            TEXT REFERENCES public.supplier_branches(id) ON DELETE SET NULL,
  auth_user_id         UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  full_name            TEXT NOT NULL,
  phone                TEXT NOT NULL,
  email                TEXT,
  role                 TEXT NOT NULL DEFAULT 'staff'
    CHECK (role IN ('supplier_owner', 'branch_manager', 'accountant', 'staff')),
  permissions          JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active            BOOLEAN NOT NULL DEFAULT true,
  must_change_password BOOLEAN NOT NULL DEFAULT false,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_supplier_users_auth ON public.supplier_users(auth_user_id) WHERE is_active IS TRUE;
CREATE INDEX IF NOT EXISTS idx_supplier_users_company_branch ON public.supplier_users(company_id, branch_id);

-- ==============================================================================
-- 2. SECURITY / ACCESS HELPER FUNCTIONS (Used by RLS & RPCs)
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.fn_supplier_current_user()
RETURNS TABLE (
  user_id      TEXT,
  company_id   TEXT,
  tenant_id    TEXT,
  branch_id    TEXT,
  role         TEXT,
  permissions  JSONB,
  company_status TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    su.id AS user_id,
    su.company_id,
    sc.tenant_id,
    su.branch_id,
    su.role,
    su.permissions,
    sc.status AS company_status
  FROM public.supplier_users su
  JOIN public.supplier_companies sc ON sc.id = su.company_id
  WHERE su.auth_user_id = auth.uid()
    AND su.is_active IS TRUE
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.fn_supplier_current_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_supplier_current_user() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_can_access_supplier_company(p_company_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    public.is_admin()
    OR (
      auth.uid() IS NOT NULL
      AND NULLIF(btrim(p_company_id), '') IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.supplier_users su
        JOIN public.supplier_companies sc ON sc.id = su.company_id
        WHERE su.auth_user_id = auth.uid()
          AND su.is_active IS TRUE
          AND su.company_id = p_company_id
          AND sc.status IN ('trial', 'demo', 'active', 'expired')
      )
    );
$$;

REVOKE ALL ON FUNCTION public.fn_can_access_supplier_company(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_can_access_supplier_company(TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_can_access_supplier_branch(
  p_company_id TEXT,
  p_branch_id  TEXT,
  p_allowed_roles TEXT[] DEFAULT ARRAY['supplier_owner', 'branch_manager', 'accountant', 'staff']
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    public.is_admin()
    OR (
      auth.uid() IS NOT NULL
      AND NULLIF(btrim(p_company_id), '') IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.supplier_users su
        JOIN public.supplier_companies sc ON sc.id = su.company_id
        WHERE su.auth_user_id = auth.uid()
          AND su.is_active IS TRUE
          AND su.company_id = p_company_id
          AND sc.status IN ('trial', 'demo', 'active', 'expired')
          AND (
            p_allowed_roles IS NULL
            OR lower(su.role) = ANY (SELECT lower(r) FROM unnest(p_allowed_roles) AS r)
          )
          AND (
            su.role = 'supplier_owner'
            OR su.branch_id IS NULL
            OR p_branch_id IS NULL
            OR su.branch_id = p_branch_id
          )
      )
    );
$$;

REVOKE ALL ON FUNCTION public.fn_can_access_supplier_branch(TEXT, TEXT, TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_can_access_supplier_branch(TEXT, TEXT, TEXT[]) TO authenticated, service_role;

-- ==============================================================================
-- 3. RETAILER CUSTOMERS (Linked Registered Retailers & External Retailers)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.supplier_retailer_customers (
  id                TEXT PRIMARY KEY,
  company_id        TEXT NOT NULL REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  branch_id         TEXT REFERENCES public.supplier_branches(id) ON DELETE SET NULL,
  customer_type     TEXT NOT NULL DEFAULT 'external_retailer'
    CHECK (customer_type IN ('registered_retailer', 'external_retailer')),
  linked_tenant_id  TEXT REFERENCES public.tenants(id) ON DELETE SET NULL,
  shop_name         TEXT NOT NULL,
  owner_name        TEXT NOT NULL,
  contact_person    TEXT,
  mobile            TEXT NOT NULL,
  email             TEXT,
  gstin             TEXT,
  drug_license_no   TEXT,
  address           TEXT,
  district          TEXT,
  state             TEXT NOT NULL DEFAULT 'Karnataka',
  pincode           TEXT,
  opening_balance   NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  current_balance   NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  credit_limit      NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  payment_terms     TEXT DEFAULT 'Credit - 30 Days',
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'blocked')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_supplier_customers_company ON public.supplier_retailer_customers(company_id, status);
CREATE INDEX IF NOT EXISTS idx_supplier_customers_linked_tenant ON public.supplier_retailer_customers(company_id, linked_tenant_id);
CREATE INDEX IF NOT EXISTS idx_supplier_customers_mobile ON public.supplier_retailer_customers(company_id, mobile);
CREATE INDEX IF NOT EXISTS idx_supplier_customers_gstin ON public.supplier_retailer_customers(company_id, gstin) WHERE gstin IS NOT NULL;

-- ==============================================================================
-- 4. COMPANY PRODUCT CATALOGUE & BRANCH BATCH INVENTORY
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.supplier_products (
  id                  TEXT PRIMARY KEY,
  company_id          TEXT NOT NULL REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  global_medicine_id  TEXT,
  medicine_name       TEXT NOT NULL,
  manufacturer        TEXT,
  medicine_type       TEXT DEFAULT 'Tablet',
  composition         TEXT,
  strength            TEXT,
  dosage_form         TEXT,
  pack_size           TEXT DEFAULT '10 Tabs',
  hsn_code            TEXT DEFAULT '3004',
  gst_percent         NUMERIC(5,2) NOT NULL DEFAULT 12.00,
  mrp                 NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  purchase_rate       NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  selling_rate        NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  min_stock_level     INTEGER NOT NULL DEFAULT 20,
  status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_supplier_products_company_name
  ON public.supplier_products(company_id, LOWER(medicine_name));

CREATE TABLE IF NOT EXISTS public.supplier_batches (
  id                  TEXT PRIMARY KEY,
  company_id          TEXT NOT NULL REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  branch_id           TEXT NOT NULL REFERENCES public.supplier_branches(id) ON DELETE CASCADE,
  product_id          TEXT NOT NULL REFERENCES public.supplier_products(id) ON DELETE RESTRICT,
  batch_number        TEXT NOT NULL,
  expiry_date         DATE NOT NULL,
  qty_available       INTEGER NOT NULL DEFAULT 0,
  free_qty_available  INTEGER NOT NULL DEFAULT 0,
  purchase_rate       NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  selling_rate        NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  mrp                 NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  gst_percent         NUMERIC(5,2) NOT NULL DEFAULT 12.00,
  rack_location       TEXT,
  status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'quarantined', 'expired', 'depleted')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_supplier_batch_branch UNIQUE (company_id, branch_id, product_id, batch_number)
);

CREATE INDEX IF NOT EXISTS idx_supplier_batches_branch_product
  ON public.supplier_batches(company_id, branch_id, product_id, expiry_date);

-- ==============================================================================
-- 5. SUPPLIER PROCUREMENT (Purchases from Manufacturers / Stockists)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.supplier_purchases (
  id                TEXT PRIMARY KEY,
  company_id        TEXT NOT NULL REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  branch_id         TEXT NOT NULL REFERENCES public.supplier_branches(id) ON DELETE RESTRICT,
  vendor_name       TEXT NOT NULL,
  vendor_gstin      TEXT,
  vendor_phone      TEXT,
  bill_number       TEXT NOT NULL,
  purchase_date     DATE NOT NULL DEFAULT CURRENT_DATE,
  subtotal          NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  tax_amount        NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  discount_amount   NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  grand_total       NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  amount_paid       NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  balance_due       NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  payment_mode      TEXT DEFAULT 'Credit',
  notes             TEXT,
  created_by        UUID,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_supplier_purchase_bill UNIQUE (company_id, branch_id, vendor_name, bill_number)
);

CREATE INDEX IF NOT EXISTS idx_supplier_purchases_company_branch
  ON public.supplier_purchases(company_id, branch_id, purchase_date DESC);

CREATE TABLE IF NOT EXISTS public.supplier_purchase_items (
  id              TEXT PRIMARY KEY,
  purchase_id     TEXT NOT NULL REFERENCES public.supplier_purchases(id) ON DELETE CASCADE,
  company_id      TEXT NOT NULL REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  branch_id       TEXT NOT NULL REFERENCES public.supplier_branches(id) ON DELETE RESTRICT,
  product_id      TEXT NOT NULL REFERENCES public.supplier_products(id) ON DELETE RESTRICT,
  batch_id        TEXT REFERENCES public.supplier_batches(id) ON DELETE SET NULL,
  medicine_name   TEXT NOT NULL,
  batch_number    TEXT NOT NULL,
  expiry_date     DATE NOT NULL,
  qty             INTEGER NOT NULL CHECK (qty >= 0),
  free_qty        INTEGER NOT NULL DEFAULT 0 CHECK (free_qty >= 0),
  purchase_rate   NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  selling_rate    NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  mrp             NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  gst_percent     NUMERIC(5,2) NOT NULL DEFAULT 12.00,
  line_total      NUMERIC(14,2) NOT NULL DEFAULT 0.00
);

-- ==============================================================================
-- 6. SALES INVOICES, COUNTERS & SALES RETURNS
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.supplier_invoice_counters (
  company_id   TEXT NOT NULL REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  branch_id    TEXT NOT NULL REFERENCES public.supplier_branches(id) ON DELETE CASCADE,
  fiscal_year  TEXT NOT NULL,
  last_number  INTEGER NOT NULL DEFAULT 0,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (company_id, branch_id, fiscal_year)
);

CREATE TABLE IF NOT EXISTS public.supplier_sales_invoices (
  id                  TEXT PRIMARY KEY,
  company_id          TEXT NOT NULL REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  branch_id           TEXT NOT NULL REFERENCES public.supplier_branches(id) ON DELETE RESTRICT,
  customer_id         TEXT NOT NULL REFERENCES public.supplier_retailer_customers(id) ON DELETE RESTRICT,
  invoice_number      TEXT NOT NULL,
  invoice_date        DATE NOT NULL DEFAULT CURRENT_DATE,
  due_date            DATE,
  status              TEXT NOT NULL DEFAULT 'finalized'
    CHECK (status IN ('draft', 'finalized', 'cancelled')),
  payment_status      TEXT NOT NULL DEFAULT 'unpaid'
    CHECK (payment_status IN ('unpaid', 'partial', 'paid')),
  tax_mode            TEXT NOT NULL DEFAULT 'intra_state'
    CHECK (tax_mode IN ('intra_state', 'inter_state')),
  place_of_supply     TEXT,
  customer_name       TEXT NOT NULL,
  customer_gstin      TEXT,
  customer_phone      TEXT,
  billing_address     TEXT,
  shipping_address    TEXT,
  payment_terms       TEXT DEFAULT 'Credit - 30 Days',
  subtotal            NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  discount_total      NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  taxable_value       NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  cgst_total          NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  sgst_total          NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  igst_total          NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  additional_charges  NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  round_off           NUMERIC(8,2) NOT NULL DEFAULT 0.00,
  grand_total         NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  amount_received     NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  balance_due         NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  notes               TEXT,
  idempotency_key     TEXT,
  created_by          UUID,
  created_by_name     TEXT,
  finalized_at        TIMESTAMPTZ,
  cancelled_at        TIMESTAMPTZ,
  cancel_reason       TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_supplier_invoice_number UNIQUE (company_id, invoice_number)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_supplier_invoice_idempotency
  ON public.supplier_sales_invoices(company_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_supplier_invoices_company_date
  ON public.supplier_sales_invoices(company_id, branch_id, invoice_date DESC, status);
CREATE INDEX IF NOT EXISTS idx_supplier_invoices_customer
  ON public.supplier_sales_invoices(company_id, customer_id, payment_status);

CREATE TABLE IF NOT EXISTS public.supplier_sales_invoice_items (
  id                TEXT PRIMARY KEY,
  invoice_id        TEXT NOT NULL REFERENCES public.supplier_sales_invoices(id) ON DELETE CASCADE,
  company_id        TEXT NOT NULL REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  branch_id         TEXT NOT NULL REFERENCES public.supplier_branches(id) ON DELETE RESTRICT,
  product_id        TEXT NOT NULL REFERENCES public.supplier_products(id) ON DELETE RESTRICT,
  batch_id          TEXT REFERENCES public.supplier_batches(id) ON DELETE SET NULL,
  medicine_name     TEXT NOT NULL,
  hsn_code          TEXT DEFAULT '3004',
  pack_size         TEXT,
  batch_number      TEXT NOT NULL,
  expiry_date       DATE NOT NULL,
  qty               INTEGER NOT NULL CHECK (qty > 0),
  free_qty          INTEGER NOT NULL DEFAULT 0 CHECK (free_qty >= 0),
  mrp               NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  selling_rate      NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  discount_percent  NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  discount_amount   NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  gst_percent       NUMERIC(5,2) NOT NULL DEFAULT 12.00,
  taxable_amount    NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  cgst_amount       NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  sgst_amount       NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  igst_amount       NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  line_total        NUMERIC(14,2) NOT NULL DEFAULT 0.00
);

CREATE INDEX IF NOT EXISTS idx_supplier_invoice_items_invoice
  ON public.supplier_sales_invoice_items(invoice_id);

CREATE TABLE IF NOT EXISTS public.supplier_sales_returns (
  id              TEXT PRIMARY KEY,
  company_id      TEXT NOT NULL REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  branch_id       TEXT NOT NULL REFERENCES public.supplier_branches(id) ON DELETE RESTRICT,
  customer_id     TEXT NOT NULL REFERENCES public.supplier_retailer_customers(id) ON DELETE RESTRICT,
  invoice_id      TEXT REFERENCES public.supplier_sales_invoices(id) ON DELETE SET NULL,
  return_number   TEXT NOT NULL,
  return_date     DATE NOT NULL DEFAULT CURRENT_DATE,
  reason          TEXT,
  subtotal        NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  tax_amount      NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  grand_total     NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  created_by      UUID,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_supplier_return_number UNIQUE (company_id, return_number)
);

CREATE TABLE IF NOT EXISTS public.supplier_sales_return_items (
  id              TEXT PRIMARY KEY,
  return_id       TEXT NOT NULL REFERENCES public.supplier_sales_returns(id) ON DELETE CASCADE,
  company_id      TEXT NOT NULL REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  branch_id       TEXT NOT NULL REFERENCES public.supplier_branches(id) ON DELETE RESTRICT,
  product_id      TEXT NOT NULL REFERENCES public.supplier_products(id) ON DELETE RESTRICT,
  batch_id        TEXT REFERENCES public.supplier_batches(id) ON DELETE SET NULL,
  medicine_name   TEXT NOT NULL,
  batch_number    TEXT NOT NULL,
  qty             INTEGER NOT NULL CHECK (qty > 0),
  rate            NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  gst_percent     NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  line_total      NUMERIC(14,2) NOT NULL DEFAULT 0.00
);

-- ==============================================================================
-- 7. PAYMENTS, ALLOCATIONS, LEDGER, STOCK MOVEMENTS & AUDIT LOGS
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.supplier_payments (
  id               TEXT PRIMARY KEY,
  company_id       TEXT NOT NULL REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  branch_id        TEXT NOT NULL REFERENCES public.supplier_branches(id) ON DELETE RESTRICT,
  customer_id      TEXT NOT NULL REFERENCES public.supplier_retailer_customers(id) ON DELETE RESTRICT,
  receipt_number   TEXT NOT NULL,
  payment_date     DATE NOT NULL DEFAULT CURRENT_DATE,
  payment_method   TEXT NOT NULL DEFAULT 'upi'
    CHECK (payment_method IN ('cash', 'upi', 'bank_transfer', 'cheque', 'other')),
  reference_number TEXT,
  amount           NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  unallocated_amount NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  notes            TEXT,
  created_by       UUID,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_supplier_payment_receipt UNIQUE (company_id, receipt_number)
);

CREATE INDEX IF NOT EXISTS idx_supplier_payments_company_customer
  ON public.supplier_payments(company_id, customer_id, payment_date DESC);

CREATE TABLE IF NOT EXISTS public.supplier_payment_allocations (
  id          TEXT PRIMARY KEY,
  payment_id  TEXT NOT NULL REFERENCES public.supplier_payments(id) ON DELETE CASCADE,
  invoice_id  TEXT NOT NULL REFERENCES public.supplier_sales_invoices(id) ON DELETE RESTRICT,
  company_id  TEXT NOT NULL REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  amount      NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.supplier_ledger_entries (
  id              TEXT PRIMARY KEY,
  company_id      TEXT NOT NULL REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  branch_id       TEXT REFERENCES public.supplier_branches(id) ON DELETE SET NULL,
  ledger_type     TEXT NOT NULL CHECK (ledger_type IN ('customer', 'vendor')),
  party_id        TEXT NOT NULL,
  party_name      TEXT NOT NULL,
  entry_date      DATE NOT NULL DEFAULT CURRENT_DATE,
  reference_type  TEXT NOT NULL,
  reference_id    TEXT NOT NULL,
  reference_no    TEXT,
  debit_amount    NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  credit_amount   NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  balance_after   NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  narration       TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_supplier_ledger_party
  ON public.supplier_ledger_entries(company_id, ledger_type, party_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.supplier_stock_transfers (
  id              TEXT PRIMARY KEY,
  company_id      TEXT NOT NULL REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  transfer_no     TEXT NOT NULL,
  from_branch_id  TEXT NOT NULL REFERENCES public.supplier_branches(id) ON DELETE RESTRICT,
  to_branch_id    TEXT NOT NULL REFERENCES public.supplier_branches(id) ON DELETE RESTRICT,
  product_id      TEXT NOT NULL REFERENCES public.supplier_products(id) ON DELETE RESTRICT,
  batch_id        TEXT REFERENCES public.supplier_batches(id) ON DELETE SET NULL,
  batch_number    TEXT NOT NULL,
  qty             INTEGER NOT NULL CHECK (qty > 0),
  notes           TEXT,
  created_by      UUID,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_transfer_diff_branches CHECK (from_branch_id <> to_branch_id)
);

CREATE TABLE IF NOT EXISTS public.supplier_stock_movements (
  id              TEXT PRIMARY KEY,
  company_id      TEXT NOT NULL REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  branch_id       TEXT NOT NULL REFERENCES public.supplier_branches(id) ON DELETE CASCADE,
  product_id      TEXT NOT NULL REFERENCES public.supplier_products(id) ON DELETE RESTRICT,
  batch_id        TEXT REFERENCES public.supplier_batches(id) ON DELETE SET NULL,
  batch_number    TEXT,
  movement_type   TEXT NOT NULL
    CHECK (movement_type IN ('purchase', 'sale', 'sale_cancel', 'sales_return', 'transfer_out', 'transfer_in', 'adjustment')),
  qty_change      INTEGER NOT NULL,
  balance_after   INTEGER NOT NULL,
  reference_id    TEXT,
  reference_no    TEXT,
  notes           TEXT,
  created_by      UUID,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_supplier_stock_movements_branch
  ON public.supplier_stock_movements(company_id, branch_id, product_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.supplier_audit_logs (
  id          TEXT PRIMARY KEY,
  company_id  TEXT NOT NULL REFERENCES public.supplier_companies(id) ON DELETE CASCADE,
  branch_id   TEXT REFERENCES public.supplier_branches(id) ON DELETE SET NULL,
  actor_id    UUID,
  actor_name  TEXT NOT NULL,
  actor_role  TEXT NOT NULL,
  action      TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id   TEXT NOT NULL,
  old_data    JSONB,
  new_data    JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_supplier_audit_company_created
  ON public.supplier_audit_logs(company_id, created_at DESC);

-- ==============================================================================
-- 8. ROW LEVEL SECURITY (Strict Company & Branch Isolation, Zero Anon Access)
-- ==============================================================================

DO $$
DECLARE
  tbl TEXT;
  erp_tables TEXT[] := ARRAY[
    'supplier_companies',
    'supplier_branches',
    'supplier_users',
    'supplier_retailer_customers',
    'supplier_products',
    'supplier_batches',
    'supplier_purchases',
    'supplier_purchase_items',
    'supplier_invoice_counters',
    'supplier_sales_invoices',
    'supplier_sales_invoice_items',
    'supplier_sales_returns',
    'supplier_sales_return_items',
    'supplier_payments',
    'supplier_payment_allocations',
    'supplier_ledger_entries',
    'supplier_stock_transfers',
    'supplier_stock_movements',
    'supplier_audit_logs'
  ];
BEGIN
  FOREACH tbl IN ARRAY erp_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon;', tbl);
    EXECUTE format('REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE public.%I FROM authenticated;', tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated;', tbl);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "%s_admin_all" ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY "%s_admin_all" ON public.%I FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());',
      tbl, tbl
    );
  END LOOP;
END $$;

-- Company-level policies
DROP POLICY IF EXISTS "supplier_companies_member_read" ON public.supplier_companies;
CREATE POLICY "supplier_companies_member_read" ON public.supplier_companies
  FOR SELECT TO authenticated
  USING (public.fn_can_access_supplier_company(id));

DROP POLICY IF EXISTS "supplier_companies_owner_update" ON public.supplier_companies;
CREATE POLICY "supplier_companies_owner_update" ON public.supplier_companies
  FOR UPDATE TO authenticated
  USING (public.fn_can_access_supplier_branch(id, NULL, ARRAY['supplier_owner']))
  WITH CHECK (public.fn_can_access_supplier_branch(id, NULL, ARRAY['supplier_owner']));

DROP POLICY IF EXISTS "supplier_branches_company_read" ON public.supplier_branches;
CREATE POLICY "supplier_branches_company_read" ON public.supplier_branches
  FOR SELECT TO authenticated
  USING (public.fn_can_access_supplier_branch(company_id, id));

DROP POLICY IF EXISTS "supplier_users_company_read" ON public.supplier_users;
CREATE POLICY "supplier_users_company_read" ON public.supplier_users
  FOR SELECT TO authenticated
  USING (auth_user_id = auth.uid() OR public.fn_can_access_supplier_branch(company_id, branch_id, ARRAY['supplier_owner', 'branch_manager']));

-- Products & Customers & Ledger & Audit (company scoped)
DROP POLICY IF EXISTS "supplier_products_company_access" ON public.supplier_products;
CREATE POLICY "supplier_products_company_access" ON public.supplier_products
  FOR ALL TO authenticated
  USING (public.fn_can_access_supplier_company(company_id))
  WITH CHECK (public.fn_can_access_supplier_branch(company_id, NULL, ARRAY['supplier_owner', 'branch_manager', 'staff']));

DROP POLICY IF EXISTS "supplier_customers_company_access" ON public.supplier_retailer_customers;
CREATE POLICY "supplier_customers_company_access" ON public.supplier_retailer_customers
  FOR ALL TO authenticated
  USING (public.fn_can_access_supplier_branch(company_id, branch_id))
  WITH CHECK (public.fn_can_access_supplier_branch(company_id, branch_id, ARRAY['supplier_owner', 'branch_manager', 'accountant', 'staff']));

DROP POLICY IF EXISTS "supplier_ledger_read" ON public.supplier_ledger_entries;
CREATE POLICY "supplier_ledger_read" ON public.supplier_ledger_entries
  FOR SELECT TO authenticated
  USING (public.fn_can_access_supplier_branch(company_id, branch_id, ARRAY['supplier_owner', 'branch_manager', 'accountant']));

DROP POLICY IF EXISTS "supplier_audit_read" ON public.supplier_audit_logs;
CREATE POLICY "supplier_audit_read" ON public.supplier_audit_logs
  FOR SELECT TO authenticated
  USING (public.fn_can_access_supplier_branch(company_id, branch_id, ARRAY['supplier_owner', 'branch_manager']));

-- Branch-scoped inventory, purchases, invoices, returns, payments, transfers
DO $$
DECLARE
  btbl TEXT;
  branch_tables TEXT[] := ARRAY[
    'supplier_batches',
    'supplier_purchases',
    'supplier_purchase_items',
    'supplier_invoice_counters',
    'supplier_sales_invoices',
    'supplier_sales_invoice_items',
    'supplier_sales_returns',
    'supplier_sales_return_items',
    'supplier_payments',
    'supplier_payment_allocations',
    'supplier_stock_movements'
  ];
BEGIN
  FOREACH btbl IN ARRAY branch_tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS "%s_branch_read" ON public.%I;', btbl, btbl);
    EXECUTE format(
      'CREATE POLICY "%s_branch_read" ON public.%I FOR SELECT TO authenticated USING (public.fn_can_access_supplier_branch(company_id, %s));',
      btbl, btbl, CASE WHEN btbl = 'supplier_payment_allocations' THEN 'NULL' ELSE 'branch_id' END
    );
  END LOOP;
END $$;

DROP POLICY IF EXISTS "supplier_transfers_branch_read" ON public.supplier_stock_transfers;
CREATE POLICY "supplier_transfers_branch_read" ON public.supplier_stock_transfers
  FOR SELECT TO authenticated
  USING (
    public.fn_can_access_supplier_branch(company_id, from_branch_id)
    OR public.fn_can_access_supplier_branch(company_id, to_branch_id)
  );

-- Lock direct financial/audit/stock mutations on authenticated clients where RPCs enforce atomicity
REVOKE INSERT, UPDATE, DELETE ON TABLE
  public.supplier_invoice_counters,
  public.supplier_ledger_entries,
  public.supplier_stock_movements,
  public.supplier_audit_logs,
  public.supplier_stock_transfers
FROM authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ==============================================================================
-- VERIFICATION QUERIES (Run manually after applying migration 040)
-- ==============================================================================
-- SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'supplier_%' ORDER BY tablename;
-- SELECT tablename, policyname, roles, cmd FROM pg_policies WHERE schemaname = 'public' AND tablename LIKE 'supplier_%' ORDER BY tablename, policyname;
