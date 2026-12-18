/**
 * RSP MediBill — Manual Medicine Entry in Medicine Master Tests
 *
 * Verifies:
 * 1. UI structure of `MedicineMasterCatalogueEntry.tsx`:
 *    - "Add New Medicine Manually" button inside no-results block
 *    - Inline manual form (no page navigation) with all required fields:
 *      Medicine Name, Medicine Type, Pack Size, Batch Number, Expiry Date, MRP, Purchase Rate
 *    - Preserved Purchase Details (Supplier, Invoice Number, Purchase Date)
 *    - Add Medicine, Cancel, and Remove actions + combined Purchase Invoice Items list
 * 2. Shared business logic (`store.ts`, `data-entry-supabase.ts`, `purchase-calc.ts`, `medicines-supabase.ts`):
 *    - Multiple manual medicines + catalogue medicine integrate into the SAME Purchase header
 *    - Stock calculation & invoice totals match existing business logic cleanly
 *    - Duplicate avoidance reuses existing Medicine ID (`code`) and rejects duplicate batch
 *    - Removing an item via `removePurchaseItemFromMedicineMaster` recalculates purchase total & reverses stock
 */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

function loadTsModule(relPath, customRequire = {}, cache = new Map()) {
  const fullPath = path.resolve(__dirname, "..", relPath);
  if (cache.has(fullPath)) return cache.get(fullPath).exports;
  const mod = { exports: {} };
  cache.set(fullPath, mod);

  const src = fs
    .readFileSync(fullPath, "utf8")
    .replace(
      /\bimport\.meta\.env\b/g,
      "({ VITE_SUPABASE_URL: 'https://example.supabase.co', VITE_SUPABASE_ANON_KEY: 'anon' })"
    );

  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });

  const localRequire = (specifier) => {
    if (customRequire[specifier]) return customRequire[specifier];
    if (specifier.startsWith(".") || specifier.startsWith("@/")) {
      const base = specifier.startsWith("@/")
        ? path.resolve(__dirname, "..", "src", specifier.slice(2))
        : path.resolve(path.dirname(fullPath), specifier);
      const tsFile = base.endsWith(".ts") ? base : `${base}.ts`;
      if (fs.existsSync(tsFile)) {
        return loadTsModule(path.relative(path.resolve(__dirname, ".."), tsFile), customRequire, cache);
      }
    }
    return require(specifier);
  };

  const fn = new Function("exports", "require", "module", "__filename", "__dirname", transpiled.outputText);
  fn(mod.exports, localRequire, mod, fullPath, path.dirname(fullPath));
  return mod.exports;
}

test("1. MedicineMasterCatalogueEntry exposes inline Add New Medicine Manually UX, required fields & unified Purchase Items list", () => {
  const entrySrc = fs.readFileSync(
    path.resolve(__dirname, "..", "src/components/medicines/MedicineMasterCatalogueEntry.tsx"),
    "utf8"
  );
  const pageSrc = fs.readFileSync(
    path.resolve(__dirname, "..", "src/routes/_app/medicines.tsx"),
    "utf8"
  );

  assert.ok(entrySrc.includes("Add New Medicine Manually"));
  assert.ok(entrySrc.includes("handleOpenManualEntry"));
  assert.ok(entrySrc.includes("handleCancelManualEntry"));
  assert.ok(entrySrc.includes("handleManualMedicineSubmit"));
  assert.ok(entrySrc.includes("handleRemovePurchaseItem"));
  assert.ok(entrySrc.includes("commitMedicinePurchaseEntry"));

  // Required manual fields
  for (const label of [
    'label="Medicine Name"',
    "Medicine Type",
    'label="Pack Size"',
    'label="Batch Number"',
    "Expiry Date",
    'label="MRP (₹)"',
    'label="Purchase Rate (₹)"',
  ]) {
    assert.ok(entrySrc.includes(label), `Missing field label: ${label}`);
  }

  // Medicine Type standard options
  for (const medType of ["Tablet", "Capsule", "Syrup", "Injection"]) {
    assert.ok(entrySrc.includes(`"${medType}"`), `Missing medicine type default: ${medType}`);
  }

  // Preserved Purchase Details & Shared Purchase Items List
  assert.ok(entrySrc.includes("Purchase Details"));
  assert.ok(entrySrc.includes("Purchase Invoice Items"));
  assert.ok(entrySrc.includes("removePurchaseItemFromMedicineMaster"));
  assert.ok(pageSrc.includes("medicineTypes={distinctTypes}"));
});

test("2. Shared purchase workflow integrates manual & catalogue medicines, avoids duplicate codes, and supports Remove rollback", async () => {
  // Lightweight global localStorage + noop remote Supabase mocks for deterministic store testing
  const storage = new Map();
  global.window = {};
  global.localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };

  let codeSeq = 1;
  const noopSupabase = {
    supabase: {
      from: () => ({
        select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }),
        insert: () => Promise.resolve({ error: null }),
        update: () => ({ eq: () => ({ eq: () => Promise.resolve({ error: null }) }) }),
        delete: () => ({ eq: () => ({ eq: () => Promise.resolve({ error: null }) }) }),
      }),
      rpc: async () => ({ data: null, error: { message: "offline test" } }),
    },
  };

  const medicinesMock = loadTsModule("src/lib/medicines-supabase.ts", {
    "@/lib/supabase": noopSupabase,
  });

  const storeMod = loadTsModule("src/lib/store.ts", {
    "@/lib/supabase": noopSupabase,
    "@/lib/medicines-supabase": {
      ...medicinesMock,
      sb_fetchMedicines: async () => ({ medicines: [], error: null }),
      sb_insertMedicine: async () => ({ error: null }),
      sb_updateMedicine: async () => ({ error: null }),
      sb_deleteMedicine: async () => ({ error: null }),
      sb_generateMedicineId: async () => ({
        codes: [`AMAN${String(codeSeq++).padStart(4, "0")}`],
        error: null,
      }),
    },
    "@/lib/purchases-supabase": {
      sb_fetchPurchases: async () => ({ purchases: [], error: null }),
      sb_insertPurchase: async () => ({ error: null }),
      sb_updatePurchase: async () => ({ error: null }),
      sb_deletePurchase: async () => ({ error: null }),
    },
    "@/lib/audit-supabase": {
      sb_fetchAuditLogs: async () => ({ logs: [], error: null }),
      sb_insertAuditLog: async () => ({ error: null }),
    },
  });

  const dataEntryMod = loadTsModule("src/lib/data-entry-supabase.ts", {
    "@/lib/supabase": noopSupabase,
    "@/lib/store": storeMod,
    "@/lib/medicines-supabase": medicinesMock,
    "@/lib/catalogue-supabase": { getLocalCatalogueCache: () => [] },
    "@/lib/catalogue-search-engine": {
      CATALOGUE_SEARCH_SELECT: "*",
      clearCatalogueSearchCache: () => {},
      onCatalogueSearchCacheClear: () => () => {},
      searchCataloguePaginated: async () => ({ items: [], hasMore: false }),
    },
  });

  const purchaseCalc = loadTsModule("src/lib/purchase-calc.ts");

  const tenantId = "T001";
  const initialMedCount = storeMod.useStore.getState().medicines.length;

  // Add Manual Medicine #1 (Tablet, Pack 10, Qty 2 packs = 20 units, Rate 50, MRP 80, GST 5%)
  const res1 = await dataEntryMod.addOpeningStockMedicine(tenantId, {
    name: "Unique Herbal Pain Relief",
    type: "Tablet",
    pack: 10,
    supplier: "Apollo Pharma Distributors",
    supplierId: "SUP-1",
    invoiceNo: "INV-MAN-101",
    batch: "MAN-B1",
    expiry: "2028-05",
    cost: 50,
    mrp: 80,
    stock: 2,
    totalUnits: 20,
    gst: 5,
  });
  assert.equal(res1.success, true);
  assert.equal(res1.medicine.stock, 20);
  const firstCode = res1.medicine.code;

  const line1 = purchaseCalc.calculatePurchaseLine({
    name: res1.medicine.name,
    batch: res1.medicine.batch,
    expiry: res1.medicine.expiry,
    stockUnits: res1.medicine.stock,
    rate: 50,
    gst: 5,
    mrp: 80,
    pack: 10,
    packSize: 10,
  });
  const p1 = await storeMod.actions.upsertPurchaseItemFromMedicineMaster({
    purchaseId: null,
    date: "2026-12-17",
    supplier: "Apollo Pharma Distributors",
    supplierId: "SUP-1",
    invoiceNo: "INV-MAN-101",
    lineTotal: line1.lineTotal,
    item: {
      name: res1.medicine.name,
      batch: res1.medicine.batch,
      qty: res1.medicine.stock,
      packSize: 10,
      rate: 50,
      gst: 5,
      mrp: 80,
      expiry: res1.medicine.expiry,
      pack: 10,
      medicineId: res1.medicine.id,
      code: res1.medicine.code,
    },
  });
  const sharedPurchaseId = p1.purchase.id;

  // Duplicate batch must be rejected cleanly
  const dupRes = await dataEntryMod.addOpeningStockMedicine(tenantId, {
    name: "Unique Herbal Pain Relief",
    type: "Tablet",
    pack: 10,
    batch: "MAN-B1",
    expiry: "2028-05",
    cost: 50,
    mrp: 80,
    stock: 1,
    totalUnits: 10,
    gst: 5,
  });
  assert.equal(dupRes.success, false);
  assert.ok(dupRes.error.includes("already exists"));

  // Adding a SECOND batch of the same matched medicine reuses existing Medicine ID (`firstCode`)
  const resSameMedNewBatch = await dataEntryMod.addOpeningStockMedicine(tenantId, {
    name: "Unique Herbal Pain Relief",
    type: "Tablet",
    pack: 10,
    supplier: "Apollo Pharma Distributors",
    supplierId: "SUP-1",
    invoiceNo: "INV-MAN-101",
    batch: "MAN-B2",
    expiry: "2028-09",
    cost: 52,
    mrp: 80,
    stock: 1,
    totalUnits: 10,
    gst: 5,
  });
  assert.equal(resSameMedNewBatch.success, true);
  assert.equal(resSameMedNewBatch.medicine.code, firstCode, "Matched existing medicine must reuse existing Medicine ID");

  const line2 = purchaseCalc.calculatePurchaseLine({
    name: resSameMedNewBatch.medicine.name,
    batch: resSameMedNewBatch.medicine.batch,
    expiry: resSameMedNewBatch.medicine.expiry,
    stockUnits: resSameMedNewBatch.medicine.stock,
    rate: 52,
    gst: 5,
    mrp: 80,
    pack: 10,
    packSize: 10,
  });
  const p2 = await storeMod.actions.upsertPurchaseItemFromMedicineMaster({
    purchaseId: sharedPurchaseId,
    date: "2026-12-17",
    supplier: "Apollo Pharma Distributors",
    supplierId: "SUP-1",
    invoiceNo: "INV-MAN-101",
    lineTotal: line2.lineTotal,
    item: {
      name: resSameMedNewBatch.medicine.name,
      batch: resSameMedNewBatch.medicine.batch,
      qty: resSameMedNewBatch.medicine.stock,
      packSize: 10,
      rate: 52,
      gst: 5,
      mrp: 80,
      expiry: resSameMedNewBatch.medicine.expiry,
      pack: 10,
      medicineId: resSameMedNewBatch.medicine.id,
      code: resSameMedNewBatch.medicine.code,
    },
  });

  // Add Catalogue-style item #3 to the SAME purchase header
  const res3 = await dataEntryMod.addOpeningStockMedicine(tenantId, {
    catalogue_id: "CAT-999",
    name: "Zero Pain Syrup",
    type: "Syrup",
    pack: 1,
    supplier: "Apollo Pharma Distributors",
    supplierId: "SUP-1",
    invoiceNo: "INV-MAN-101",
    batch: "CAT-B1",
    expiry: "2027-11",
    cost: 90,
    mrp: 120,
    stock: 3,
    totalUnits: 3,
    gst: 12,
  });
  const line3 = purchaseCalc.calculatePurchaseLine({
    name: res3.medicine.name,
    batch: res3.medicine.batch,
    expiry: res3.medicine.expiry,
    stockUnits: res3.medicine.stock,
    rate: 90,
    gst: 12,
    mrp: 120,
    pack: 1,
    packSize: 1,
  });
  const p3 = await storeMod.actions.upsertPurchaseItemFromMedicineMaster({
    purchaseId: sharedPurchaseId,
    date: "2026-12-17",
    supplier: "Apollo Pharma Distributors",
    supplierId: "SUP-1",
    invoiceNo: "INV-MAN-101",
    lineTotal: line3.lineTotal,
    item: {
      name: res3.medicine.name,
      batch: res3.medicine.batch,
      qty: res3.medicine.stock,
      packSize: 1,
      rate: 90,
      gst: 12,
      mrp: 120,
      expiry: res3.medicine.expiry,
      pack: 1,
      medicineId: res3.medicine.id,
      code: res3.medicine.code,
    },
  });

  assert.equal(p3.purchase.id, sharedPurchaseId);
  assert.equal(p3.purchase.items.length, 3);
  assert.equal(storeMod.useStore.getState().medicines.length, initialMedCount + 3);

  // Remove item #2 (MAN-B2) -> purchase updates to 2 items + recalculated total + stock batch removed
  const remRes = await storeMod.actions.removePurchaseItemFromMedicineMaster({
    purchaseId: sharedPurchaseId,
    itemIndex: 1,
  });
  assert.equal(remRes.error, null);
  assert.equal(remRes.purchase.items.length, 2);
  assert.equal(storeMod.useStore.getState().medicines.length, initialMedCount + 2);
  const expectedTotals = purchaseCalc.calculatePurchaseInvoiceTotals(remRes.purchase.items);
  assert.equal(remRes.purchase.total, Math.round(expectedTotals.grandTotal));
});
