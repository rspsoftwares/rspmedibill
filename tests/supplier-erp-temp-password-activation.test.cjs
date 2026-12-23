const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

function readRel(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

test("1. Edge Function shop-admin-provision supports Supplier ERP reset_password & provisioning without 404 on unprovisioned supplier", () => {
  const provSrc = readRel("supabase/functions/shop-admin-provision/index.ts");
  assert.ok(provSrc.includes("product_edition_id"));
  assert.ok(provSrc.includes("business_type_id"));
  assert.ok(provSrc.includes("supplier_owner"));
  assert.ok(provSrc.includes("pending_first_login"));
  assert.ok(!provSrc.includes("Cannot reset password: Shop Admin for tenant"), "Should fall through to provision unprovisioned supplier/shop admins on reset_password");
});

test("2. shop-admin-change-password clears must_change_password and calls fn_complete_first_login_activation", () => {
  const chgSrc = readRel("supabase/functions/shop-admin-change-password/index.ts");
  assert.ok(chgSrc.includes("must_change_password: false"));
  assert.ok(chgSrc.includes("fn_complete_first_login_activation"));

  const sql053 = readRel("supabase/migrations/portal/053_supplier_erp_temp_password_activation.sql");
  const sql053Norm = sql053.replace(/\s+/g, " ");
  assert.ok(sql053.includes("CREATE OR REPLACE FUNCTION public.fn_complete_first_login_activation"));
  assert.ok(sql053Norm.includes("REVOKE ALL ON FUNCTION public.fn_complete_first_login_activation(TEXT, UUID, TEXT) FROM PUBLIC, anon, authenticated;"));
  assert.ok(sql053Norm.includes("GRANT EXECUTE ON FUNCTION public.fn_complete_first_login_activation(TEXT, UUID, TEXT) TO service_role;"));
  assert.ok(!sql053.includes("auth.uid() = v_uid"), "Activation RPC must only allow service_role");
  assert.ok(!sql053.includes("UPDATE public.profiles p SET product_edition_id"), "Must not deactivate existing Supplier profiles in migration");
  assert.ok(sql053.includes("NOTIFY pgrst, 'reload schema';"));
});

test("3. shop-auth-supabase extracts real Edge Function JSON error instead of hiding behind non-2xx message", () => {
  const svcSrc = readRel("src/lib/shop-auth-supabase.ts");
  assert.ok(svcSrc.includes("extractEdgeFunctionError"));
  assert.ok(svcSrc.includes("error?.context"));
});

test("4. Dedicated supplier-auth-provision, SupplierRegistrationWizard, ClientsTab, login.tsx, and supplier/route.tsx enforce temp-password first-login & /supplier/dashboard routing", () => {
  const supEdge = readRel("supabase/functions/supplier-auth-provision/index.ts");
  assert.ok(supEdge.includes("supplier_distributor"));
  assert.ok(supEdge.includes("rsp_medibill_erp"));
  assert.ok(supEdge.includes("generateTemporaryPassword"));
  assert.ok(supEdge.includes('supabaseAdmin.schema("public")'));
  assert.ok(supEdge.includes("must_change_password: true"));

  const supSvc = readRel("src/lib/supplier-auth-supabase.ts");
  assert.ok(supSvc.includes("sb_provisionSupplierAuth"));
  assert.ok(supSvc.includes("supplier-auth-provision"));

  const wizard = readRel("src/components/admin/SupplierRegistrationWizard.tsx");
  assert.ok(wizard.includes("sb_provisionSupplierAuth"));
  assert.ok(wizard.includes("Pending First Login"));
  assert.ok(wizard.includes("Copy Credentials"));
  assert.ok(wizard.includes("Retry Auth Provisioning"));

  const clientsTab = readRel("src/components/admin/ClientsTab.tsx");
  assert.ok(clientsTab.includes("SHOP / COMPANY NAME"));
  assert.ok(clientsTab.includes("sb_adminResetShopAdminPassword"));

  const loginSrc = readRel("src/routes/login.tsx");
  assert.ok(loginSrc.includes("must_change_password"));
  assert.ok(loginSrc.includes("/supplier/dashboard"));

  const supplierRoute = readRel("src/routes/supplier/route.tsx");
  assert.ok(supplierRoute.includes("must_change_password"));
  assert.ok(supplierRoute.includes('edition !== "rsp_medibill_erp"'));
});

test("5. supplier-auth-provision & supplier-auth-supabase share exact request payload and credentials response contract", () => {
  const supEdge = readRel("supabase/functions/supplier-auth-provision/index.ts");
  const supSvc = readRel("src/lib/supplier-auth-supabase.ts");
  const wizard = readRel("src/components/admin/SupplierRegistrationWizard.tsx");

  const reqFields = ["client_id", "tenant_id", "company_name", "admin_name", "email", "phone"];
  for (const field of reqFields) {
    assert.ok(supEdge.includes(`body.${field}`), `Edge Function must read body.${field}`);
    assert.ok(supSvc.includes(`${field}: params.${field}`), `Frontend service must send ${field}`);
    assert.ok(wizard.includes(`${field}:`), `Wizard must pass ${field}`);
  }

  const credFields = [
    "tenant_id",
    "company_id",
    "shop_name",
    "admin_name",
    "phone",
    "internal_email",
    "temp_password",
    "must_change_password",
  ];
  for (const field of credFields) {
    assert.ok(supEdge.includes(`${field}:`) || supEdge.includes(`${field},`), `Edge Function credentials must include ${field}`);
    assert.ok(supSvc.includes(`${field}:`), `Frontend SupplierAuthProvisionResult.credentials must include ${field}`);
  }
});

test("6. supplier-auth-provision enforces Super Admin schema (portal_admin_users), missing-field validation, duplicate guard, profile rollback, and public schema with safe tenant creation", () => {
  const supEdge = readRel("supabase/functions/supplier-auth-provision/index.ts");

  // Super Admin verification uses portal_admin_users(user_id, is_active)
  assert.ok(supEdge.includes('.from("portal_admin_users")'));
  assert.ok(supEdge.includes('.eq("user_id", caller.id)'));
  assert.ok(supEdge.includes('.eq("is_active", true)'));

  // Missing fields & 10-digit phone validation return 400
  assert.ok(supEdge.includes("client_id, tenant_id, company_name, admin_name, email and phone are required."));
  assert.ok(supEdge.includes("Phone number must contain 10 digits."));
  assert.ok(supEdge.includes('.select("id, tenant_id, shop_name, owner_name, business_type, account_status, email, phone")'));
  assert.ok(supEdge.includes("isSupplierTenantProvisioningEligible(client.account_status)"));
  assert.ok(supEdge.includes("Inactive Supplier accounts cannot be provisioned."));

  // Duplicate provisioning returns 409 without creating duplicate clients
  assert.ok(supEdge.includes("A Supplier profile already exists for this tenant, email, or phone number."));
  assert.ok(!supEdge.includes('.from("clients").insert('), "Must reuse existing client without inserting duplicate client");

  // Tenant and Supplier record are created atomically without changing clients.tenant_id.
  const mappingSql = readRel("supabase/migrations/portal/054_supplier_separate_tenant_mapping.sql");
  assert.ok(supEdge.includes('"fn_provision_supplier_tenant_mapping"'));
  assert.ok(mappingSql.includes("INSERT INTO public.tenants"));
  assert.ok(mappingSql.includes("INSERT INTO public.supplier_companies"));
  assert.ok(mappingSql.includes("pg_advisory_xact_lock"));
  assert.ok(!mappingSql.includes("UPDATE public.clients\n  SET tenant_id"));

  // Failed profile insert rolls back created Auth user
  assert.ok(supEdge.includes("await supabaseAdmin.auth.admin.deleteUser(createdAuthUserId)"));
  assert.ok(supEdge.includes("Auth account cleanup completed."));
  assert.ok(supEdge.includes("auth_cleanup_failed: Boolean(rollbackError)"));

  // Uses public schema and zero supplier_test references
  assert.ok(supEdge.includes('supabaseAdmin.schema("public")'));
  assert.ok(!supEdge.includes("supplier_test"));
});

test("7. Temporary Supplier login allows only the exact inactive pending profile and binds activation to one client", () => {
  const login = readRel("supabase/functions/shop-admin-login/index.ts");
  const changePassword = readRel("supabase/functions/shop-admin-change-password/index.ts");
  const sql = readRel("supabase/migrations/portal/053_supplier_erp_temp_password_activation.sql");
  const mappingSql = readRel("supabase/migrations/portal/054_supplier_separate_tenant_mapping.sql");

  assert.ok(login.includes('user.app_metadata?.user_type === "supplier_admin"'));
  assert.ok(login.includes("isSupplierErpTenant"));
  assert.ok(login.includes('type, app_access'));
  assert.ok(login.includes('profile.must_change_password === true'));
  assert.ok(login.includes('profile.must_change_password === false'));
  assert.ok(login.includes('tenant.activation_status === "active"'));
  assert.ok(login.includes('tenant.activation_status === "pending_first_login"'));
  assert.ok(login.includes('eq("client_id", clientId)'));
  assert.ok(changePassword.includes("p_client_id: String(metadata.client_id || \"\")"));
  assert.ok(sql.includes("p.id = p_auth_user_id"));
  assert.ok(sql.includes("c.id = p_client_id"));
  assert.ok(sql.includes("AND id = p_client_id"));
  assert.ok(!sql.includes("UPDATE public.clients\nSET activation_status = 'pending_first_login'"));
  assert.ok(!sql.includes("SET activation_status = 'pending_first_login',\n    active = false"));
  assert.ok(mappingSql.includes("sc.client_id = p_client_id"));
  assert.ok(mappingSql.includes("v_client.account_status NOT IN ('demo', 'active')"));
  assert.ok(mappingSql.includes("pg_advisory_xact_lock(hashtext('supplier_tenant_mapping:' || v_client.id))"));
  assert.ok(mappingSql.includes("sc.client_id = v_client.id"));
  assert.ok(mappingSql.includes("ON CONFLICT (company_id, branch_code) DO NOTHING"));
});

test("8. Supplier provisioning writes only Production-supported tenants, clients, and profiles columns", () => {
  const provision = readRel("supabase/functions/supplier-auth-provision/index.ts");
  const login = readRel("supabase/functions/shop-admin-login/index.ts");
  const activationSql = readRel("supabase/migrations/portal/053_supplier_erp_temp_password_activation.sql");
  const mappingSql = readRel("supabase/migrations/portal/054_supplier_separate_tenant_mapping.sql");

  const productionTenantColumns = new Set([
    "id", "name", "type", "active", "features", "admin_phone", "business_email",
    "address", "city", "state", "pincode", "gstin", "pan", "created_at",
    "updated_at", "admin_name", "admin_password", "store_key", "password_hash",
    "app_access", "activation_status",
  ]);
  const tenantPayload = mappingSql.match(/INSERT INTO public\.tenants \(([\s\S]*?)\) VALUES/);
  assert.ok(tenantPayload, "Atomic Supplier tenant insert must be present");
  const tenantPayloadKeys = tenantPayload[1].split(",").map((value) => value.trim()).filter(Boolean);
  assert.ok(tenantPayloadKeys.length > 0);
  for (const key of tenantPayloadKeys) {
    assert.ok(productionTenantColumns.has(key), `Unsupported public.tenants insert column: ${key}`);
  }

  const configuredTenantUpdate = provision.match(/\.from\("tenants"\)\s*\.update\(\{([\s\S]*?)\n\s*\}\)/);
  assert.ok(configuredTenantUpdate, "Existing Supplier tenant update must be present");
  const tenantUpdateKeys = [...configuredTenantUpdate[1].matchAll(/^\s{8}([a-z_]+):/gm)].map((match) => match[1]);
  for (const key of tenantUpdateKeys) {
    assert.ok(productionTenantColumns.has(key), `Unsupported public.tenants update column: ${key}`);
  }

  const profileInsert = provision.match(/\.from\("profiles"\)\.insert\(\{([\s\S]*?)\n\s*\}\)/);
  assert.ok(profileInsert, "Supplier profile insert must be present");
  const supportedProfileColumns = new Set([
    "id", "tenant_id", "name", "phone", "email", "role", "active",
    "must_change_password", "created_at", "updated_at",
  ]);
  const profileKeys = [...profileInsert[1].matchAll(/^\s{6}([a-z_]+):/gm)].map((match) => match[1]);
  assert.ok(profileKeys.length > 0);
  for (const key of profileKeys) {
    assert.ok(supportedProfileColumns.has(key), `Unsupported public.profiles insert column: ${key}`);
  }

  const supportedClientColumns = new Set([
    "id", "tenant_id", "shop_name", "owner_name", "business_type", "account_status", "demo_expiry_date", "phone", "email",
    "activation_status", "updated_at",
  ]);
  assert.ok(!provision.includes('.from("clients").insert('), "Supplier onboarding must reuse the existing client row");
  const clientSelects = [...provision.matchAll(/\.from\("clients"\)\s*\.select\("([^"]+)"\)/g)];
  assert.ok(clientSelects.length > 0, "Supplier client lookups must be present");
  for (const [, selectedColumns] of clientSelects) {
    for (const column of selectedColumns.split(",").map((value) => value.trim())) {
      assert.ok(supportedClientColumns.has(column), `Unsupported public.clients select column: ${column}`);
    }
  }

  assert.ok(!activationSql.includes("ADD COLUMN IF NOT EXISTS product_edition_id TEXT"));
  assert.ok(!activationSql.includes("ADD COLUMN IF NOT EXISTS business_type_id TEXT"));
  assert.ok(!activationSql.includes("ADD COLUMN IF NOT EXISTS company_id TEXT"));
  assert.ok(!login.includes("tenant.product_edition_id"));
  assert.ok(!login.includes("tenant.business_type_id"));
  assert.ok(login.includes('user.app_metadata?.product_edition === "rsp_medibill_erp"'));
  assert.ok(mappingSql.includes("sc.client_id = p_client_id"));
  assert.ok(mappingSql.includes("c.account_status = 'demo'"));
  assert.ok(mappingSql.includes("COALESCE(c.demo_expiry_date, cs.expiry_date::DATE) > CURRENT_DATE"));
});

test("Supplier login regression: ERP access comes from tenant type and app_access", () => {
  const login = fs.readFileSync(
    path.resolve(__dirname, "../supabase/functions/shop-admin-login/index.ts"),
    "utf8",
  );
  assert.match(login, /\.from\("tenants"\)[\s\S]*?\.select\("id, name, type, app_access, admin_name, admin_phone, active, activation_status"\)/);
  assert.match(login, /tenant\.type === "Supplier"/);
  assert.match(login, /tenant\.app_access\?\.includes\("supplier_erp"\) === true/);
  assert.match(login, /user\.app_metadata\?\.user_type === "supplier_admin"/);
  assert.match(login, /tenant\.activation_status === "pending_first_login"[\s\S]*?profile\.active === false/);
  assert.doesNotMatch(login, /tenant\.(?:business_type_id|product_edition_id)/);
});

test("Production client column audit: all Supplier and Shop Admin auth references are migration-backed", () => {
  const edgePaths = [
    "supabase/functions/supplier-auth-provision/index.ts",
    "supabase/functions/shop-admin-login/index.ts",
    "supabase/functions/shop-admin-provision/index.ts",
    "supabase/functions/shop-user-login/index.ts",
    "supabase/functions/shop-admin-change-password/index.ts",
  ];
  const supportedClientColumns = new Set([
    "id", "tenant_id", "shop_name", "owner_name", "phone", "email",
    "business_type", "account_status", "demo_expiry_date", "activation_status", "updated_at",
  ]);

  for (const edgePath of edgePaths) {
    const source = readRel(edgePath);
    const selects = [...source.matchAll(/\.from\("clients"\)\s*\.select\("([^"]+)"\)/g)];
    for (const [, columns] of selects) {
      for (const column of columns.split(",").map((value) => value.trim())) {
        assert.ok(supportedClientColumns.has(column), `${edgePath} selects unsupported public.clients.${column}`);
      }
    }

    const updates = [...source.matchAll(/\.from\("clients"\)\s*\.update\(\{([\s\S]*?)\}\)/g)];
    for (const [, payload] of updates) {
      const keys = [...payload.matchAll(/^\s*([a-z_]+):/gm)].map((match) => match[1]);
      for (const column of keys) {
        assert.ok(supportedClientColumns.has(column), `${edgePath} updates unsupported public.clients.${column}`);
      }
    }
  }

  const supplierProvision = readRel("supabase/functions/supplier-auth-provision/index.ts");
  assert.ok(!supplierProvision.includes('.from("clients").insert('), "Existing client CL1023 must be reused");
  assert.match(supplierProvision, /\.from\("clients"\)[\s\S]*?\.eq\("id", clientId\)/);
  assert.ok(supplierProvision.includes("fn_provision_supplier_tenant_mapping"));
  assert.ok(!supplierProvision.includes('.from("clients").update('));
});

test("Supplier demo and active accounts provision; inactive accounts block; demo expiry blocks login", async () => {
  const { isSupplierTenantProvisioningEligible, isSupplierLoginEligible } = await import(
    "../supabase/functions/_shared/supplier-tenant-eligibility.ts"
  );
  const cases = [
    ["CL1023", "T077391", "demo", true],
    ["CL1020", "T435208", "demo", true],
    ["CL1019", "T260957", "demo", true],
    ["CL1018", "T483560", "active", true],
    ["CL1015", "T046745", "demo", true],
    ["CL1024", "T004242", "inactive", false],
  ];

  for (const [clientId, tenantId, accountStatus, expected] of cases) {
    assert.equal(
      isSupplierTenantProvisioningEligible(accountStatus),
      expected,
      `${clientId}/${tenantId} eligibility must depend on account_status`,
    );
  }
  assert.equal(isSupplierTenantProvisioningEligible("active"), true);
  assert.equal(isSupplierTenantProvisioningEligible("demo"), true);
  assert.equal(isSupplierTenantProvisioningEligible("inactive"), false);
  assert.equal(isSupplierTenantProvisioningEligible(undefined), false);
  assert.equal(isSupplierLoginEligible("active", null), true);
  assert.equal(isSupplierLoginEligible("demo", "2099-01-01"), true);
  assert.equal(isSupplierLoginEligible("demo", "2020-01-01"), false);
  assert.equal(isSupplierLoginEligible("inactive", "2099-01-01"), false);

  const source = readRel("supabase/functions/supplier-auth-provision/index.ts");
  const clientLookupIndex = source.indexOf('.from("clients")');
  const eligibilityIndex = source.indexOf("isSupplierTenantProvisioningEligible(client.account_status)");
  const tenantLookupIndex = source.indexOf('.from("tenants")');
  const authCreationIndex = source.indexOf("supabaseAdmin.auth.admin.createUser");
  const profileCreationIndex = source.indexOf('.from("profiles").insert(');
  assert.ok(clientLookupIndex >= 0 && clientLookupIndex < eligibilityIndex);
  assert.ok(eligibilityIndex < tenantLookupIndex, "Eligibility must be checked before tenant lookup/creation");
  assert.ok(eligibilityIndex < authCreationIndex, "Eligibility must be checked before Auth creation");
  assert.ok(eligibilityIndex < profileCreationIndex, "Eligibility must be checked before Admin profile creation");
  assert.doesNotMatch(source, /isSupplierTenantProvisioningEligible\([^)]*activation_status/);
  assert.doesNotMatch(source, /isSupplierTenantProvisioningEligible\([^)]*installation_status/);

  const login = readRel("supabase/functions/shop-admin-login/index.ts");
  assert.ok(login.includes("isSupplierLoginEligible(supplierAccountStatus, supplierDemoExpiry)"));
  assert.ok(!login.includes("demoEntitlementsValid"));
  assert.ok(login.includes('.eq("client_id", clientId)'));
  assert.ok(login.includes('.eq("tenant_id", tenant.id)'));

  const wizard = readRel("src/components/admin/SupplierRegistrationWizard.tsx");
  assert.ok(wizard.includes('trial_days: form.accountStatus === "active" ? 0 : form.trialDays'));
  assert.ok(wizard.includes("resolvedSupplierId = provRes.credentials.company_id || supplierId"));
  const layout = readRel("src/components/supplier/SupplierPortalLayout.tsx");
  assert.ok(layout.includes("state.entitlements.featureEntitlements[item.entitlement]"));
  assert.ok(layout.includes("supplierAccessWritable"));
});

test("Forward RPC migration preserves Retailer and Supplier onboarding on Production tenant columns", () => {
  const sql = readRel("supabase/migrations/portal/055_fn_admin_create_client_production_schema.sql");
  const source039 = readRel("supabase/migrations/portal/039_editions_plans_and_partner_login_fix.sql");
  const mapping054 = readRel("supabase/migrations/portal/054_supplier_separate_tenant_mapping.sql");
  const rpc = sql.match(/CREATE OR REPLACE FUNCTION public\.fn_admin_create_client_with_edition\(([\s\S]*?)\n\)\nRETURNS JSONB/);
  assert.ok(rpc, "Forward migration must replace the existing RPC");
  assert.equal((rpc[1].match(/\bp_[a-z_]+\s+/g) || []).length, 26, "Function arguments/signature must remain compatible");
  assert.ok(sql.includes("'client_id', v_client_id"));
  assert.ok(sql.includes("'tenant_id', v_clean_tenant_id"));
  assert.ok(sql.includes("'company_id', v_company_id"));
  assert.ok(sql.includes("GRANT EXECUTE ON FUNCTION public.fn_admin_create_client_with_edition("));
  assert.ok(sql.includes(") TO authenticated, service_role;"));
  assert.ok(sql.includes("IF NOT (public.is_admin() OR auth.role() = 'service_role')"));

  const tenantInsert = sql.match(/INSERT INTO public\.tenants \(([\s\S]*?)\) VALUES \(([\s\S]*?)\);/);
  assert.ok(tenantInsert);
  assert.doesNotMatch(tenantInsert[1], /business_type_id|product_edition_id/);
  assert.doesNotMatch(tenantInsert[2], /,\s*v_clean_bt\s*,\s*v_clean_edition/);
  assert.match(tenantInsert[1], /app_access/);
  assert.match(tenantInsert[2], /supplier_erp/);

  assert.match(sql, /IF EXISTS \(SELECT 1 FROM public\.clients WHERE phone = v_clean_phone\)/);
  assert.match(sql, /IF EXISTS \(SELECT 1 FROM public\.tenants WHERE id = v_clean_tenant_id\)/);
  assert.match(sql, /pg_advisory_xact_lock\(hashtext\('admin_create_edition_client_' \|\| v_clean_phone\)\)/);
  assert.doesNotMatch(sql, /UPDATE public\.clients[\s\S]*?SET[\s\S]*?tenant_id\s*=/i);
  assert.match(sql, /WHEN v_clean_edition = 'rsp_medibill_erp' THEN ARRAY\['supplier_erp'\]/);
  assert.match(sql, /WHEN v_clean_edition = 'rsp_medibill_erp' THEN 'pending_first_login'/);
  assert.match(sql, /INSERT INTO public\.supplier_companies/);
  assert.match(mapping054, /WHERE sc\.client_id = v_client\.id/);
  assert.match(mapping054, /IF v_direct_supplier THEN/);
  assert.match(source039.match(/INSERT INTO public\.tenants \(([\s\S]*?)\) VALUES/)[1], /business_type_id|product_edition_id/);
});
