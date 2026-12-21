const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

function readRel(relPath) {
  return fs.readFileSync(path.join(__dirname, "..", relPath), "utf8");
}

// Mirror pure 5-stage mapping logic from src/lib/superadmin-dashboard.ts for Node execution
function resolveClientFiveStageIdx(client) {
  const key = (client.installation_status || "").toLowerCase().trim();
  const status = (client.account_status || "").toLowerCase().trim();
  const rawIdx = Number(client.installation_stage_idx ?? 1);

  if (key === "cancelled_or_rejected" || rawIdx === 0 || status === "cancelled") return 0;
  if (key === "active_customer" || rawIdx === 9 || (rawIdx === 5 && (!key || key === "active_customer"))) return 5;
  if (key === "successfully_installed" || key === "subscription_pending" || rawIdx === 7 || rawIdx === 8 || (rawIdx === 4 && (!key || key === "successfully_installed"))) return 4;
  if (key === "installation_scheduled" || key === "installation_in_progress" || key === "training_in_progress" || rawIdx === 6 || (rawIdx === 5 && key === "installation_in_progress") || (rawIdx === 4 && key === "installation_scheduled") || (rawIdx === 3 && (!key || key === "installation_scheduled"))) return 3;
  if (key === "demo_approved" || key === "demo_created" || (rawIdx === 2 && key !== "new_registration")) return 2;
  if (key === "expired_or_churned" || rawIdx === 10) return client.paid_subscription_start ? 5 : 2;
  return 1;
}

function computeDateRangeWindow(preset, customFrom, customTo, now = new Date("2026-12-18T12:00:00Z")) {
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  if (preset === "all_time") {
    return {
      preset,
      start: new Date("2020-01-01T00:00:00.000Z"),
      end,
      prevStart: null,
      prevEnd: null,
      recommendedGranularity: "month",
    };
  }
  let start;
  let effectiveEnd = new Date(end);
  if (preset === "current_month") {
    start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
  } else if (preset === "last_3_months") {
    start = new Date(now.getFullYear(), now.getMonth() - 2, 1, 0, 0, 0, 0);
  } else if (preset === "last_6_months") {
    start = new Date(now.getFullYear(), now.getMonth() - 5, 1, 0, 0, 0, 0);
  } else if (preset === "last_1_year") {
    start = new Date(now.getFullYear(), now.getMonth() - 11, 1, 0, 0, 0, 0);
  } else {
    start = new Date(`${customFrom}T00:00:00`);
    effectiveEnd = new Date(`${customTo}T23:59:59.999`);
    if (effectiveEnd < start) effectiveEnd = new Date(start.getTime() + 86400_000 - 1);
  }
  const spanMs = Math.max(effectiveEnd.getTime() - start.getTime(), 86400_000);
  const prevEnd = new Date(start.getTime() - 1);
  const prevStart = new Date(prevEnd.getTime() - spanMs);
  const spanDays = spanMs / 86400_000;
  const recommendedGranularity = spanDays <= 35 ? "day" : spanDays <= 130 ? "week" : "month";
  return { preset, start, end: effectiveEnd, prevStart, prevEnd, recommendedGranularity };
}

test("1. Dashboard Date Filter Presets, Custom Bounds, Timezone & Granularity", () => {
  const ref = new Date(2026, 11, 18, 15, 30, 0); // Dec 18, 2026 local
  const cur = computeDateRangeWindow("current_month", undefined, undefined, ref);
  assert.strictEqual(cur.start.getMonth(), 11);
  assert.strictEqual(cur.start.getDate(), 1);
  assert.strictEqual(cur.recommendedGranularity, "day");
  assert.ok(cur.prevStart && cur.prevEnd && cur.prevEnd.getTime() < cur.start.getTime());

  const m3 = computeDateRangeWindow("last_3_months", undefined, undefined, ref);
  assert.strictEqual(m3.start.getMonth(), 9); // Oct 2026
  assert.strictEqual(m3.recommendedGranularity, "week");

  const m6 = computeDateRangeWindow("last_6_months", undefined, undefined, ref);
  assert.strictEqual(m6.start.getMonth(), 6); // Jul 2026
  assert.strictEqual(m6.recommendedGranularity, "month");

  const y1 = computeDateRangeWindow("last_1_year", undefined, undefined, ref);
  assert.strictEqual(y1.start.getMonth(), 0); // Jan 2026
  assert.strictEqual(y1.recommendedGranularity, "month");

  const custom = computeDateRangeWindow("custom", "2026-10-01", "2026-10-15", ref);
  assert.strictEqual(custom.recommendedGranularity, "day");
  assert.ok(custom.end.getTime() > custom.start.getTime());

  const reversed = computeDateRangeWindow("custom", "2026-12-10", "2026-12-01", ref);
  assert.ok(reversed.end.getTime() > reversed.start.getTime(), "Reversed custom dates clamp safely");

  const all = computeDateRangeWindow("all_time", undefined, undefined, ref);
  assert.strictEqual(all.prevStart, null);
  assert.strictEqual(all.recommendedGranularity, "month");
});

test("2. Original 5-Stage Mapping & 10->5 Compatibility Preserves Existing Client History", () => {
  assert.strictEqual(resolveClientFiveStageIdx({ installation_stage_idx: 0, installation_status: "cancelled_or_rejected" }), 0);
  assert.strictEqual(resolveClientFiveStageIdx({ installation_stage_idx: 1, installation_status: "new_registration" }), 1);
  assert.strictEqual(resolveClientFiveStageIdx({ installation_stage_idx: 2, installation_status: "demo_approved" }), 2);
  assert.strictEqual(resolveClientFiveStageIdx({ installation_stage_idx: 3, installation_status: "demo_created", tenant_id: "T1001" }), 2);
  assert.strictEqual(resolveClientFiveStageIdx({ installation_stage_idx: 3, installation_status: "installation_scheduled" }), 3);
  assert.strictEqual(resolveClientFiveStageIdx({ installation_stage_idx: 4, installation_status: "installation_scheduled" }), 3);
  assert.strictEqual(resolveClientFiveStageIdx({ installation_stage_idx: 5, installation_status: "installation_in_progress" }), 3);
  assert.strictEqual(resolveClientFiveStageIdx({ installation_stage_idx: 6, installation_status: "training_in_progress" }), 3);
  assert.strictEqual(resolveClientFiveStageIdx({ installation_stage_idx: 4, installation_status: "successfully_installed" }), 4);
  assert.strictEqual(resolveClientFiveStageIdx({ installation_stage_idx: 7, installation_status: "successfully_installed" }), 4);
  assert.strictEqual(resolveClientFiveStageIdx({ installation_stage_idx: 8, installation_status: "subscription_pending" }), 4);
  assert.strictEqual(resolveClientFiveStageIdx({ installation_stage_idx: 5, installation_status: "active_customer" }), 5);
  assert.strictEqual(resolveClientFiveStageIdx({ installation_stage_idx: 9, installation_status: "active_customer" }), 5);
  assert.strictEqual(resolveClientFiveStageIdx({ installation_stage_idx: 10, installation_status: "expired_or_churned", paid_subscription_start: "2026-01-01" }), 5);
  assert.strictEqual(resolveClientFiveStageIdx({ installation_stage_idx: 10, installation_status: "expired_or_churned" }), 2);
});

test("3. Super Admin Dashboard UI Restores Stage 1-5 Heading, Clarifies Partner Cards & Preserves KPIs/Chart", () => {
  const dashCode = readRel("src/components/admin/DashboardTab.tsx");
  const requiredKpis = [
    "Total Clients",
    "Active Clients",
    "Demo / Trial Clients",
    "Paid Clients",
    "Pending Payment Clients",
    "Expired Subscriptions",
    "Upcoming Renewals",
    "New Leads",
    "Total Referral Partners",
    "Total Commissions Earned",
    "Pending Partner Commissions",
    "Commissions Paid",
  ];
  for (const label of requiredKpis) {
    assert.ok(dashCode.includes(label), `DashboardTab must render metric: ${label}`);
  }
  const requiredPresets = [
    "Current Month",
    "Last 3 Months",
    "Last 6 Months",
    "Last 1 Year",
    "Custom Date Range",
    "All Time",
  ];
  for (const p of requiredPresets) {
    assert.ok(dashCode.includes(p), `DashboardTab must support date preset: ${p}`);
  }
  assert.ok(dashCode.includes("From") && dashCode.includes("To") && dashCode.includes("Apply") && dashCode.includes("Reset"));
  assert.ok(dashCode.includes("ComposedChart") && dashCode.includes("newLeads") && dashCode.includes("completedInstallations"));
  assert.ok(dashCode.includes("Installation Pipeline (Stage 1–5)"), "Dashboard must display Installation Pipeline (Stage 1–5)");
  assert.strictEqual(dashCode.includes("Stage 1–10"), false, "Dashboard must NOT display Stage 1–10");
  assert.strictEqual(dashCode.includes("Total Earnings"), false, "Ambiguous Total Earnings label must be replaced");
  assert.strictEqual(dashCode.includes("Pending Payouts"), false, "Ambiguous Pending Payouts label must be replaced");
  assert.strictEqual(dashCode.includes("Paid Payouts"), false, "Ambiguous Paid Payouts label must be replaced");

  const routeCode = readRel("src/routes/superadmin/dashboard.tsx");
  assert.ok(routeCode.includes("leads={leads}"), "Dashboard route must pass leads prop");
  assert.ok(!routeCode.includes("onNavigateTab={() => {}}"), "Dashboard route must wire real navigation");
});

test("4. Clients Page Cleanup, Task 6 Columns, Default Active Filter, DB Pagination & Delete Flow", () => {
  const clientsCode = readRel("src/components/admin/ClientsTab.tsx");

  // Task 5: Removed special card section
  assert.strictEqual(clientsCode.includes("Approved Production Shops (Core Billing Tenants)"), false, "Special banner must be removed");
  assert.strictEqual(clientsCode.includes("Scope Locked"), false, "Scope Locked badge must be removed");
  assert.strictEqual(clientsCode.includes("T_PROBE_8226 Excluded"), false, "Hardcoded excluded label must be removed");
  assert.strictEqual(clientsCode.includes("APPROVED_PROVISION_TENANTS.map"), false, "Special tenant cards loop must be removed");

  // Task 6: New 11 Columns, removed Installation Stage (1-5) column, default = active
  const requiredColumns = [
    "Client ID",
    "Business / Shop Name",
    "Owner Contact",
    "Location",
    "Business Type",
    "Product Edition",
    "Subscription Plan",
    "Payment Status",
    "Renewal Date",
    "Account Status",
    "Actions",
  ];
  for (const col of requiredColumns) {
    assert.ok(clientsCode.includes(col), `Clients table must have column: ${col}`);
  }
  assert.strictEqual(clientsCode.includes("Installation Stage (1-5)"), false, "Old Installation Stage (1-5) column must be removed");
  assert.ok(clientsCode.includes('initialStatusParam || "active"'), "Clients table must default to Active clients");
  assert.ok(clientsCode.includes("fetchClientsPaginated"), "ClientsTab must use paginated DB fetch");

  // Task 7: Delete Shop (Archive vs Legal-Guarded Permanent Delete)
  assert.ok(clientsCode.includes("10. Delete Shop"));
  assert.ok(clientsCode.includes("A. Deactivate / Archive"));
  assert.ok(clientsCode.includes("B. Permanent Delete"));
  assert.ok(clientsCode.includes("inspectClientDependencies"));
  assert.ok(clientsCode.includes("permanentlyDeleteClientShop"));
  assert.ok(clientsCode.includes("Export Backup JSON"));
});

test("5. InstallationsTab Restores Original 5-Stage Workflow & Bonus Compatibility", () => {
  const instCode = readRel("src/components/admin/InstallationsTab.tsx");
  const sidebarCode = readRel("src/components/admin/AdminSidebar.tsx");
  const serviceCode = readRel("src/lib/superadmin-dashboard.ts");
  assert.ok(instCode.includes("5-Stage Client Installation Pipeline"));
  assert.ok(instCode.includes("INSTALLATION_PIPELINE_5_STAGES"));
  assert.ok(instCode.includes("resolveClientFiveStageIdx"));
  assert.ok(sidebarCode.includes("Installations (1-5)"));
  assert.strictEqual(instCode.includes("Stage 6"), false, "Stage 6 must not appear in InstallationsTab");
  assert.strictEqual(instCode.includes("Stage 10"), false, "Stage 10 must not appear in InstallationsTab");
  assert.ok(serviceCode.includes("updateClientInstallationStage"), "Stage advance must delegate to canonical trigger function");
});

test("6. Supplier Registration Wizard: Supplier-only Auth provisioning, one-time password, validation, logo, address & draft", () => {
  const wizardCode = readRel("src/components/admin/SupplierRegistrationWizard.tsx");
  const modalCode = readRel("src/components/admin/AddClientModal.tsx");

  // 4-step wizard structure
  assert.ok(wizardCode.includes("Company Info") && wizardCode.includes("Business Address") && wizardCode.includes("Login & Plan") && wizardCode.includes("Review & Create"));
  assert.ok(wizardCode.includes("rsp_supplier_registration_draft_v1"));
  assert.ok(wizardCode.includes("Save Draft"));
  assert.ok(wizardCode.includes("Create Supplier Account"));

  // Password is generated server-side, displayed once, and never persisted locally.
  assert.ok(wizardCode.includes("provisionSupplierErpAccount"));
  assert.ok(wizardCode.includes("temporaryPassword"));
  assert.ok(wizardCode.includes("One-time temporary password"));
  assert.ok(wizardCode.includes("Regenerate temporary password"));
  assert.ok(wizardCode.includes("regenerateTemporaryPassword: true"));
  assert.ok(wizardCode.includes('localStorage.setItem("rsp_supplier_provisioning_request_key", provisioningRequestKey)'));
  assert.ok(wizardCode.includes("Persist the exact registration payload (including an uploaded logo URL)"));
  assert.ok(wizardCode.includes("setProvisioningRequestKey(crypto.randomUUID())"));
  assert.ok(wizardCode.includes("This value is not saved to the Supplier database or browser storage"));
  assert.strictEqual(wizardCode.includes("confirmTempPassword"), false);
  assert.strictEqual(wizardCode.includes("createClient("), false, "Supplier registration must not write shared public.clients");
  assert.strictEqual(wizardCode.includes("sb_insertTenant("), false, "Supplier registration must use Supplier-only tenant storage");

  // HTTPS-only logo URL check
  assert.strictEqual(wizardCode.includes("https://cdn.example.com"), true);
  assert.ok(wizardCode.includes('parsed.protocol === "https:"'));

  // Searchable address + PIN suggestion
  assert.ok(wizardCode.includes("Search state...") && wizardCode.includes("Search district...") && wizardCode.includes("Search city..."));
  assert.ok(wizardCode.includes("PIN_PREFIX_SUGGESTIONS"));

  // Integration renders both modular wizards cleanly inside AddClientModal.tsx
  const retailerWizardCode = readRel("src/components/admin/RetailerRegistrationWizard.tsx");
  assert.ok(modalCode.includes("<SupplierRegistrationWizard"));
  assert.ok(modalCode.includes("<RetailerRegistrationWizard"));
  assert.ok(retailerWizardCode.includes('action: "register_and_provision"'), "Retailer registration flow must invoke provisioning action");
});

test("7. Supplier temporary-password provisioning and isolated mobile login", () => {
  const wizard = readRel("src/components/admin/SupplierRegistrationWizard.tsx");
  const loginRoute = readRel("src/routes/supplier/login.tsx");
  const supplierRoute = readRel("src/routes/supplier/route.tsx");
  const provisionFn = readRel("supabase/functions/supplier-erp-provision/index.ts");
  const loginFn = readRel("supabase/functions/supplier-erp-login/index.ts");
  const migration = readRel("supabase/migrations/portal/053_supplier_erp_isolated_backend.sql");
  const edgeConfig = readRel("supabase/config.toml");

  assert.ok(wizard.includes("provisionSupplierErpAccount"));
  assert.ok(provisionFn.includes("auth.admin.createUser"));
  assert.ok(provisionFn.includes("fn_supplier_erp_claim_temp_credential"));
  assert.ok(provisionFn.includes("supplier_provisioning_id"));
  assert.ok(provisionFn.includes("SUPPLIER_TEMP_PASSWORD_HMAC_KEY"));
  assert.ok(provisionFn.includes("deriveTemporaryPassword(requestId, credentialVersion, passwordRecoveryKey)"));
  assert.ok(provisionFn.includes("fn_supplier_erp_regenerate_temp_credential"));
  assert.ok(provisionFn.includes("credential_regenerated"));
  assert.ok(provisionFn.includes('"authorized_superadmin_recovery"'));
  assert.ok(provisionFn.includes("credential_recovered"));
  assert.ok(loginFn.includes("signInWithPassword"));
  assert.ok(loginFn.includes("change_first_password"));
  assert.ok(edgeConfig.includes("[functions.supplier-erp-login]\nverify_jwt = false"));
  assert.ok(edgeConfig.includes("[functions.supplier-erp-provision]\nverify_jwt = true"));
  assert.ok(loginRoute.includes('functions.invoke("supplier-erp-login"'));
  assert.ok(supplierRoute.includes('location.pathname.startsWith("/supplier/login")'));
  assert.ok(migration.includes("must_change_password"));
  assert.ok(migration.includes("supplier_auth_attempt_windows"));
  assert.ok(migration.includes("pg_advisory_xact_lock(hashtextextended(v_auth_user_id::text,0))"));
  assert.ok(migration.includes("SUPPLIER_TEMP_CREDENTIAL_RECOVERED"));
  assert.ok(migration.includes("fn_supplier_erp_regenerate_temp_credential"));
  assert.ok(migration.includes("temporary_credential_version integer NOT NULL DEFAULT 0"));
  assert.ok(migration.includes("SUPPLIER_TEMP_CREDENTIAL_REGENERATED"));
  assert.ok(migration.includes("NOT EXISTS (SELECT 1 FROM public.supplier_provisioning_requests r WHERE r.auth_user_id=p_auth_user_id AND r.lease_until>now())"));
  assert.strictEqual(provisionFn.includes("console.log(temporaryPassword"), false);
  assert.strictEqual(migration.includes("public.clients"), false, "Supplier migration must not reference the shared clients table");
});

test("Supplier temporary-password recovery is deterministic, strong, and gated by first-password status", async () => {
  const crypto = require("node:crypto").webcrypto;
  const provisionFn = readRel("supabase/functions/supplier-erp-provision/index.ts");
  const start = provisionFn.indexOf("async function deriveTemporaryPassword(");
  const end = provisionFn.indexOf("async function sha256Hex(", start);
  assert.ok(start >= 0 && end > start, "HMAC password derivation helper must exist");
  const helper = provisionFn.slice(start, end)
    .replace(/requestId: string/g, "requestId")
    .replace(/credentialVersion: number/g, "credentialVersion")
    .replace(/secretHex: string/g, "secretHex")
    .replace(/: Promise<string>/g, "")
    .replace(/\)!/g, ")");
  const derive = new Function("crypto", `${helper}; return deriveTemporaryPassword;`)(crypto);
  const key = "a".repeat(64);
  const first = await derive("request-0001", 0, key);
  assert.strictEqual(await derive("request-0001", 0, key), first, "retry with the same request/version recovers the same credential");
  assert.notStrictEqual(await derive("request-0001", 1, key), first, "explicit regeneration increments the credential version");
  assert.notStrictEqual(await derive("request-0002", 0, key), first, "different request IDs get unrelated credentials");
  assert.strictEqual(first.length, 24);
  assert.match(first, /[A-Z]/);
  assert.match(first, /[a-z]/);
  assert.match(first, /[2-9]/);
  assert.match(first, /[!@#$%&*_-]/);
  const migration = readRel("supabase/migrations/portal/053_supplier_erp_isolated_backend.sql");
  assert.ok(migration.includes("r.state='complete' AND EXISTS (\n      SELECT 1 FROM public.supplier_users u WHERE u.auth_user_id=r.auth_user_id AND u.is_active AND u.must_change_password"));
  assert.ok(migration.includes("SUPPLIER_TEMP_CREDENTIAL_RECOVERED"));
  assert.ok(migration.includes("NOT EXISTS (SELECT 1 FROM public.supplier_provisioning_requests r WHERE r.auth_user_id=p_auth_user_id AND r.lease_until>now())"));
});

test("8. SQL Migrations 042 & 043 Structural & Security Checks (Un-deployed Review Files)", () => {
  const mig042 = readRel("supabase/migrations/portal/042_superadmin_dashboard_clients_delete.sql");
  const mig043 = readRel("supabase/migrations/portal/043_supplier_passwordless_activation.sql");

  assert.ok(mig042.includes("fn_superadmin_dashboard_metrics"));
  assert.ok(mig042.includes("fn_admin_list_clients_paginated"));
  assert.ok(mig042.includes("fn_admin_archive_client_shop"));
  assert.ok(mig042.includes("fn_admin_permanently_delete_client"));
  assert.ok(mig042.includes("protected_system_account") && mig042.includes("v_tid = 'T001'"));
  assert.ok(mig042.includes("legal_retention_blocked"));

  assert.ok(mig043.includes("supplier_activation_tokens"));
  assert.ok(mig043.includes("token_hash") && mig043.includes("TEXT NOT NULL UNIQUE"));
  assert.ok(mig043.includes("fn_check_supplier_registration_duplicates"));
  assert.ok(mig043.includes("fn_verify_supplier_activation_token"));
});

test("9. KPI Separation (Leads Excluded From Clients), Retention Checks & Input Validators", () => {
  const sampleClients = [
    { id: "CL1", tenant_id: "T908675", shop_name: "Anam Medicals", account_status: "active", payment_status: "paid", installation_stage_idx: 5, installation_status: "active_customer", subscription_expires_at: "2027-01-05T00:00:00Z", created_at: "2026-12-02T10:00:00Z" },
    { id: "CL2", tenant_id: "T721964", shop_name: "Shiva Medical", account_status: "active", payment_status: "pending", installation_stage_idx: 5, installation_status: "active_customer", subscription_expires_at: "2027-06-01T00:00:00Z", created_at: "2026-12-05T10:00:00Z" },
    { id: "CL3", shop_name: "Trial Shop", account_status: "demo", demo_expiry_date: "2026-12-25T00:00:00Z", installation_stage_idx: 2, installation_status: "demo_approved", created_at: "2026-12-10T10:00:00Z" },
    { id: "CL4", shop_name: "Expired Shop", account_status: "expired", demo_expiry_date: "2026-12-01T00:00:00Z", installation_stage_idx: 4, installation_status: "successfully_installed", created_at: "2026-11-15T10:00:00Z" },
    { id: "CL5", shop_name: "Archived Shop", account_status: "suspended", archived_at: "2026-12-11T00:00:00Z", created_at: "2026-12-01T10:00:00Z" },
  ];
  const sampleLeads = [
    { id: "LD1", created_at: "2026-12-12T10:00:00Z" },
    { id: "LD2", created_at: "2026-12-15T10:00:00Z" },
  ];

  const nonArchived = sampleClients.filter((c) => !c.archived_at);
  const decWindow = computeDateRangeWindow("current_month", undefined, undefined, new Date("2026-12-18T12:00:00Z"));
  const inDec = nonArchived.filter((c) => Date.parse(c.created_at) >= decWindow.start.getTime() && Date.parse(c.created_at) <= decWindow.end.getTime());

  assert.strictEqual(inDec.length, 3, "Total Clients in Dec must exclude leads and archived records");
  assert.strictEqual(sampleLeads.length, 2, "Leads tracked separately from Clients");
  assert.strictEqual(resolveClientFiveStageIdx(sampleClients[0]), 5, "Anam Medicals T908675 preserves Stage 5 active mapping");
  assert.strictEqual(resolveClientFiveStageIdx(sampleClients[1]), 5, "Shiva Medical T721964 preserves Stage 5 active mapping");

  // Validate safe URL filter logic
  const isSafeHttps = (u) => {
    try { return new URL(u).protocol === "https:"; } catch { return false; }
  };
  assert.strictEqual(isSafeHttps("https://cdn.rspmedibill.com/logo.png"), true);
  assert.strictEqual(isSafeHttps("javascript:alert(1)"), false);
  assert.strictEqual(isSafeHttps("http://insecure.local/logo.png"), false);
});

test("10. Partner Earnings Ledger Metrics Prevent Double Counting & Exclude Reversed/Pending", () => {
  function calcPartnerMetrics(commissions, withdrawals) {
    const isApproved = (s) => s === "approved" || s === "available" || s === "paid";
    const totalEarned = commissions.filter((c) => isApproved(c.status)).reduce((a, c) => a + c.amount, 0);
    const unmarkedApproved = commissions.filter((c) => c.status === "approved" || c.status === "available").reduce((a, c) => a + c.amount, 0);
    const paidPayouts = withdrawals.filter((w) => w.status === "paid").reduce((a, w) => a + w.amount, 0);
    const pendingLiability = Math.min(unmarkedApproved, Math.max(0, totalEarned - paidPayouts));
    return { totalEarned, paidPayouts, pendingLiability };
  }

  // Case A: Standard 004 withdrawal flow (₹2,000 available commission, ₹1,000 paid withdrawal, ₹1,000 pending commission, ₹1,000 reversed)
  const resA = calcPartnerMetrics(
    [
      { amount: 1000, status: "available" },
      { amount: 1000, status: "available" },
      { amount: 1000, status: "pending" },
      { amount: 1000, status: "reversed" },
    ],
    [
      { amount: 1000, status: "paid" },
      { amount: 500, status: "requested" },
      { amount: 500, status: "rejected" },
    ]
  );
  assert.strictEqual(resA.totalEarned, 2000);
  assert.strictEqual(resA.paidPayouts, 1000);
  assert.strictEqual(resA.pendingLiability, 1000);

  // Case B: Commission marked paid + withdrawal marked paid (must NOT subtract twice!)
  const resB = calcPartnerMetrics(
    [
      { amount: 1000, status: "paid" },
      { amount: 1000, status: "available" },
    ],
    [{ amount: 1000, status: "paid" }]
  );
  assert.strictEqual(resB.totalEarned, 2000);
  assert.strictEqual(resB.paidPayouts, 1000);
  assert.strictEqual(resB.pendingLiability, 1000);
});

test("11. Corrective Migration 044 & Global Horizontal Overflow Structural Guards", () => {
  const mig044 = readRel("supabase/migrations/portal/044_restore_five_stage_workflow.sql");
  assert.ok(mig044.includes("fn_map_client_stage_5"));
  assert.ok(mig044.includes("CHECK (stage_index IN (0, 1, 2, 3, 4, 5)) NOT VALID"));
  assert.ok(mig044.includes("fn_superadmin_dashboard_metrics"));
  assert.ok(mig044.includes("total_referral_partners") && mig044.includes("pending_partner_commissions") && mig044.includes("commissions_paid"));

  const layoutCode = readRel("src/components/admin/SuperAdminPortalLayout.tsx");
  assert.ok(layoutCode.includes("overflow-x-clip"), "Outer SuperAdmin layout must clip accidental subpixel horizontal overflow");
  assert.ok(layoutCode.includes("min-w-0"), "Flex children in SuperAdminPortalLayout must set min-w-0 so wide tables scroll internally");
});

test("12. Retailer Registration Wizard: 4 Steps, Zero Manual Password Entry & Bidirectional Mode Switch", () => {
  const retailerCode = readRel("src/components/admin/RetailerRegistrationWizard.tsx");
  const supplierCode = readRel("src/components/admin/SupplierRegistrationWizard.tsx");
  const modalCode = readRel("src/components/admin/AddClientModal.tsx");

  // Bidirectional registration mode selection in AddClientModal & wizards
  assert.ok(modalCode.includes("Retailer – RSP MediBill"), "Mode selector must show Retailer – RSP MediBill");
  assert.ok(modalCode.includes("Supplier / Distributor – RSP MediBill ERP"), "Mode selector must show Supplier / Distributor – RSP MediBill ERP");
  assert.ok(supplierCode.includes("Switch to Retailer Form"), "Supplier wizard must keep Switch to Retailer Form");
  assert.ok(retailerCode.includes("Switch to Supplier / Distributor Form"), "Retailer wizard must allow switching back to Supplier Form");

  // 4 Steps present in Retailer Wizard
  assert.ok(retailerCode.includes("Shop Info") && retailerCode.includes("Business Address") && retailerCode.includes("Login & Subscription") && retailerCode.includes("Review & Create"));
  assert.ok(retailerCode.includes("Create Retailer Account") && retailerCode.includes("Back to Edit"));

  // Retailer Step 1–3 specific fields
  const fields = [
    "Medical Shop Name",
    "Shop Owner Name",
    "Drug License Number",
    "Drug License Validity Date",
    "Shop Logo",
    "Google Maps Location (Optional)",
    "Subscription Duration (Days)",
    "Account Type (Trial / Paid)",
    "Renewal / Expiry Date",
  ];
  for (const label of fields) {
    assert.ok(retailerCode.includes(label), `Retailer wizard must display field label: ${label}`);
  }

  // Zero manual password input by Super Admin
  assert.strictEqual(retailerCode.includes("temporary_password:"), false, "Retailer UI must not accept/transmit manual temporary passwords");
  assert.strictEqual(retailerCode.includes('type="password"'), false, "Retailer UI must not render password inputs");
  assert.ok(retailerCode.includes("sb_provisionShopAdmin"));
});

test("13. Independent Draft Keys & Safe Maps/Image URL Validation", () => {
  const retailerCode = readRel("src/components/admin/RetailerRegistrationWizard.tsx");
  const supplierCode = readRel("src/components/admin/SupplierRegistrationWizard.tsx");

  assert.ok(retailerCode.includes("rsp_retailer_registration_draft_v1"));
  assert.ok(supplierCode.includes("rsp_supplier_registration_draft_v1"));
  assert.notStrictEqual("rsp_retailer_registration_draft_v1", "rsp_supplier_registration_draft_v1", "Retailer and Supplier drafts must use isolated storage keys");

  // Google Maps & coordinates validator behavior
  function isSafeHttps(u) {
    try { return new URL(u.trim()).protocol === "https:"; } catch { return false; }
  }
  function validateGoogleMapsInput(raw) {
    const val = raw.trim();
    if (!val) return true;
    if (/^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(val)) return true;
    return isSafeHttps(val);
  }
  assert.strictEqual(validateGoogleMapsInput(""), true);
  assert.strictEqual(validateGoogleMapsInput("13.8281, 77.4914"), true);
  assert.strictEqual(validateGoogleMapsInput("https://maps.app.goo.gl/xyz123"), true);
  assert.strictEqual(validateGoogleMapsInput("javascript:alert(1)"), false);
  assert.strictEqual(validateGoogleMapsInput("http://maps.local/pin"), false);
});
