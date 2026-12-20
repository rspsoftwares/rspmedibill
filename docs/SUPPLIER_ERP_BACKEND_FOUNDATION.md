# Supplier ERP backend foundation

## Scope and status

Supplier-specific database objects and services must be additive. The user has explicitly selected the existing `rsp_medical_billing` Production project as the target, with a mandatory approval gate for each migration and no test records. Do not change Retailer tables, policies, functions, authentication settings, routes, or operational data. No migration or function deployment is performed until the exact change is reviewed and explicitly approved.

The repository drafts `040_supplier_erp_schema.sql`, `041_supplier_erp_rpcs.sql`, and `043_supplier_passwordless_activation.sql` are not evidence of deployment. The live project has no Supplier ERP tables or `fn_supplier_*` routines, and Supabase reports an empty migration history. Migration 043 currently alters the shared `public.clients` table; it must not be run under the Retailer-protection requirement.

## Supplier data boundary

The Supplier data model is company-scoped and branch-scoped, independent of Retailer operational tables:

- `supplier_tenants` — Supplier edition tenant/status boundary.
- `supplier_companies` — company legal/contact/tax details and subscription state.
- `supplier_branches`, `supplier_users`, `supplier_user_branch_access` — branch membership and role boundary.
- `supplier_products`, `supplier_batches` — product catalogue and batch inventory.
- `supplier_purchases`, `supplier_purchase_items`, `supplier_vendors` — procurement and vendor identity.
- `supplier_retailer_customers`, `supplier_sales_invoices`, `supplier_sales_invoice_items`, `supplier_sales_returns`, `supplier_sales_return_items` — Supplier-side retailer/customer records and sales.
- `supplier_payments`, `supplier_payment_allocations`, `supplier_ledger_entries` — payment reconciliation and customer/vendor ledger.
- `supplier_stock_transfers`, `supplier_stock_movements` — auditable branch stock movements.
- `supplier_subscriptions`, `supplier_plan_entitlements`, `supplier_company_settings`, `supplier_audit_logs` — edition state, quotas, settings, and audit.
- `supplier_provisioning_requests` — idempotency and saga recovery metadata; never stores a password or a password hash.

The shared `subscription_plans` table may be read to resolve an existing plan ID, but Supplier entitlements are snapshotted into Supplier-owned subscription rows. The plan mapping must be validated on a development project before relying on any plan columns or edition metadata. Supplier login identities use a unique internal email alias because the current Auth configuration has email auth enabled and phone auth disabled. The alias is not an email-delivery address; mobile login must resolve it in a Supplier-only server function.

## Provisioning consistency model

Supabase Auth and Postgres do not share a transaction. Provisioning therefore uses a recoverable saga:

1. An Edge Function validates the caller with Auth and confirms an active `portal_admin_users` row.
2. A service-role-only database RPC validates normalized registration fields, checks Supplier-side uniqueness, reserves a stable idempotency request, and allocates tenant/company/branch IDs.
3. The Edge Function creates a Supabase Auth user with a cryptographically generated temporary password and internal email alias. Auth metadata records the provisioning request ID; the password is not written to logs or PostgreSQL.
4. A service-role-only RPC verifies the Auth UUID and request metadata, then transactionally creates the Supplier tenant, company, primary branch, owner profile, subscription, settings, and audit event.
5. The temporary password is derived deterministically with HMAC-SHA-256 from the immutable provisioning request UUID and a dedicated 256-bit Edge Function secret. The password and its hash are never stored in PostgreSQL. This permits an authenticated Super Admin retry with the same request key to recover the exact same password after a lost response, but only while the Supplier user remains active and `must_change_password=true`.
6. Completed provisioning retries acquire a per-Auth-user advisory lock and a short database lease before touching Auth. First-password activation uses the same lock and is denied while a recovery/regeneration lease is active, preventing a retry from overwriting an already-activated permanent password. Recovered deliveries and explicit regenerations are recorded in the Supplier audit log without credential material. Explicit regeneration increments a non-secret credential version and is rejected after first-password activation.
7. Failed steps remain recoverable. Retry may reuse an Auth user only when its immutable provisioning-request metadata matches exactly; it must never adopt or overwrite an unrelated Auth account.

On first login, the Supplier-only login endpoint resolves mobile to the internal Auth alias, signs in through Supabase Auth, and returns a session plus activation-required state. RLS and the Supplier route guard must deny ordinary ERP reads/writes while `must_change_password` is true or the tenant/company is inactive. Password change and DB activation are a fail-closed saga: if one side fails, normal ERP access stays blocked and activation can be retried. No Retailer login handler is changed.

## RLS rules

- Revoke `PUBLIC` and `anon` access to every Supplier table and RPC.
- Use explicit RLS policies for company, tenant, role, and branch access. A `NULL` branch assignment must not implicitly mean every branch for non-owner users.
- Use a Supplier-owned branch membership relation for users permitted at multiple branches.
- Keep financial, inventory, ledger, audit, and transfer mutations behind narrowly granted transactional RPCs.
- Every `SECURITY DEFINER` routine fixes `search_path`, validates the authenticated/verified admin identity, checks ownership and branch membership, validates affected rows, and grants execution only to the necessary roles.
- Do not call `public.is_admin()` as a substitute for verifying the provisioning caller ID when invoking a service-role-only RPC; the Edge Function and RPC must both verify the active Super Admin row.

## Approved Production rollout gate

1. Keep this migration file as a reviewed artifact; do not submit it to Supabase until the owner explicitly approves this exact version.
2. Before approval, retain the current verified schema inventory and ensure a current Production backup/PITR recovery point is available. No test records or fixture inserts are permitted in Production.
3. After approval, apply only the exact reviewed SQL as one transaction. Do not run the repository's entire nested migration directory or drafts 040/041/043.
4. Immediately verify that every created object is Supplier-prefixed; compare Retailer table/policy/function catalogs before and after, and confirm no Retailer object changed. Check the migration result and policy grants before enabling any Supplier route.
5. Keep Auth configuration and Edge Function deployment separate. Do not change Auth settings or deploy unverified functions without explicit approval.
6. If the migration fails, rely on the connector transaction rollback and verify catalogs. If it succeeds but later issues appear, prefer a reviewed forward-fix; only use a rollback that removes the newly created Supplier-only objects if they contain no Supplier records and that rollback is separately approved.

No operational or test data will be inserted into the Production project as part of the schema migration.

## Validation, deployment, and recovery report (this session)

- No Supabase writes were performed. No SQL migration, Edge Function, Auth setting, application build/deployment, or Production operation was applied.
- The user confirmed `rsp_medical_billing` is Production; it was treated as Production throughout.
- Focused tests run after the Supplier onboarding changes: `node --test tests/supplier-erp-and-editions.test.cjs tests/superadmin-redesign-and-wizard.test.cjs` — **19/19 passed**.
- Production build previously run: `npm run build` — **passed**, with existing warnings.
- Full suite previously run: `npm test` — **306 passed, 8 failed**. Failures were existing billing expiry/barcode, medicine search/navigation/sync/import, and partner live-probe assertions. Do not interpret this as a clean baseline without triage.
- TypeScript previously run: `npx tsc --noEmit` — **failed** on existing unrelated invoice-share/templates, vision server functions, settings, and invoice token route diagnostics; no diagnostics in the two edited Supplier files.
- `npm ci` is blocked by the out-of-sync package lock. Checks used a no-lockfile install (`npm install --no-save --package-lock=false --ignore-scripts`); npm reported 26 vulnerabilities.
- No Production change has been made. Any deployment must first confirm a current backup/PITR point and use the exact approved migration and function versions. If a migration fails, verify transactional rollback and catalog state. After success, prefer a reviewed forward-fix; drop only newly created Supplier-only objects if no Supplier records exist and a separate rollback is approved. Never run a destructive down migration against live Supplier or Retailer data.

## Current review blockers

- The new `053_supplier_erp_isolated_backend.sql` is a locally prepared Supplier-only schema/RLS and onboarding RPC migration. It has not been applied or tested against Production. Authenticated clients receive read-only access; transactional ERP operations (purchases, invoice posting, payments, returns, and stock transfers) still require a follow-on RPC migration before modules can become database-authoritative.
- Local Edge Function sources now implement Supplier Super Admin provisioning, one-time temporary-password handoff, mobile/password login, and mandatory first-password change. The functions have not been deployed. The Supplier wizard now calls the new provisioning function and no longer writes Supplier registrations to shared `clients` or `tenants` tables.
- Migrations 040/041 have not been proven against Production; 040 depends on edition objects that the live catalog does not currently contain. Migration 041's retailer-directory projection references fields not present in the live `clients` table.
- Migration 043 alters `public.clients` and implements a different passwordless-owner-chosen-password flow than the requested temporary-password workflow.
- The Supplier wizard is wired to the Supplier-only provisioning endpoint, keeps the idempotency request key for retries, and displays/copies the returned credential from component state only.
- Supplier screens still use localStorage as their effective operational store. A backend foundation alone does not make purchases, invoices, payments, or ledgers authoritative until each screen is migrated to database services and transactional RPCs.

## Temporary-password response-loss recovery update

The local draft derives the request's 24-character temporary password from `SUPPLIER_TEMP_PASSWORD_HMAC_KEY` (exactly 32 random bytes, hex-encoded), the immutable request UUID, and a non-secret credential version using HMAC-SHA-256. The derived password is never written to SQL, logs, or browser storage. An authorized Super Admin retry using the same request key and version can recover the same password only while the Supplier Auth identity remains bound to that request and its Supplier user is active with `must_change_password=true`. An explicit Regenerate action increments the request version, invalidates the previous temporary password, and is allowed only while first-password change is pending. Recovery and regeneration attempts are audit logged without credential material. The SQL draft serializes activation and recovery/regeneration through a per-user advisory lock plus a short-lived provisioning lease.

The same version's password may be returned again to the authorized Super Admin for the same request if the original HTTP response was lost; this is an intentional recovery replay exception to the initial handoff. The explicit regeneration action produces a different request-bound temporary password. The UI retains the current password only in component memory; it stores registration draft data and the non-secret request UUID until the Super Admin closes the success screen. This updated migration/function version still requires runtime staging validation and explicit Production approval; it remains unapplied and undeployed.
