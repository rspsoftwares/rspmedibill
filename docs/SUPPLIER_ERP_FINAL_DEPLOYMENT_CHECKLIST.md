# Supplier ERP Production Deployment Checklist

**Status: NOT DEPLOYED.** This is the final reviewed plan draft for `rsp_medical_billing` (`ximmktvbqsijgpawhcee`). No Production migration, Edge Function, secret, Auth setting, account, or test record has been changed. The user's latest instruction requires explicit approval of this final plan before any Production action. The earlier approval for the previous draft does not authorize this revised version.

## 1. Exact migration and shared-table impact

Migration file: `supabase/migrations/portal/053_supplier_erp_isolated_backend.sql` (95 top-level statements; locally parsed with `pglast`). The exact current SQL is this file.

It creates 27 Supplier-prefixed tables, 22 indexes, 12 Supplier-prefixed functions, RLS policies for Supplier tables, and 15 update-timestamp triggers. `supplier_provisioning_requests` includes a non-secret `temporary_credential_version` counter. The tables are:

- `supplier_tenants`, `supplier_companies`, `supplier_branches`, `supplier_users`, `supplier_user_branch_access`
- `supplier_subscriptions`, `supplier_plan_entitlements`, `supplier_company_settings`
- `supplier_provisioning_requests`, `supplier_auth_attempt_windows`
- `supplier_vendors`, `supplier_retailer_customers`, `supplier_products`, `supplier_batches`
- `supplier_purchases`, `supplier_purchase_items`, `supplier_sales_invoices`, `supplier_sales_invoice_items`
- `supplier_sales_returns`, `supplier_sales_return_items`, `supplier_payments`, `supplier_payment_allocations`
- `supplier_ledger_entries`, `supplier_stock_transfers`, `supplier_stock_transfer_items`, `supplier_stock_movements`, `supplier_audit_logs`

The functions are:

- Access helpers: `fn_supplier_erp_can_access_company`, `fn_supplier_erp_can_access_branch`, `fn_supplier_erp_is_superadmin`
- Provisioning: `fn_supplier_erp_acquire_provision_lease`, `fn_supplier_erp_release_provision_lease`, `fn_supplier_erp_reserve_provision`, `fn_supplier_erp_finalize_provision`, `fn_supplier_erp_claim_temp_credential`, `fn_supplier_erp_regenerate_temp_credential`
- Login/activation: `fn_supplier_erp_check_login_rate_limit`, `fn_supplier_erp_mark_password_changed`
- Timestamp helper: `fn_supplier_erp_touch_updated_at`

The recovery fix adds the non-secret `temporary_credential_version` integer to `supplier_provisioning_requests`, changes the bodies/signatures of three draft functions, and adds one function:

1. `fn_supplier_erp_acquire_provision_lease` uses a per-Auth-user advisory lock and permits a completed request to acquire a short lease only while its active Supplier user still has `must_change_password=true`.
2. `fn_supplier_erp_claim_temp_credential` accepts a regeneration flag and records initial claim/recovery under the valid lease and forced-first-password state; recovery audit entries contain no credential material.
3. `fn_supplier_erp_mark_password_changed` takes the same advisory lock and refuses activation while a recovery/regeneration lease is active, so an activated permanent password cannot be overwritten.
4. New `fn_supplier_erp_regenerate_temp_credential` increments the request-bound password version and audit-logs an explicit Super Admin regeneration only while the Supplier is active and still required to change the temporary password.

**Shared-table impact:** no shared Retailer table, function, policy, or data is altered. The migration contains no reference to `public.clients`, `public.tenants`, or the existing `public.suppliers` table. It reads `public.portal_admin_users` for active Super Admin checks and `auth.users` to bind the newly created Supplier Auth identity; it does not alter either table. Supplier Auth identities are created/updated only for the request-bound internal alias. Auth provider configuration is not changed.

Migration RLS is read-only for authenticated ERP clients. Supplier inventory, purchase, invoice, payment, return, and transfer mutation RPCs are still not implemented; this migration alone does not make operational modules database-authoritative.

## 2. Edge Functions and secrets

| Function | Gateway JWT | Required values |
|---|---|---|
| `supplier-erp-provision` | `verify_jwt = true`; function also verifies the active Super Admin | Supabase-provided `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`; new secret `SUPPLIER_TEMP_PASSWORD_HMAC_KEY` |
| `supplier-erp-login` | `verify_jwt = false` because it authenticates mobile/password internally and validates the forced-password-change bearer token itself | Supabase-provided `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` |

`SUPPLIER_TEMP_PASSWORD_HMAC_KEY` must be 32 cryptographically random bytes encoded as exactly 64 hex characters. Store it only in Supabase Edge Function Secrets; never put its value in Git, browser code, chat, or logs. The service-role key must remain a Supabase-managed secret and must never be returned to clients. No secret has been generated or installed by this change.

The functions depend on migration 053 and must be deployed only after that migration succeeds. The local `supabase/config.toml` records the JWT settings above; deploy with those exact settings and verify the remote function metadata afterwards.

## 3. Deployment readiness

**Not yet fully Production-ready.** Both sources bundle successfully with esbuild and the frontend build passes, but neither Edge Function has been integration-tested against the new schema on a disposable database. The SQL has been parsed, not executed. Do not treat these structural checks as runtime verification.

Before Production authorization, finish staging-equivalent validation for the exact SQL/function pair, including provision retry after a simulated lost response, completed first-password state rejecting recovery, rate limiting, and failed Auth/DB saga paths. Do not use Production records for tests. If that validation environment is unavailable, explicitly record that limitation and do not claim runtime verification.

## 4. Frontend files that must be merged and deployed

- `src/components/admin/SupplierRegistrationWizard.tsx` — Supplier-only provisioning, non-secret durable request UUID, one-time password display/copy, lost-response recovery, and explicit temporary-password regeneration.
- `src/lib/supplier-erp-onboarding.ts` — Supplier provisioning invocation and response typing.
- `src/lib/supplier-erp-supabase.ts` — Supplier-specific owner mobile/email mapping.
- `src/routes/supplier/login.tsx` — Supplier-only mobile/password sign-in and mandatory first-password change.
- `src/routes/supplier/route.tsx` — Supplier edition guard and public login-route exemption.
- `src/routeTree.gen.ts` — generated `/supplier/login` route registration.

`src/routes/login.tsx` is intentionally unchanged. Merge/deploy only through the current PR branch after approval; do not merge as part of this checklist.

## 5. Password lifecycle verification

- **Generation:** 24-character password derived using HMAC-SHA-256 from the immutable provisioning request UUID, its non-secret credential version, and the 256-bit HMAC secret. The character construction guarantees uppercase, lowercase, digit, and symbol classes. The password is not written to PostgreSQL, logs, or browser storage; Supabase Auth retains only its normal password verifier.
- **Initial display:** only the authenticated Super Admin provisioning response returns it; the wizard keeps it in component memory and presents copy controls. It is not stored in local/session storage.
- **Lost-response recovery:** the wizard stores only registration draft fields and the non-secret idempotency UUID locally. Retrying with the same request UUID and current version derives the same password. Recovery requires the same active Super Admin, immutable request binding, valid lease, active Supplier user, and `must_change_password=true`. Recovery is audit logged. This is an explicit replay exception needed for response-loss recovery; once first-password activation succeeds, the endpoint will not reissue it. A reset of the draft intentionally removes the recovery UUID.
- **Explicit regeneration:** the success screen offers a Super Admin-only regeneration button. It increments the request's credential version, derives a different password, updates the Auth password, invalidates the previous temporary password, and records the regeneration in `supplier_audit_logs`. Regeneration is rejected once `must_change_password=false`.
- **First login:** Supplier login resolves mobile only against Supplier records, checks active Supplier user/company/tenant and ERP edition, then calls Supabase Auth. `must_change_password` gates ERP access. The new password must be at least 10 characters and include uppercase, lowercase, digit, and symbol. Auth password update and DB activation fail closed; RLS continues denying access until activation completes.
- **Required validation before rollout:** verify initial issuance, same-key response-loss recovery, no recovery after permanent-password activation, wrong-password/unknown-mobile behavior, Supplier-only rate limiting, and first login/change with a disposable Supplier record outside Production. Remove the test record only in that non-Production environment.

## 6. Retailer isolation confirmation

The current diff does not change Retailer login/auth routes, Retailer allowlists, Retailer policies, shared clients/tenant tables, billing, inventory, or workflows. Migration 053 uses only new `supplier_*` tables/functions/policies/triggers plus read-only references to existing Super Admin and Auth identity tables. Existing Retailer authentication and database workflows remain unchanged.

## 7. Production order and rollback plan

Preflight: final approval of this exact plan/version; confirm a current backup/PITR recovery point; record read-only before-state inventories for migrations, Edge Functions, Supplier-prefixed objects, and Retailer table/policy/function catalogs. Do not insert test rows.

1. **Apply migration 053 transactionally.** Verify migration history, every expected Supplier object, RLS/grants, and unchanged Retailer catalogs. On failure, verify transaction rollback and catalog state. After success, prefer a forward fix. Do not drop tables if any Supplier data exists. A rollback migration that removes the newly created Supplier-only objects is permitted only if no Supplier records exist, after a backup, and with separate explicit approval; leave the existing `public.suppliers` untouched.
2. **Set the HMAC secret, then deploy `supplier-erp-provision` and `supplier-erp-login` with the JWT settings in section 2.** Verify both are active and their remote JWT flags match. If deployment fails, correct/roll back the function version; do not remove the secret until provisioning has been disabled and any in-progress recoveries are resolved. If an endpoint is unsafe, disable/remove it and keep the schema inert while the frontend is rolled back.
3. **Merge and deploy the six frontend files last.** Verify `/supplier/login`, Super Admin provisioning, recovery, and forced first-password change. If frontend behavior fails, roll back to the previous Vercel deployment/revert the frontend commit first; keep the database and functions inert until the frontend is back on a compatible version.
4. **Auth settings:** no Auth configuration change is planned; therefore no Auth-setting rollback is required. Never enable phone Auth as part of this rollout.
5. **Final cleanup:** after frontend rollback or function shutdown, remove only the new HMAC secret if no active forced-password recovery needs it. Do not delete Supplier tables/functions containing live data; use a reviewed forward-fix or separately approved data-preserving rollback.

No part of this checklist is authorization to execute Production changes. The exact revised plan must be explicitly approved before step 1.

## Staging environment assessment and actual test evidence

A Supabase staging target is **not available in this workspace**: the Production project has no branches; local `docker`, `podman`, `supabase`, `psql`, `postgres`, `initdb`, and `deno` executables are absent. I did not restore or reuse another project, create a project/branch, install a secret, or make any Supabase write. Production's read-only migration/function inventories still show no applied migrations and no Supplier Edge Functions.

I ran an isolated PostgreSQL-WASM (PGlite) runtime harness with only local stub `auth.users`, `auth.uid()`, and `portal_admin_users` objects. This is useful SQL runtime evidence, **not** a Supabase staging environment and not Edge Function/Auth integration.

| Requested validation | Actual result |
|---|---|
| Apply migration 053 | Passed in ephemeral PGlite only; 98-statement SQL migration ran successfully. Not applied to Supabase. |
| Provision/finalize database flow | Passed in PGlite using local fixtures and RPC calls. No Supabase Auth service or Edge Function was invoked. |
| Duplicate prevention | Passed at Supplier provisioning RPC: duplicate mobile rejected. |
| Lost-response recovery | Passed at SQL claim/lease level; HMAC helper unit test confirms same request/version re-derives same 24-character password. Full Edge retry not tested. |
| Password regeneration | Passed at SQL version/RPC level: explicit regeneration advanced the version, created an audit event, and new version derives a different password. Auth password update/UI-to-Edge path not tested. |
| First-password activation | Passed at SQL RPC level; post-activation lease acquisition (recovery/regeneration) was denied. Supabase Auth password update + Edge flow not tested. |
| Unauthorized access | Passed local DB checks: non-Super-Admin reserve rejected, `anon` table SELECT denied, and `authenticated` without a JWT saw zero rows under RLS. Invalid JWT/Edge gateway behavior not tested. |
| Supplier vs Retailer login | No live Auth integration test. Source checks/build passed; `src/routes/login.tsx` is unchanged. |
| Retailer/shared workflow isolation | Static diff/catalog review passed: no Retailer auth source change; migration references no `public.clients`, `public.tenants`, or existing `public.suppliers`; no shared table/policy/function modification is present. This is not a runtime Retailer regression test. |

Additional local validation: `node --test tests/supplier-erp-and-editions.test.cjs tests/superadmin-redesign-and-wizard.test.cjs` — 20/20 passed; `npm run build` passed with existing warnings; both Edge Function sources bundled with esbuild; `pglast` parsed 98 SQL statements; `git diff --check` passed. No staging secret was generated/configured. No Production record, migration, function, Auth setting, or frontend deployment was changed.

## Production commands for review only — DO NOT RUN until final approval

Because this repository stores migration files in a legacy nested layout and the Supabase migration history is empty, do **not** run a blanket `supabase db push` over the repository. After approval, apply only the exact reviewed file using the Supabase migration tool/API:

```text
create_migration(
  project_ref = "ximmktvbqsijgpawhcee",
  name = "supplier_erp_isolated_backend_053",
  query = <exact contents of supabase/migrations/portal/053_supplier_erp_isolated_backend.sql>
)
```

Then, only after migration success and a separate final approval, generate the Production secret securely in a controlled shell and install it without displaying or committing the value:

```bash
export SUPPLIER_TEMP_PASSWORD_HMAC_KEY="$(openssl rand -hex 32)"
test "${#SUPPLIER_TEMP_PASSWORD_HMAC_KEY}" -eq 64
supabase secrets set SUPPLIER_TEMP_PASSWORD_HMAC_KEY="$SUPPLIER_TEMP_PASSWORD_HMAC_KEY" --project-ref ximmktvbqsijgpawhcee
unset SUPPLIER_TEMP_PASSWORD_HMAC_KEY
```

Supabase injects `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`; do not set or expose the service-role key manually. Deploy only after both migration and secret are verified:

```bash
supabase functions deploy supplier-erp-provision --project-ref ximmktvbqsijgpawhcee
supabase functions deploy supplier-erp-login --project-ref ximmktvbqsijgpawhcee --no-verify-jwt
```

The JWT configuration must match `supabase/config.toml`: provision verifies JWT; login does not at the gateway but validates credentials/rate limiting internally. Verify deployed function statuses/JWT flags and secret name through Supabase metadata without retrieving secret values. Only after that and separate merge/deployment approval should PR #1 be merged and the configured Vercel production workflow run; no frontend deployment command is assumed here.

These are review commands, not authorization. The current approval gate remains closed: do not apply the migration, create/install the Production secret, deploy functions, merge the PR, or deploy frontend until the user explicitly approves the final plan.
