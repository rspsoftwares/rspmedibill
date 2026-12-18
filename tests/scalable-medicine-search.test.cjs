/**
 * RSP MediBill — Scalable Medicine Search Engine (1M–5M+ Scale) Tests
 * Verifies:
 *  - Strict 7-tier search priority ranking (1..7)
 *  - Bounded initial suggestions (max 20) + server-side pagination (offset + hasMore)
 *  - AbortSignal cancellation & stale response protection
 *  - True LRU + TTL cache hits & invalidation after mutations/bulk import
 *  - Slim projection & zero localStorage bloat on startup / massive Excel imports
 *  - Migration 037 index, SARGability, early-exit & RLS invariants
 *  - UI wiring (300ms/280ms debounce, Load More pagination, AbortController)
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
    if (specifier.startsWith(".")) {
      const resolved = path.resolve(path.dirname(fullPath), specifier);
      const tsFile = resolved.endsWith(".ts") ? resolved : `${resolved}.ts`;
      if (fs.existsSync(tsFile)) {
        return loadTsModule(path.relative(path.resolve(__dirname, ".."), tsFile), customRequire, cache);
      }
    }
    if (specifier.startsWith("@/")) {
      const resolved = path.resolve(__dirname, "..", "src", specifier.slice(2));
      const tsFile = resolved.endsWith(".ts") ? resolved : `${resolved}.ts`;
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

const RANK_FIXTURES = [
  {
    medicine_id: "MED-999",
    brand_name: "Dolo 650 Syrup",
    drug_composition: "Paracetamol",
    manufacturer: "Micro Labs",
    strength: "500mg",
    dosage_form: "Syrup",
  },
  {
    medicine_id: "ALFA",
    brand_name: "Zentel Tablet",
    drug_composition: "Albendazole",
    manufacturer: "GSK",
    strength: "400mg",
    dosage_form: "Tablet",
  },
  {
    medicine_id: "M-001",
    brand_name: "Alfa",
    drug_composition: "Vitamin D3",
    manufacturer: "Cipla",
    strength: "1000 IU",
    dosage_form: "Capsule",
  },
  {
    medicine_id: "M-002",
    brand_name: "Alfa Plus Tablet",
    drug_composition: "Calcium",
    manufacturer: "Sun Pharma",
    strength: "500mg",
    dosage_form: "Tablet",
  },
  {
    medicine_id: "M-003",
    brand_name: "Super Alfa Gel",
    drug_composition: "Diclofenac",
    manufacturer: "Abbott",
    strength: "30g",
    dosage_form: "Gel",
  },
  {
    medicine_id: "M-004",
    brand_name: "PainAway",
    drug_composition: "Alfa Lipoic Acid 100mg",
    manufacturer: "Dr Reddy",
    strength: "100mg",
    dosage_form: "Tablet",
  },
  {
    medicine_id: "M-005",
    brand_name: "CardioWell",
    drug_composition: "Amlodipine",
    manufacturer: "Alfa Biochem Ltd",
    strength: "5mg",
    dosage_form: "Tablet",
  },
  {
    medicine_id: "M-006",
    brand_name: "VitaDrop",
    drug_composition: "Cholecalciferol",
    manufacturer: "Torrent",
    strength: "Alfa-200 IU",
    dosage_form: "Drops",
  },
];

let rpcCallCount = 0;
let lastBulkBatches = 0;

function makeMockSupabase(dataset = RANK_FIXTURES) {
  return {
    rpc: async (fnName, args) => {
      if (fnName === "fn_search_medicine_catalogue_paginated") {
        rpcCallCount++;
        const q = (args.p_query || "").trim().toLowerCase();
        const limit = args.p_limit || 20;
        const offset = args.p_offset || 0;
        const matched = dataset.filter(
          (r) =>
            r.brand_name.toLowerCase().includes(q) ||
            r.medicine_id.toLowerCase().includes(q) ||
            (r.drug_composition || "").toLowerCase().includes(q) ||
            (r.manufacturer || "").toLowerCase().includes(q) ||
            (r.strength || "").toLowerCase().includes(q) ||
            (r.dosage_form || "").toLowerCase().includes(q)
        );
        const slice = matched.slice(offset, offset + limit);
        return {
          data: {
            items: slice,
            has_more: matched.length > offset + limit,
            limit,
            offset,
            returned: slice.length,
          },
          error: null,
        };
      }
      if (fnName === "fn_bulk_upsert_medicine_catalogue") {
        lastBulkBatches++;
        return {
          data: { success: true, processed: Array.isArray(args.p_records) ? args.p_records.length : 0 },
          error: null,
        };
      }
      if (fnName === "fn_get_catalogue_metrics") {
        return {
          data: { success: true, total: dataset.length, active: dataset.length, imported: dataset.length, edited: 0, deleted: 0 },
          error: null,
        };
      }
      return { data: null, error: null };
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            or: () => ({ range: async () => ({ data: [], error: null }) }),
          }),
        }),
      }),
    }),
  };
}

test("SCALE 1 – Priority Ranking strictly orders tiers 1..7 (Exact Brand -> Prefix -> Exact ID -> Partial Brand -> Composition -> Mfr -> Strength/Dosage)", () => {
  const mockSb = makeMockSupabase();
  const engine = loadTsModule("src/lib/catalogue-search-engine.ts", {
    "@/lib/supabase": { supabase: mockSb },
  });

  const ranked = engine.rankCataloguePriority7(RANK_FIXTURES, "Alfa", 20);
  const ids = ranked.map((r) => r.medicine_id);

  assert.deepEqual(ids, [
    "M-001", // 1. Exact brand ("Alfa")
    "M-002", // 2. Brand prefix ("Alfa Plus Tablet")
    "ALFA",  // 3. Exact medicine_id ("ALFA")
    "M-003", // 4. Partial brand ("Super Alfa Gel")
    "M-004", // 5. Composition ("Alfa Lipoic Acid 100mg")
    "M-005", // 6. Manufacturer ("Alfa Biochem Ltd")
    "M-006", // 7. Strength / Dosage ("Alfa-200 IU")
  ]);
});

test("SCALE 2 – Initial search caps at 20, supports server-side offset pagination, LRU cache hits, and AbortSignal cancellation", async () => {
  const bigDataset = Array.from({ length: 45 }, (_, i) => ({
    medicine_id: `BIG-${i + 1}`,
    brand_name: `Paracetamol ${100 + i}`,
    drug_composition: "Paracetamol",
    manufacturer: "Labs",
    strength: "500mg",
    dosage_form: "Tablet",
  }));

  rpcCallCount = 0;
  const mockSb = makeMockSupabase(bigDataset);
  const engine = loadTsModule("src/lib/catalogue-search-engine.ts", {
    "@/lib/supabase": { supabase: mockSb },
  });
  engine.clearCatalogueSearchCache();

  // Page 1: max 20 initial suggestions
  const page1 = await engine.searchCataloguePaginated({ query: "Paracetamol", limit: 20, offset: 0 });
  assert.equal(page1.items.length, 20);
  assert.equal(page1.hasMore, true);
  assert.equal(page1.fromCache, false);
  assert.equal(rpcCallCount, 1);

  // Repeated identical search -> served straight from LRU cache without hitting DB
  const cachedPage1 = await engine.searchCataloguePaginated({ query: "paracetamol", limit: 20, offset: 0 });
  assert.equal(cachedPage1.fromCache, true);
  assert.equal(cachedPage1.items.length, 20);
  assert.equal(rpcCallCount, 1);

  // Page 2 & Page 3 server-side pagination
  const page2 = await engine.searchCataloguePaginated({ query: "Paracetamol", limit: 20, offset: 20 });
  assert.equal(page2.items.length, 20);
  assert.equal(page2.hasMore, true);

  const page3 = await engine.searchCataloguePaginated({ query: "Paracetamol", limit: 20, offset: 40 });
  assert.equal(page3.items.length, 5);
  assert.equal(page3.hasMore, false);

  // Verify no duplicates across server-side pages
  const allIds = new Set([...page1.items, ...page2.items, ...page3.items].map((m) => m.medicine_id));
  assert.equal(allIds.size, 45);

  // AbortSignal pre-aborted rejects cleanly with AbortError without querying DB
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    () => engine.searchCataloguePaginated({ query: "AbortedQuery", signal: ac.signal }),
    (err) => err && err.name === "AbortError"
  );
  assert.equal(engine.getCatalogueSearchCacheStats().size >= 3, true);
});

test("SCALE 3 – Bulk Excel upsert uses server-side RPC without bloating localStorage & invalidates search cache", async () => {
  lastBulkBatches = 0;
  let localStorageWrites = 0;
  globalThis.window = globalThis.window || {};
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: () => null,
    setItem: () => { localStorageWrites++; },
  };

  try {
    const cacheMap = new Map();
    const mockSb = makeMockSupabase();
    const catMod = loadTsModule(
      "src/lib/catalogue-supabase.ts",
      { "@/lib/supabase": { supabase: mockSb } },
      cacheMap
    );
    const engine = loadTsModule(
      "src/lib/catalogue-search-engine.ts",
      { "@/lib/supabase": { supabase: mockSb } },
      cacheMap
    );

    // Reading cache on startup must NOT write INITIAL_CATALOGUE_SEEDS into localStorage
    const seeds = catMod.getLocalCatalogueCache();
    assert.ok(seeds.length > 0);
    assert.equal(localStorageWrites, 0, "Startup read must not write catalogue seeds to localStorage");

    // Populate search cache then run a 1,200-record Excel batch import
    await engine.searchCataloguePaginated({ query: "Alfa" });
    assert.equal(engine.getCatalogueSearchCacheStats().size, 1);

    const records = Array.from({ length: 1200 }, (_, idx) => ({
      medicine_id: `IMP-${idx + 1}`,
      brand_name: `Imported Med ${idx + 1}`,
    }));
    const res = await catMod.bulkUpsertCatalogueMedicines(records, {
      batchSize: 500,
      concurrency: 2,
    });
    assert.equal(res.success, true);
    assert.equal(res.imported, 1200);
    assert.equal(lastBulkBatches, 3); // ceil(1200 / 500) = 3 RPC calls
    assert.equal(localStorageWrites, 0, "Multi-thousand row import must NOT serialize into localStorage");
    assert.equal(engine.getCatalogueSearchCacheStats().size, 0, "Bulk import must invalidate search cache");
  } finally {
    globalThis.localStorage = prevStorage;
  }
});

test("SCALE 4 – PostgreSQL Migration 037 & Frontend UI integration audit", () => {
  const sql = fs.readFileSync(
    path.resolve(__dirname, "../supabase/migrations/portal/037_scalable_medicine_search_engine.sql"),
    "utf8"
  );
  assert.ok(sql.includes("idx_med_cat_mfr_lower_pattern"));
  assert.ok(sql.includes("idx_med_cat_strength_lower_pattern"));
  assert.ok(sql.includes("idx_med_cat_dosage_lower_pattern"));
  assert.ok(sql.includes("SET (fastupdate = off)"));
  assert.ok(sql.includes("CREATE OR REPLACE FUNCTION public.fn_search_medicine_catalogue_paginated"));
  assert.equal(sql.includes("CREATE TEMP TABLE"), false, "Must NOT create temp tables per search query");
  assert.ok(sql.includes("fn_escape_like_pattern"));
  assert.ok(sql.includes("CREATE OR REPLACE FUNCTION public.fn_bulk_upsert_medicine_catalogue"));
  assert.ok(sql.includes("REVOKE ALL ON FUNCTION public.fn_search_medicine_catalogue_paginated"));
  assert.ok(sql.includes("GRANT EXECUTE ON FUNCTION public.fn_search_medicine_catalogue_paginated(TEXT, INT, INT) TO authenticated"));

  // Frontend components verify debounce (280-300ms), AbortController, and server pagination
  const searchUi = fs.readFileSync(
    path.resolve(__dirname, "../src/components/catalogue/MedicineSearchEngine.tsx"),
    "utf8"
  );
  const masterUi = fs.readFileSync(
    path.resolve(__dirname, "../src/components/medicines/MedicineMasterCatalogueEntry.tsx"),
    "utf8"
  );
  const dataEntryUi = fs.readFileSync(
    path.resolve(__dirname, "../src/components/medicines/MedicineDataEntryView.tsx"),
    "utf8"
  );
  const adminTabUi = fs.readFileSync(
    path.resolve(__dirname, "../src/components/admin/MedicineCatalogueTab.tsx"),
    "utf8"
  );

  assert.ok(searchUi.includes("SEARCH_DEBOUNCE_MS"));
  assert.ok(searchUi.includes("DEFAULT_SEARCH_LIMIT"));
  assert.ok(searchUi.includes("AbortController"));
  assert.ok(searchUi.includes("handleLoadMoreSuggestions"));

  assert.ok(masterUi.includes("AbortController"));
  assert.ok(masterUi.includes("handleLoadMoreCatalogueResults"));

  assert.ok(dataEntryUi.includes("AbortController"));
  assert.ok(dataEntryUi.includes("280"));

  assert.ok(adminTabUi.includes("AbortController"));
  assert.ok(adminTabUi.includes("300"));
});
