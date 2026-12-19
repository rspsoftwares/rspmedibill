# RSP MediBill Ecosystem — Architecture, Partner Login Fix & Supplier ERP Database Plan

> **Scope & Safety Status:** Phase 1 Complete Audit & Phase 2 Design Specification.  
> **Important Constraint:** Migrations `036`, `037`, and `038` are local-only and **not** deployed to remote Supabase; all new migrations (`039`, `040`, `041`) strictly depend only on deployed base objects (`001`–`035`). Zero remote SQL execution is performed by the agent; all SQL files are prepared for manual review in `supabase/migrations/portal/`.

---

## 1. Phase 1 Audit Summary (Existing Architecture)

### 1.1 Tech Stack & Routing
- **Frontend:** React 19, TypeScript, Vite 8, TanStack Start / File-Based Router (`src/routes/`), Tailwind CSS v4, shadcn/ui, Recharts, `xlsx`.
- **Desktop:** Electron 33.4.11 (`electron/main.cjs`) with session IPC.
- **Backend:** Supabase Auth (`auth.users`), PostgreSQL with Row Level Security (`public.*`), and Deno Edge Functions (`supabase/functions/*`).
- **Existing Portals:**
  - `/login` & `/_app/*`: RSP MediBill **Retailer Edition** (local + Supabase store via `src/lib/store.ts`, `src/lib/auth.ts`, `src/lib/tenant.ts`, `src/lib/shop-auth-supabase.ts`, `src/lib/employee-auth-supabase.ts`).
  - `/superadmin/*`: Super Admin Portal (`SuperAdminPortalLayout`, `ClientsTab`, `AddClientModal`, `SubscriptionPlansTab`, `PartnersTab`).
  - `/partner/*`: Referral Partner Portal (`PartnerPortalLayout`, `/partner/login`, `/partner/dashboard`, `/partner/register-shop`, `/partner/shops`).

### 1.2 Observed Gaps in Client / Edition / Subscription Architecture
1. **No Business Type / Product Edition Separation:**
   - `AddClientModal.tsx` and `fn_admin_create_client_and_tenant` hardcode `business_type = 'Medical'` and create tenants blindly with every UI feature enabled (`src/routes/login.tsx` lines 86–124).
   - `public.subscription_plans` stores only flat retail plan metadata without `product_edition_id`, `max_users`, `max_branches`, `trial_days`, `storage_limit_mb`, or structured `feature_entitlements`.
   - Subscriptions are stored inline on `public.clients` (`plan_id`, `account_status`, `demo_expiry_date`, `paid_subscription_start`) instead of a normalized lifecycle record (`client_subscriptions`) with renewal status, explicit `expiry_date`, and backend enforcement.
2. **Hardcoded Tenant Provisioning Allowlist Bug:**
   - `supabase/functions/shop-admin-provision/index.ts` (line 34), `src/lib/admin-partner-supabase.ts` (lines 1427–1448), and `src/components/admin/ClientsTab.tsx` (line 198) restrict client Auth provisioning to hardcoded `APPROVED_TENANT_IDS` (`T908675`, `T721964`). Any dynamically created Retailer or Supplier client cannot be provisioned or logged in cleanly unless replaced with database-driven active tenant/client verification (while still explicitly rejecting test probe `T_PROBE_8226`).
3. **Plaintext Password Fallback in SQL RPC `009d`:**
   - `009d_atomic_admin_client_tenant_rpc.sql` stores fallback `Rsp@<last4>` in `public.tenants.admin_password` when `p_admin_password` is supplied/defaulted, whereas `tenant-supabase.ts` explicitly enforces `admin_password: null`. New client/supplier onboarding must **never** persist plaintext passwords in application tables.

---

## 2. Partner Login & Admin-Partner Communication Bug Diagnosis

Root causes identified across `src/lib/supabase-auth.ts`, `src/lib/admin-partner-supabase.ts`, `supabase/functions/partner-lookup-email/index.ts`, `supabase/functions/admin-create-partner/index.ts`, and `supabase/migrations/portal/006` + `019`:

| # | Bug / Root Cause | Exact Location | Symptom | Fix |
|---|---|---|---|---|
| 1 | **Chicken-and-egg RLS lockout on unlinked `auth_user_id`** | `001` (`get_auth_partner_id()`), `006` & `019` (`partner_select_referral_partners`), `supabase-auth.ts:252-266` & `377-397` | If a partner signs in via email (skipping `partner-lookup-email`) or has `auth_user_id IS NULL` (or stale UUID after Auth recreation), `get_auth_partner_id()` returns `NULL`. RLS blocks `SELECT` and `UPDATE` on `referral_partners`, and `trg_guard_partner_fields` blocks non-admin updates to `auth_user_id`! Even `verifyPartnerSession()`'s email fallback at lines 383–397 fails silently under RLS. | Add `SECURITY DEFINER` RPC `public.fn_verify_or_link_partner_session()` (`039`) that verifies `auth.uid()` against `auth.users.email` (`email_confirmed_at IS NOT NULL`), auto-links `auth_user_id` safely inside DB if NULL/mismatched for exact verified email, checks status (`active/pending/suspended`), and returns partner record + diagnostic code. |
| 2 | **Phone & Partner-ID formatting mismatch + single-point Edge dependency** | `supabase/functions/partner-lookup-email/index.ts:106` & `supabase-auth.ts:197-235` | `partner-lookup-email` runs `.or("id.ilike.${clean},phone.eq.${clean}")`, which fails if phone is entered with `+91`, leading `0`, or spaces/dashes, and provides no DB RPC fallback if the Edge function is unreachable or not deployed. | Normalize phone inputs (`+91`/`0`/digits) cleanly, add rate-limited `SECURITY DEFINER` RPC `public.fn_resolve_partner_login_identifier(p_identifier TEXT)` in `039`, and update `partner-lookup-email` + `partnerSignIn()` to use resilient resolution. |
| 3 | **Truncated Auth user lookup pagination & missing metadata sync** | `supabase/functions/admin-create-partner/index.ts:276,406` | `listUsers({ page: 1, perPage: 1000 })` misses users past page 1 and fails with `createUser` email-exists errors when onboarding an existing Auth user. Also does not mirror `partner_id` in `app_metadata`. | Paginate `listUsers` until terminal page (`< perPage`), sync `app_metadata.partner_id`, and avoid plaintext password leakage. |
| 4 | **`partnerSignIn()` / `verifyPartnerSession()` destructive global `signOut()`** | `supabase-auth.ts:261,270,278,286,400` | Calling bare `signOut()` on mismatch or pending partner lookup wipes valid sessions cleanly when switching portals or leaves stale `PARTNER_SESSION_CACHE`. | Clear partner cache cleanly alongside scoped error diagnostics (`PARTNER_NOT_LINKED`, `PARTNER_PENDING`, `PARTNER_SUSPENDED`), without swallowing Supabase RLS/RPC error details. |

---

## 3. Database Schema Proposal (`039`, `040`, `041`)

All migrations reside in `supabase/migrations/portal/` and do **not** touch existing Retailer tables (`medicines`, `sales`, `purchases`, `customers`, `suppliers` stock/billing math) or rely on `036`/`037`/`038`.

### 3.1 Migration `039_editions_plans_and_partner_login_fix.sql`
1. **Master Edition & Business Type Tables (Additive + Seeded):**
   - `public.business_types` (`id`: `'retailer' | 'supplier_distributor'`, `name`, `description`, `is_active`, `sort_order`).
   - `public.product_editions` (`id`: `'rsp_medibill' | 'rsp_medibill_erp' | 'rsp_medibill_entrepreneur'`, `business_type_id`, `name`, `tagline`, `status` `'active' | 'coming_soon' | 'deprecated'`, `is_active` — `rsp_medibill_entrepreneur` strictly `is_active = false`, `status = 'coming_soon'`, `sort_order`).
   - Additive columns on `public.subscription_plans`:
     - `tier` (`'free' | 'basic' | 'standard' | 'premium' | 'enterprise'`), `product_edition_id` (`NULL` or FK -> `product_editions.id`), `max_users` (`INT`), `max_branches` (`INT`), `trial_days` (`INT`), `storage_limit_mb` (`INT`), `feature_entitlements` (`JSONB` structured flags).
   - `public.plan_feature_entitlements` (`plan_id`, `feature_key`, `enabled`, `limit_value`) for normalized backend checks.
   - `public.client_subscriptions` (`id`, `client_id`, `tenant_id`, `product_edition_id`, `plan_id`, `status` `'trial' | 'active' | 'expired' | 'suspended' | 'cancelled'`, `billing_cycle`, `start_date`, `expiry_date`, `trial_end_date`, `renewal_status`, `max_users`, `max_branches`, `storage_limit_mb`, `feature_entitlements` JSONB snapshot + live override, timestamps).
   - Additive columns on `public.clients` & `public.tenants`: `business_type_id`, `product_edition_id`, `company_pan`, `district`, `logo_url`, `subscription_status`, `subscription_expires_at`, `renewal_status`.
2. **Backend Enforcement & Anti-Tamper Guards:**
   - Trigger on `public.tenants`, `public.clients`, and `public.client_subscriptions` blocking non-admin edits to `product_edition_id`, `plan_id`, `expiry_date`, or `status`.
   - `public.fn_get_client_entitlements(p_tenant_id TEXT)`: computes live entitlement snapshot (active/expired/suspended check vs `expiry_date`, feature flags, `max_users`, `max_branches`).
   - `public.fn_assert_entitlement(p_tenant_id TEXT, p_feature_key TEXT)`: raises SQLSTATE `'42501'` if edition inactive, subscription suspended/expired, or feature disabled.
3. **Dynamic Super Admin Onboarding RPC:**
   - `public.fn_admin_create_client_with_edition(...)`:
     - Rejects non-admins and rejects any inactive/`coming_soon` edition (`rsp_medibill_entrepreneur`).
     - Rejects edition/business-type mismatch (e.g. Retailer + `rsp_medibill_erp`).
     - Atomically inserts `tenants`, `clients`, `client_subscriptions`, `client_installation_logs`, and (if `rsp_medibill_erp`) `supplier_companies` (`SUP-1001...`) + default HQ `supplier_branches` (`BR-001`) — **never storing plaintext passwords**.
4. **Partner Login Fix RPCs:**
   - `public.fn_resolve_partner_login_identifier(p_identifier TEXT)`
   - `public.fn_verify_or_link_partner_session()`

### 3.2 Migration `040_supplier_erp_schema.sql` (Company & Branch-Isolated Supplier ERP)
16 normalized/indexed tables strictly scoped by `company_id` and `branch_id`:
- `supplier_companies` (`SUP-1001...` sequence `seq_supplier_company_id`)
- `supplier_branches` (`BR-...`)
- `supplier_users` (`auth_user_id -> auth.users(id)`, role `'supplier_owner' | 'branch_manager' | 'accountant' | 'staff'`, branch binding)
- `supplier_retailer_customers` (`RC-1001...`, supports `'registered_retailer'` linked to verified `tenants.id` OR `'external_retailer'`)
- `supplier_products` (Company-wide medicine catalogue, separate from `public.medicines`)
- `supplier_batches` (Branch-level inventory: batch, expiry, qty, free_qty, purchase/selling rate, MRP, GST)
- `supplier_purchases` & `supplier_purchase_items`
- `supplier_invoice_counters` (Per company/branch/FY monotonic sequence lock table)
- `supplier_sales_invoices` & `supplier_sales_invoice_items`
- `supplier_sales_returns` & `supplier_sales_return_items`
- `supplier_payments` & `supplier_payment_allocations`
- `supplier_ledger_entries` (Customer & Vendor running ledger)
- `supplier_stock_movements` & `supplier_stock_transfers`
- `supplier_audit_logs`

**Security Helpers & RLS:**
- `public.fn_supplier_current_user()`: returns active `supplier_users` record + `company_id`, `branch_id`, `role`, `permissions`.
- `public.fn_can_access_supplier_company(p_company_id TEXT)`
- `public.fn_can_access_supplier_branch(p_company_id TEXT, p_branch_id TEXT, p_roles TEXT[])`
- Strictly **zero** `anon` grants on supplier ERP tables.

### 3.3 Migration `041_supplier_erp_rpcs.sql` (Atomic Transactions & Safe Directory Lookup)
- `fn_supplier_lookup_registered_retailer(p_query TEXT)`: Authenticated supplier users only; returns ONLY public directory identity (`tenant_id`, `shop_name`, `city`, `state`, `phone_masked`/`gst_no`) for active retailer tenants — never private invoices/stock.
- `fn_supplier_finalize_invoice(...)`: Idempotent, transaction-safe invoice finalization (advisory lock + row lock on `supplier_batches`, server-recalculated CGST/SGST vs IGST, unique invoice numbering, stock deduction, stock movement, customer ledger debit, optional initial payment & allocation, audit log, entitlement check).
- `fn_supplier_cancel_invoice(...)`: Restores batch quantities, inserts credit ledger reversal, records audit trail.
- `fn_supplier_record_payment(...)`: Allocates payment across open invoices, inserts payment + allocations + ledger credit, updates `supplier_retailer_customers.current_balance` + audit log.
- `fn_supplier_record_sales_return(...)`: Credit-note & batch restock transaction.
- `fn_supplier_record_purchase(...)`: Purchase bill & branch batch upsert + vendor ledger credit + stock movements.
- `fn_supplier_transfer_stock(...)`: Atomic inter-branch stock transfer within the same company.
- `fn_supplier_add_branch(...)` / `fn_supplier_add_staff(...)`: Backend enforcement of subscription `max_branches` and `max_users`!

---

## 4. Planned Frontend & Edge Function Implementation Order

1. **SQL Migrations (`039`, `040`, `041`)** in `supabase/migrations/portal/` (not executed remotely).
2. **Backend Services & Auth Fix:**
   - `src/lib/editions-plans.ts` (Types, defaults, compatibility map, entitlement resolver)
   - `src/lib/supabase-auth.ts`, `supabase/functions/partner-lookup-email/index.ts`, `supabase/functions/admin-create-partner/index.ts`, `supabase/functions/shop-admin-provision/index.ts`, `supabase/functions/shop-admin-login/index.ts`
   - `src/lib/admin-partner-supabase.ts`, `src/lib/tenant.ts`, `src/lib/tenant-supabase.ts`, `src/lib/auth.ts`, `src/routes/login.tsx`, `src/routes/_app.tsx`
   - `src/lib/supplier-erp-supabase.ts` & `src/lib/supplier-erp-store.ts` (Complete Supplier ERP state, GST invoice math, Supabase RPC + resilient local tenant store fallback for offline/unmigrated preview testing)
3. **Super Admin UI Updates:**
   - `src/components/admin/AddClientModal.tsx` (Dynamic Business Type -> Edition -> Plan -> Retailer/Supplier registration fields, Coming Soon badge/disabled state for `RSP MediBill Entrepreneur`)
   - `src/components/admin/SubscriptionPlansTab.tsx` (Free/Basic/Standard/Premium/Enterprise templates, Edition linking, `max_users`, `max_branches`, `trial_days`, `storage_limit_mb`, `feature_entitlements`, custom dates/renewal controls)
   - `src/components/admin/ClientsTab.tsx` (Remove hardcoded 2-tenant restriction; display Business Type, Software Edition, Subscription expiry/renewal, Supplier company lifecycle controls & branches modal)
4. **RSP MediBill ERP Supplier Portal (`/supplier/*`):**
   - `src/components/supplier/SupplierPortalLayout.tsx` + Sidebar + Header + Branch Switcher + Subscription Banner
   - 16 modular routes under `src/routes/supplier/`: `route.tsx`, `index.tsx`, `dashboard.tsx`, `customers.tsx`, `products.tsx`, `inventory.tsx`, `purchases.tsx`, `invoices.tsx`, `returns.tsx`, `payments.tsx`, `customer-ledger.tsx`, `supplier-ledger.tsx`, `branches.tsx`, `staff.tsx`, `reports.tsx`, `gst-reports.tsx`, `settings.tsx`, `audit.tsx`
   - Dedicated Printable A4 Supplier Tax Invoice & PDF/Excel Export (`src/lib/supplier-erp-print.ts`)
5. **Comprehensive Automated Test Suite + TypeScript Check + `bun run build`.**
