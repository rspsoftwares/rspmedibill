const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

function loadTsModule(relPath, mocks = {}) {
  const fullPath = path.resolve(__dirname, "..", relPath);
  const src = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });

  const mod = { exports: {} };
  const customRequire = (spec) => {
    if (mocks[spec]) return mocks[spec];
    if (spec.startsWith("@/")) {
      const targetRel = spec.replace(/^@\//, "src/") + ".ts";
      if (fs.existsSync(path.resolve(__dirname, "..", targetRel))) {
        return loadTsModule(targetRel, mocks);
      }
    }
    return require(spec);
  };
  const fn = new Function("require", "module", "exports", outputText);
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

const editions = loadTsModule("src/lib/editions-plans.ts");
const erp = loadTsModule("src/lib/supplier-erp-store.ts");

test("Product Edition compatibility & future edition disabled", () => {
  const retailerEds = editions.getEditionsForBusinessType("retailer");
  assert.ok(retailerEds.some((e) => e.id === "rsp_medibill" && e.isActive));
  assert.ok(retailerEds.some((e) => e.id === "rsp_medibill_entrepreneur" && !e.isActive));

  const supplierEds = editions.getEditionsForBusinessType("supplier_distributor");
  assert.ok(supplierEds.some((e) => e.id === "rsp_medibill_erp" && e.isActive));

  assert.equal(editions.isEditionSelectable("rsp_medibill"), true);
  assert.equal(editions.isEditionSelectable("rsp_medibill_erp"), true);
  assert.equal(editions.isEditionSelectable("rsp_medibill_entrepreneur"), false);

  assert.equal(editions.resolveDashboardRouteForEdition("rsp_medibill"), "/");
  assert.equal(editions.resolveDashboardRouteForEdition("rsp_medibill_erp"), "/supplier/dashboard");
  assert.equal(editions.resolveDashboardRouteForEdition("rsp_medibill_entrepreneur"), "/login");

  const samplePlans = [
    { id: "basic_monthly", product_edition_id: null, active: true },
    { id: "enterprise_yearly", product_edition_id: "rsp_medibill_erp", active: true },
    { id: "archived", product_edition_id: null, active: false },
  ];
  const compatRetail = editions.getCompatiblePlans(samplePlans, "rsp_medibill");
  assert.deepEqual(compatRetail.map((p) => p.id), ["basic_monthly"]);
  const compatErp = editions.getCompatiblePlans(samplePlans, "rsp_medibill_erp");
  assert.deepEqual(compatErp.map((p) => p.id), ["basic_monthly", "enterprise_yearly"]);
});

test("Supplier route fails closed when the active account has no Supplier ERP edition", () => {
  const supplierRoute = fs.readFileSync(
    path.resolve(__dirname, "../src/routes/supplier/route.tsx"),
    "utf8",
  );
  assert.match(
    supplierRoute,
    /if\s*\(edition\s*!==\s*"rsp_medibill_erp"\)\s*\{\s*throw redirect\(\{\s*to:\s*"\/"\s*\}\);/s,
  );
  assert.match(supplierRoute, /Supplier table access must still be enforced by RLS/);
});

test("Subscription expiry & feature entitlement enforcement", () => {
  const past = new Date(Date.now() - 86400_000).toISOString();
  const expiredSnap = editions.evaluateSubscriptionAccess({
    businessTypeId: "supplier_distributor",
    editionId: "rsp_medibill_erp",
    planId: "standard_monthly",
    status: "active",
    expiryDate: past,
  });
  assert.equal(expiredSnap.status, "expired");
  assert.equal(expiredSnap.writable, false);

  const basicSnap = editions.evaluateSubscriptionAccess({
    businessTypeId: "supplier_distributor",
    editionId: "rsp_medibill_erp",
    planId: "basic_monthly",
    status: "active",
    featureEntitlements: editions.SUBSCRIPTION_TIER_PRESETS.basic.entitlements,
  });
  assert.equal(basicSnap.writable, true);
  assert.equal(editions.isEntitlementFeatureEnabled(basicSnap, "interBranchTransfer").allowed, false);
  assert.equal(editions.isEntitlementFeatureEnabled(basicSnap, "gstReports").allowed, true);
});

test("GST calculation splits intra-state CGST+SGST vs inter-state IGST accurately", () => {
  const items = [
    {
      productId: "SP-1",
      batchId: "SB-1",
      medicineName: "Amoxyclav 625",
      hsnCode: "3004",
      packSize: "10 Tabs",
      batchNumber: "AC62501",
      expiryDate: "2027-06-30",
      qty: 10,
      freeQty: 0,
      mrp: 210,
      sellingRate: 140,
      discountPercent: 0,
      gstPercent: 12,
    },
  ];

  const intra = erp.calculateSupplierInvoiceTotals(items, "Karnataka", "Karnataka");
  assert.equal(intra.taxMode, "intra_state");
  assert.equal(intra.taxableValue, 1400);
  assert.equal(intra.cgstTotal, 84);
  assert.equal(intra.sgstTotal, 84);
  assert.equal(intra.igstTotal, 0);
  assert.equal(intra.grandTotal, 1568);

  const inter = erp.calculateSupplierInvoiceTotals(items, "Karnataka", "Andhra Pradesh");
  assert.equal(inter.taxMode, "inter_state");
  assert.equal(inter.cgstTotal, 0);
  assert.equal(inter.sgstTotal, 0);
  assert.equal(inter.igstTotal, 168);
  assert.equal(inter.grandTotal, 1568);
});

test("Atomic invoice finalization, idempotency, stock rollback, inter-branch transfer & KPIs", () => {
  const base = erp.createInitialSupplierErpState({
    companyId: "SUP-T5001",
    tenantId: "T5001",
    companyName: "RSP Pharma Distributors",
    ownerName: "Srinivas",
    mobile: "9876543210",
    state: "Karnataka",
    planId: "standard_monthly",
    maxUsers: 10,
    maxBranches: 3,
  });

  const branch1 = base.branches[0].id;
  const branch2 = "BR-T5001-02";
  base.branches.push({
    id: branch2,
    companyId: "SUP-T5001",
    branchCode: "BLR02",
    branchName: "Hubballi Branch",
    isHeadOffice: false,
    state: "Karnataka",
    status: "active",
    createdAt: new Date().toISOString(),
  });
  base.invoiceCounterByBranch[branch2] = 0;

  base.customers.push({
    id: "RC-1",
    companyId: "SUP-T5001",
    customerType: "registered_retailer",
    linkedTenantId: "T908675",
    shopName: "Anam Medicals",
    ownerName: "Anam",
    mobile: "9182862010",
    state: "Andhra Pradesh",
    openingBalance: 0,
    currentBalance: 0,
    creditLimit: 50000,
    paymentTerms: "Credit - 30 Days",
    status: "active",
    createdAt: new Date().toISOString(),
  });

  base.products.push({
    id: "SP-1",
    companyId: "SUP-T5001",
    medicineName: "Pantoprazole 40 mg",
    manufacturer: "Cipla",
    medicineType: "Tablet",
    composition: "Pantoprazole 40mg",
    strength: "40 mg",
    dosageForm: "Tablet",
    packSize: "10 Tabs",
    hsnCode: "3004",
    gstPercent: 12,
    mrp: 115,
    purchaseRate: 60,
    sellingRate: 76,
    minStockLevel: 5,
    status: "active",
    createdAt: new Date().toISOString(),
  });

  base.batches.push({
    id: "SB-1",
    companyId: "SUP-T5001",
    branchId: branch1,
    productId: "SP-1",
    batchNumber: "PNT4001",
    expiryDate: "2028-05-30",
    qtyAvailable: 20,
    freeQtyAvailable: 0,
    purchaseRate: 60,
    sellingRate: 76,
    mrp: 115,
    gstPercent: 12,
    status: "active",
    updatedAt: new Date().toISOString(),
  });

  // 1. Over-stock invoice must reject atomically
  assert.throws(() => {
    erp.applySupplierInvoiceAtomic(base, {
      branchId: branch1,
      customerId: "RC-1",
      invoiceDate: "2026-12-18",
      dueDate: "2027-01-17",
      items: [
        {
          productId: "SP-1",
          batchId: "SB-1",
          medicineName: "Pantoprazole 40 mg",
          hsnCode: "3004",
          packSize: "10 Tabs",
          batchNumber: "PNT4001",
          expiryDate: "2028-05-30",
          qty: 25,
          freeQty: 0,
          mrp: 115,
          sellingRate: 76,
          discountPercent: 0,
          gstPercent: 12,
        },
      ],
    });
  }, /Insufficient stock/);
  assert.equal(base.batches[0].qtyAvailable, 20);
  assert.equal(base.invoices.length, 0);

  // 2. Finalize invoice + partial payment + idempotency
  const invRes = erp.applySupplierInvoiceAtomic(base, {
    branchId: branch1,
    customerId: "RC-1",
    invoiceDate: new Date().toISOString().slice(0, 10),
    dueDate: "2027-01-17",
    amountReceived: 200,
    paymentMethod: "upi",
    idempotencyKey: "KEY-001",
    items: [
      {
        productId: "SP-1",
        batchId: "SB-1",
        medicineName: "Pantoprazole 40 mg",
        hsnCode: "3004",
        packSize: "10 Tabs",
        batchNumber: "PNT4001",
        expiryDate: "2028-05-30",
        qty: 5,
        freeQty: 1,
        mrp: 115,
        sellingRate: 76,
        discountPercent: 0,
        gstPercent: 12,
      },
    ],
  });

  assert.equal(invRes.idempotentReplay, false);
  assert.equal(invRes.invoice.grandTotal, 426); // 5 * 76 = 380 + 12% (45.6) = 425.6 -> 426
  assert.equal(invRes.invoice.balanceDue, 226);
  assert.equal(invRes.state.batches[0].qtyAvailable, 14); // 20 - (5 + 1 free)
  assert.equal(invRes.state.customers[0].currentBalance, 226);
  assert.equal(invRes.state.payments.length, 1);

  // Idempotent replay does NOT double deduct or create second invoice
  const replay = erp.applySupplierInvoiceAtomic(invRes.state, {
    branchId: branch1,
    customerId: "RC-1",
    invoiceDate: new Date().toISOString().slice(0, 10),
    dueDate: "2027-01-17",
    idempotencyKey: "KEY-001",
    items: [],
  });
  assert.equal(replay.idempotentReplay, true);
  assert.equal(replay.state.invoices.length, 1);
  assert.equal(replay.state.batches[0].qtyAvailable, 14);

  // 3. Atomic Inter-Branch Transfer
  const trf = erp.applySupplierBranchTransfer(replay.state, {
    fromBranchId: branch1,
    toBranchId: branch2,
    batchId: "SB-1",
    qty: 4,
  });
  const srcAfter = trf.state.batches.find((b) => b.branchId === branch1);
  const dstAfter = trf.state.batches.find((b) => b.branchId === branch2);
  assert.equal(srcAfter.qtyAvailable, 10);
  assert.equal(dstAfter.qtyAvailable, 4);

  // 4. KPI verification
  const kpis = erp.computeSupplierKPIs(trf.state, "all");
  assert.equal(kpis.totalSalesToday, 426);
  assert.equal(kpis.outstandingAmount, 226);
  assert.equal(kpis.paymentsReceived, 200);
  assert.equal(kpis.activeBranches, 2);

  // 5. GST Report verification
  const gstRep = erp.buildSupplierGstReport(trf.state.invoices);
  assert.equal(gstRep.invoiceCount, 1);
  assert.equal(gstRep.totalIgst, 45.6);
  assert.equal(gstRep.hsnSummary[0].hsnCode, "3004");

  // 6. Expired subscription blocks new mutations cleanly
  const expiredState = {
    ...trf.state,
    company: { ...trf.state.company, status: "expired" },
  };
  assert.throws(() => {
    erp.applySupplierBranchTransfer(expiredState, {
      fromBranchId: branch1,
      toBranchId: branch2,
      batchId: "SB-1",
      qty: 1,
    });
  }, /expired|Read-only/i);
});

test("SQL migrations 039-041 enforce RLS, SECURITY DEFINER hardening, and zero 036-038 dependency", () => {
  const m039 = fs.readFileSync(
    path.resolve(__dirname, "../supabase/migrations/portal/039_editions_plans_and_partner_login_fix.sql"),
    "utf8"
  );
  const m040 = fs.readFileSync(
    path.resolve(__dirname, "../supabase/migrations/portal/040_supplier_erp_schema.sql"),
    "utf8"
  );
  const m041 = fs.readFileSync(
    path.resolve(__dirname, "../supabase/migrations/portal/041_supplier_erp_rpcs.sql"),
    "utf8"
  );

  for (const sql of [m039, m040, m041]) {
    assert.ok(!/invoice_templates|share_tokens|fn_search_medicines_scalable/i.test(sql));
  }

  assert.match(m039, /rsp_medibill_entrepreneur/);
  assert.match(m039, /fn_resolve_partner_login_identifier/);
  assert.match(m039, /fn_verify_or_link_partner_session/);
  assert.match(m039, /fn_assert_entitlement/);
  assert.match(m040, /REVOKE ALL ON TABLE public\.%I FROM PUBLIC, anon/);
  assert.match(m041, /pg_advisory_xact_lock/);
  assert.match(m041, /FOR UPDATE/);
  assert.match(m041, /fn_supplier_finalize_invoice/);
  assert.match(m041, /fn_supplier_transfer_stock/);
});
