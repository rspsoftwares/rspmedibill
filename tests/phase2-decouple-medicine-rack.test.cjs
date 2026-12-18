/**
 * RSP MediBill – Phase 2 Tests: Decouple Medicine Creation/Import from Rack Assignment
 * Tests all medicine addition workflows, stable medicine ID batch reuse, locked preservation,
 * and import decoupling without touching production Supabase data.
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
    .replace(/\bimport\.meta\.env\b/g, "({ VITE_SUPABASE_URL: 'https://example.supabase.co', VITE_SUPABASE_ANON_KEY: 'anon' })");
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });
  const fn = new Function("exports", "require", "module", "__filename", "__dirname", transpiled.outputText);
  fn(
    mod.exports,
    (id) => {
      if (customRequire[id]) return customRequire[id];
      if (id.startsWith("@/")) {
        const mapped = path.join("src", id.slice(2)) + (id.endsWith(".ts") ? "" : ".ts");
        if (fs.existsSync(path.resolve(__dirname, "..", mapped))) {
          return loadTsModule(mapped, customRequire, cache);
        }
      }
      if (id.startsWith("./") || id.startsWith("../")) {
        const resolved = path.resolve(path.dirname(fullPath), id + (id.endsWith(".ts") ? "" : ".ts"));
        const rel = path.relative(path.resolve(__dirname, ".."), resolved);
        if (fs.existsSync(resolved)) {
          return loadTsModule(rel, customRequire, cache);
        }
      }
      return require(id);
    },
    mod,
    fullPath,
    path.dirname(fullPath)
  );
  return mod.exports;
}

function createFakeStoreDeps() {
  const inserted = [];
  const updated = [];
  const mockSupabase = {
    from: () => ({
      select: () => ({ eq: () => ({ ilike: () => ({ data: [], error: null }), order: () => ({ range: () => ({ data: [], error: null }) }) }) }),
      insert: async (rows) => {
        if (Array.isArray(rows)) inserted.push(...rows);
        else inserted.push(rows);
        return { error: null };
      },
      update: (patch) => ({
        eq: () => ({
          eq: async () => {
            updated.push(patch);
            return { error: null };
          },
        }),
      }),
    }),
    rpc: async () => ({ data: [], error: null }),
    auth: { getSession: async () => ({ data: { session: null } }) },
  };

  const baseMocks = {
    "@/lib/supabase": { supabase: mockSupabase },
    "@/lib/shop-auth-supabase": { ensureShopSupabaseSession: async () => ({ ok: true }) },
    "@/lib/tenant": {
      getActiveTenant: () => ({ id: "T_TEST_PHASE2", name: "Test Shop" }),
      getActiveStoreKey: (k) => `T_TEST_PHASE2_${k}`,
      useTenant: () => ({ id: "T_TEST_PHASE2", name: "Test Shop" }),
    },
  };

  return { inserted, updated, baseMocks };
}

test("PHASE 2.1 – resolveExistingMedicineStorageLocation prioritizes stable medicineId/code before name and protects locked boxes", () => {
  const { baseMocks } = createFakeStoreDeps();
  const medSupa = loadTsModule("src/lib/medicines-supabase.ts", baseMocks);

  const inventory = [
    {
      id: "M-1",
      code: "ACA0002",
      medicineId: "ACA0002",
      name: "ACARDIS",
      generic: "TELMISARTAN 40 MG",
      company: "ACME",
      batch: "B1",
      mrp: 62,
      gst: 5,
      stock: 10,
      expiry: "2027-01",
      rack: "1",
      box_no: "Box-1",
      storageLocked: true,
      storageStatus: "locked",
    },
    {
      id: "M-2",
      code: "ZIN0001",
      name: "ZINCOVIT",
      batch: "ZB1",
      mrp: 110,
      gst: 12,
      stock: 20,
      expiry: "2027-05",
      rack: "",
      box_no: "Branded", // legacy category marker, NOT a physical box!
    },
  ];

  // Match by stable code even if name spacing/suffix differs slightly
  const byId = medSupa.resolveExistingMedicineStorageLocation(inventory, {
    code: "ACA0002",
    name: "ACARDIS 40 TAB",
  });
  assert.deepEqual(byId, {
    rack: "1",
    box_no: "Box-1",
    code: "ACA0002",
    medicineId: "ACA0002",
    isLocked: true,
  });

  // Legacy 'Branded'/'Generic' marker in box_no must resolve to unassigned (null)
  const legacyMarkerOnly = medSupa.resolveExistingMedicineStorageLocation(inventory, {
    code: "ZIN0001",
    name: "ZINCOVIT",
  });
  assert.equal(legacyMarkerOnly, null);

  // Completely new medicine -> unassigned (null)
  const brandNew = medSupa.resolveExistingMedicineStorageLocation(inventory, {
    name: "DOLO 650",
    generic: "PARACETAMOL",
    company: "MICRO LABS",
  });
  assert.equal(brandNew, null);
});

test("PHASE 2.2 – Excel import parser succeeds without Rack/Box columns and yields clean unassigned rows", () => {
  const { baseMocks } = createFakeStoreDeps();
  const excelMod = loadTsModule("src/lib/inventory-excel.ts", baseMocks);

  const tsvNoLocation = [
    "Medicine Name\tMFR\tType\tPack\tBatch\tExpiry\tMRP\tP. Rate\tGST\tQty\tUnit",
    "DOLO 650\tMICRO LABS\tTablet\t15s\tDL2026\t2028-02\t34.50\t24.00\t12\t10\tTablet",
    "BENADRYL SYRUP\tJ&J\tSyrup\t100ML\tBN991\t2027-11\t145.00\t102.00\t12\t5\tBottle",
  ].join("\n");

  const parsed = excelMod.parseMedicinePastedText(tsvNoLocation);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].name, "DOLO 650");
  assert.equal(parsed[0].rack || "", "");
  assert.equal(parsed[0].box_no || "", "");
  assert.equal(parsed[1].name, "BENADRYL SYRUP");
  assert.equal(parsed[1].rack || "", "");
  assert.equal(parsed[1].box_no || "", "");
});

test("PHASE 2.3 – Static audit: store.ts, medicines.tsx, purchase.tsx, and MedicineImportModal.tsx never auto-assign or block on missing Rack/Box", () => {
  const storeSrc = fs.readFileSync(path.resolve(__dirname, "..", "src/lib/store.ts"), "utf8");
  const addMedSlice = storeSrc.slice(storeSrc.indexOf("async addMedicine("), storeSrc.indexOf("async updateMedicine("));
  const bulkAddSlice = storeSrc.slice(storeSrc.indexOf("async bulkAddMedicines("), storeSrc.indexOf("async bulkAddMedicines(") + 2500);

  assert.equal(addMedSlice.includes("resolveSmartStorageLocation"), false);
  assert.equal(bulkAddSlice.includes("allocateStorageLocationsBatch"), false);
  assert.ok(addMedSlice.includes("resolveExistingMedicineStorageLocation"));
  assert.ok(bulkAddSlice.includes("resolveExistingMedicineStorageLocation"));

  const updateMedSlice = storeSrc.slice(storeSrc.indexOf("async updateMedicine("), storeSrc.indexOf("async deleteMedicine("));
  assert.ok(updateMedSlice.includes("storageLocked"));
  assert.ok(updateMedSlice.includes("allowLockedStorageChange"));

  const medicinesSrc = fs.readFileSync(path.resolve(__dirname, "..", "src/routes/_app/medicines.tsx"), "utf8");
  assert.equal(medicinesSrc.includes("handleAutoAssignAll"), false);
  assert.equal(medicinesSrc.includes("handleAssignSingleMed"), false);
  assert.ok(medicinesSrc.includes("skipAutoStorage: true"));
  assert.ok(medicinesSrc.includes("Unassigned"));

  const purchaseSrc = fs.readFileSync(path.resolve(__dirname, "..", "src/routes/_app/purchase.tsx"), "utf8");
  assert.ok(purchaseSrc.includes("skipAutoStorage: true"));

  const importSrc = fs.readFileSync(path.resolve(__dirname, "..", "src/components/app/MedicineImportModal.tsx"), "utf8");
  assert.equal(importSrc.includes("Incomplete storage assignments"), false);
  assert.equal(importSrc.includes("handleAutoAssignAllModalRows"), false);
  assert.equal(importSrc.includes("allocateStorageLocationsBatch"), false);
  assert.equal(importSrc.includes("Reassign Boxes (6/box)"), false);
  assert.ok(importSrc.includes("resolveExistingMedicineStorageLocation"));
});

test("PHASE 2.4 – Runtime store addMedicine / bulkAddMedicines / updateMedicine preserve locks, reuse existing batch boxes & leave new medicines Unassigned", async () => {
  const noopAuditSupa = {
    sb_fetchAuditLogs: async () => ({ logs: [], error: null }),
    sb_insertAuditLog: async () => ({ error: null }),
  };
  const noopSuppliers = {
    sb_fetchSuppliers: async () => ({ suppliers: [], error: null }),
    sb_insertSupplier: async () => ({ error: null }),
    sb_updateSupplier: async () => ({ error: null }),
    sb_deleteSupplier: async () => ({ error: null }),
  };
  const noopCustomers = {
    sb_fetchCustomers: async () => ({ customers: [], error: null }),
    sb_insertCustomer: async () => ({ error: null }),
    sb_updateCustomer: async () => ({ error: null }),
    sb_deleteCustomer: async () => ({ error: null }),
    sb_bulkInsertCustomers: async () => ({ error: null }),
  };
  const { inserted, updated, baseMocks } = createFakeStoreDeps();
  const mocks = {
    ...baseMocks,
    "@/lib/audit-supabase": noopAuditSupa,
    "@/lib/suppliers-supabase": noopSuppliers,
    "@/lib/customers-supabase": noopCustomers,
    "@/lib/sales-supabase": {
      sb_fetchSales: async () => ({ sales: [], error: null }),
      sb_insertSale: async () => ({ error: null }),
      sb_updateSale: async () => ({ error: null }),
    },
    "@/lib/purchases-supabase": {
      sb_fetchPurchases: async () => ({ purchases: [], error: null }),
      sb_insertPurchase: async () => ({ error: null }),
      sb_updatePurchase: async () => ({ error: null }),
    },
    "@/lib/finance-supabase": {
      sb_fetchFinanceEntries: async () => ({ entries: [], error: null }),
      sb_insertFinanceEntry: async () => ({ error: null }),
      sb_updateFinanceEntry: async () => ({ error: null }),
      sb_deleteFinanceEntry: async () => ({ error: null }),
    },
    "@/lib/loans-supabase": {
      sb_fetchLoans: async () => ({ loans: [], error: null }),
      sb_insertLoan: async () => ({ error: null }),
      sb_updateLoan: async () => ({ error: null }),
    },
    "@/lib/employees-supabase": {
      sb_fetchEmployees: async () => ({ employees: [], error: null }),
      sb_insertEmployee: async () => ({ error: null }),
      sb_updateEmployee: async () => ({ error: null }),
      sb_deleteEmployee: async () => ({ error: null }),
    },
    "@/lib/gst-supabase": {
      sb_fetchGstProfile: async () => ({ profile: null, error: null }),
      sb_saveGstProfile: async () => ({ error: null }),
    },
    "@/lib/attendance-supabase": {
      sb_fetchAttendance: async () => ({ attendance: [], error: null }),
      sb_upsertAttendance: async () => ({ error: null }),
    },
    "@/lib/salary-supabase": {
      sb_fetchSalaryPayments: async () => ({ payments: [], error: null }),
      sb_insertSalaryPayment: async () => ({ error: null }),
    },
    "@/lib/sales-returns-supabase": {
      sb_fetchSalesReturns: async () => ({ returns: [], error: null }),
      sb_insertSalesReturn: async () => ({ error: null }),
    },
    "@/lib/purchase-returns-supabase": {
      sb_fetchPurchaseReturns: async () => ({ returns: [], error: null }),
      sb_insertPurchaseReturn: async () => ({ error: null }),
    },
  };

  // Seed browser globals for getCurrentTenantId() in Node test environment
  global.window = {};
  global.localStorage = {
    getItem: () => null,
    setItem: () => { },
  };
  global.sessionStorage = {
    getItem: (k) => (k === "rsp_auth_user" ? JSON.stringify({ id: "u-1", tenantId: "T_TEST_PHASE2", role: "Admin" }) : null),
    setItem: () => { },
  };

  // Seed store with a mock locked medicine before calling actions
  const storeMod = loadTsModule("src/lib/store.ts", mocks);

  // Merge a locked medicine batch 1 into store
  storeMod.actions.mergeMedicines([
    {
      id: "MED-LOCKED-1",
      code: "PAR0001",
      medicineId: "PAR0001",
      name: "PARACETAMOL 650",
      company: "GSK",
      batch: "BATCH-01",
      mrp: 30,
      cost: 20,
      gst: 5,
      stock: 50,
      expiry: "2027-09",
      type: "Tablet",
      rack: "1",
      box_no: "Box-4",
      storageLocked: true,
      storageStatus: "locked",
    },
  ]);

  // 1) Manual add of brand new medicine WITHOUT rack/box -> MUST remain Unassigned!
  const newRes = await storeMod.actions.addMedicine({
    name: "AMOXICILLIN 500",
    company: "CIPLA",
    batch: "AMX-01",
    mrp: 90,
    cost: 65,
    gst: 12,
    stock: 20,
    expiry: "2027-12",
    type: "Capsule",
  });
  assert.equal(newRes.error, null);
  assert.equal(newRes.medicine.rack || "", "");
  assert.equal(newRes.medicine.box_no || "", "");
  assert.equal(newRes.medicine.storageStatus, "unassigned");

  // 2) Add new batch of existing locked PARACETAMOL 650 -> MUST reuse Rack 1 / Box-4 and remain locked!
  const batch2Res = await storeMod.actions.addMedicine({
    code: "PAR0001",
    name: "PARACETAMOL 650",
    company: "GSK",
    batch: "BATCH-02",
    mrp: 32,
    cost: 21,
    gst: 5,
    stock: 40,
    expiry: "2028-03",
    type: "Tablet",
    rack: "9",     // Attempted conflicting rack should NOT override locked medicine's location
    box_no: "Box-99",
  });
  assert.equal(batch2Res.error, null);
  assert.equal(batch2Res.medicine.rack, "1");
  assert.equal(batch2Res.medicine.box_no, "Box-4");
  assert.equal(batch2Res.medicine.storageLocked, true);
  assert.equal(batch2Res.medicine.storageStatus, "locked");

  // 3) Bulk import of 2 items: 1 brand-new syrup + 1 new batch of PARACETAMOL 650
  const bulkRes = await storeMod.actions.bulkAddMedicines([
    {
      name: "COREX DX SYRUP",
      company: "PFIZER",
      batch: "CRX-01",
      mrp: 130,
      cost: 95,
      gst: 12,
      stock: 15,
      expiry: "2028-01",
      type: "Syrup",
    },
    {
      code: "PAR0001",
      name: "PARACETAMOL 650",
      company: "GSK",
      batch: "BATCH-03",
      mrp: 32,
      cost: 21,
      gst: 5,
      stock: 25,
      expiry: "2028-06",
      type: "Tablet",
    },
  ]);
  assert.equal(bulkRes.error, null);
  const corex = inserted.find((r) => r.name === "COREX DX SYRUP");
  const par3 = inserted.find((r) => r.batch === "BATCH-03");
  assert.equal(corex.rack, null);
  assert.equal(corex.box_no, null);
  assert.equal(par3.rack, "1");
  assert.equal(par3.box_no, "Box-4");

  // 4) Normal updateMedicine on locked medicine MUST NOT change rack/box unless explicitly authorized
  await storeMod.actions.updateMedicine("MED-LOCKED-1", {
    mrp: 35,
    rack: "8",
    box_no: "Box-88",
  });
  const lockedUpdate = updated[updated.length - 1];
  assert.equal(lockedUpdate.mrp, 35);
  assert.equal(lockedUpdate.rack, undefined);
  assert.equal(lockedUpdate.box_no, undefined);
});
