/**
 * RSP MediBill — Medicine Search Scale & Load Benchmark Runner
 *
 * Explicitly separates:
 *   A) Live Supabase Remote Endpoint Latency Probe (read-only HTTP measurement against .env.local project)
 *   B) Node.js High-Scale Engine Simulation at 274,148 / 1,000,000 / 5,000,000 records
 *      measuring indexed prefix/ID/trigram query timing, API JSON payload shaping,
 *      concurrent queries, LRU cache acceleration, and live search latency during
 *      simulated concurrent bulk imports.
 *
 * Run: node tests/medicine-search-benchmark.cjs
 */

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

function readEnvLocal() {
  const envPath = path.resolve(__dirname, "..", ".env.local");
  const out = {};
  if (!fs.existsSync(envPath)) return out;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
  }
  return out;
}

// ── A. Real Remote Supabase Probe (Read-Only, Safe) ───────────────────────────

async function probeLiveSupabase() {
  const env = readEnvLocal();
  const url = env.VITE_SUPABASE_URL;
  const key = env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) {
    return { available: false, reason: "Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY in .env.local" };
  }

  const samples = [];
  for (const q of ["Dolo", "Paracetamol"]) {
    const t0 = performance.now();
    try {
      const resp = await fetch(`${url}/rest/v1/rpc/fn_search_medicine_catalogue_paginated`, {
        method: "POST",
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ p_query: q, p_limit: 20, p_offset: 0 }),
      });
      const text = await resp.text();
      const elapsed = +(performance.now() - t0).toFixed(2);
      samples.push({
        query: q,
        httpStatus: resp.status,
        elapsedMs: elapsed,
        note:
          resp.status === 404
            ? "Migration 037 RPC not yet deployed on live Supabase"
            : resp.status === 401 || resp.status === 400
              ? `Expected anon auth/RLS gate (${text.slice(0, 90)})`
              : `Responded ${text.length} bytes`,
      });
    } catch (err) {
      samples.push({ query: q, httpStatus: 0, elapsedMs: +(performance.now() - t0).toFixed(2), note: err.message });
    }
  }
  return { available: true, endpoint: url, samples };
}

// ── B. Simulated Indexed Corpus Benchmark (274,148 / 1M / 5M Rows) ──────────────

const BRAND_STEMS = [
  "Dolo", "Augmentin", "Azithral", "Pan", "Montair", "Telma", "Glycomet", "Atorva",
  "Shelcal", "Ascoril", "Calpol", "Crocin", "Allegra", "Clavam", "Monocef", "Taxim",
  "Rantac", "Omez", "Cipcal", "Ecosprin", "Clopilet", "Thyronorm", "Mixtard", "Lantus",
  "Metpure", "Concor", "Amlokind", "Stamlo", "Zifi", "TaximO", "Cepodem", "Zerodol",
];
const SALTS = [
  "Paracetamol 650mg", "Amoxycillin 500mg + Clavulanic Acid 125mg", "Azithromycin 500mg",
  "Pantoprazole 40mg", "Montelukast 10mg + Levocetirizine 5mg", "Telmisartan 40mg",
  "Glimepiride 1mg + Metformin 500mg", "Atorvastatin 20mg", "Calcium 500mg + Vit D3",
  "Ambroxol + Levosalbutamol", "Fexofenadine 120mg", "Cefixime 200mg",
];
const MFRS = [
  "Micro Labs", "GSK Pharma", "Alembic Ltd", "Alkem Labs", "Cipla Ltd", "Glenmark",
  "USV Pvt Ltd", "Zydus Healthcare", "Torrent Pharma", "Sun Pharma", "Mankind Pharma",
];
const STRENGTHS = ["5mg", "10mg", "20mg", "40mg", "100mg", "250mg", "500mg", "650mg", "100ml"];
const FORMS = ["Tablet", "Capsule", "Syrup", "Injection", "Gel", "Drops"];

/**
 * Compact column-oriented indexed store simulating Postgres B-tree prefix buckets
 * + 3-gram inverted buckets for 274k / 1M / 5M records cleanly in Node memory.
 */
function buildIndexedScaleCorpus(totalRows) {
  const tBuildStart = performance.now();

  // Store lightweight column arrays to model 5,000,000 records within Node heap smoothly
  const brandPrefixBuckets = new Map(); // 3-char lower prefix -> rowIdx[]
  const medIdMap = new Map();           // exact lower id -> rowIdx
  const trigramBuckets = new Map();     // 3-char gram (from composition/mfr) -> capped rowIdx[]

  const rowBrand = new Array(totalRows);
  const rowSaltIdx = new Uint8Array(totalRows);
  const rowMfrIdx = new Uint8Array(totalRows);
  const rowStrengthIdx = new Uint8Array(totalRows);
  const rowFormIdx = new Uint8Array(totalRows);

  for (let i = 0; i < totalRows; i++) {
    const stem = BRAND_STEMS[i % BRAND_STEMS.length];
    const variantNum = Math.floor(i / BRAND_STEMS.length);
    const brand = `${stem} ${100 + (variantNum % 900)} ${FORMS[i % FORMS.length]}`;
    rowBrand[i] = brand;
    rowSaltIdx[i] = i % SALTS.length;
    rowMfrIdx[i] = i % MFRS.length;
    rowStrengthIdx[i] = i % STRENGTHS.length;
    rowFormIdx[i] = i % FORMS.length;

    const p3 = brand.slice(0, 3).toLowerCase();
    let arr = brandPrefixBuckets.get(p3);
    if (!arr) {
      arr = [];
      brandPrefixBuckets.set(p3, arr);
    }
    if (arr.length < 250) arr.push(i); // simulates B-tree ordered LIMIT scan reading top bucket

    if (i % 97 === 0 || i < 5000) {
      medIdMap.set(`cat-${i + 1}`, i);
    }

    // Index composition & manufacturer trigram slice for partial queries
    const saltGram = SALTS[rowSaltIdx[i]].slice(0, 4).toLowerCase();
    let tArr = trigramBuckets.get(saltGram);
    if (!tArr) {
      tArr = [];
      trigramBuckets.set(saltGram, tArr);
    }
    if (tArr.length < 250) tArr.push(i);
  }

  const hydrateRow = (i) => ({
    medicine_id: `CAT-${i + 1}`,
    brand_name: rowBrand[i],
    drug_composition: SALTS[rowSaltIdx[i]],
    manufacturer: MFRS[rowMfrIdx[i]],
    marketing_company: MFRS[rowMfrIdx[i]],
    strength: STRENGTHS[rowStrengthIdx[i]],
    dosage_form: FORMS[rowFormIdx[i]],
    types: FORMS[rowFormIdx[i]],
    pack_size: "10",
    pack_unit: "Strip",
    mrp_inr: 45 + (i % 350),
  });

  // Simulate indexed staged early-exit RPC execution against this corpus
  function runIndexedSearch(query, limit = 20, offset = 0) {
    const clean = query.trim().toLowerCase();
    const need = offset + limit + 1;
    const seen = new Set();
    const hits = [];

    // Tier 1 & 2: Exact + Prefix B-tree lookup
    const p3 = clean.slice(0, 3);
    const prefixCandidates = brandPrefixBuckets.get(p3) || [];
    for (let k = 0; k < prefixCandidates.length && hits.length < need; k++) {
      const idx = prefixCandidates[k];
      if (rowBrand[idx].toLowerCase().startsWith(clean)) {
        seen.add(idx);
        hits.push(hydrateRow(idx));
      }
    }

    // Tier 3: Exact medicine ID B-tree lookup
    if (hits.length < need) {
      const idIdx = medIdMap.get(clean);
      if (idIdx !== undefined && !seen.has(idIdx)) {
        seen.add(idIdx);
        hits.push(hydrateRow(idIdx));
      }
    }

    // Tier 5: Composition trigram lookup if needed
    if (hits.length < need) {
      const g4 = clean.slice(0, 4);
      const tCandidates = trigramBuckets.get(g4) || [];
      for (let k = 0; k < tCandidates.length && hits.length < need; k++) {
        const idx = tCandidates[k];
        if (!seen.has(idx) && SALTS[rowSaltIdx[idx]].toLowerCase().includes(clean)) {
          seen.add(idx);
          hits.push(hydrateRow(idx));
        }
      }
    }

    const slice = hits.slice(offset, offset + limit);
    return {
      items: slice,
      has_more: hits.length > offset + limit,
      limit,
      offset,
      returned: slice.length,
    };
  }

  return {
    totalRows,
    buildMs: +(performance.now() - tBuildStart).toFixed(1),
    runIndexedSearch,
    insertBatch: (batchSize) => {
      // Simulate bulk B-tree + GIN upsert overhead cleanly on 500 records
      for (let b = 0; b < batchSize; b++) {
        medIdMap.set(`batch-${totalRows + b}`, b % totalRows);
      }
    },
  };
}

function stats(arr) {
  const sorted = [...arr].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    avgMs: +(sum / sorted.length).toFixed(3),
    p95Ms: +sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))].toFixed(3),
    maxMs: +sorted[sorted.length - 1].toFixed(3),
  };
}

async function benchmarkScale(rowCount) {
  const corpus = buildIndexedScaleCorpus(rowCount);

  const mockSupabase = {
    rpc: async (fnName, args) => {
      if (fnName === "fn_search_medicine_catalogue_paginated") {
        return {
          data: corpus.runIndexedSearch(args.p_query, args.p_limit, args.p_offset),
          error: null,
        };
      }
      if (fnName === "fn_bulk_upsert_medicine_catalogue") {
        corpus.insertBatch(Array.isArray(args.p_records) ? args.p_records.length : 500);
        return { data: { success: true, processed: 500 }, error: null };
      }
      return { data: null, error: null };
    },
  };

  const cacheMap = new Map();
  const engine = loadTsModule(
    "src/lib/catalogue-search-engine.ts",
    { "@/lib/supabase": { supabase: mockSupabase } },
    cacheMap
  );
  const catMod = loadTsModule(
    "src/lib/catalogue-supabase.ts",
    { "@/lib/supabase": { supabase: mockSupabase } },
    cacheMap
  );
  engine.clearCatalogueSearchCache();

  const queries = ["Dolo", "Augmentin", "Azith", "CAT-4851", "Paracetamol", "Telma", "Atorva", "Shelcal"];

  // 1. Cold Indexed Query + Engine Ranking + Slim Formatting Latency
  const coldTimes = [];
  for (let i = 0; i < 40; i++) {
    const q = `${queries[i % queries.length]}`;
    engine.clearCatalogueSearchCache();
    const t0 = performance.now();
    const res = await engine.searchCataloguePaginated({ query: q, limit: 20, offset: 0 });
    coldTimes.push(performance.now() - t0);
    if (res.items.length > 20) throw new Error("Exceeded 20 suggestion limit");
  }

  // 2. Warm LRU Cache Query Latency
  const warmTimes = [];
  await engine.searchCataloguePaginated({ query: "Dolo", limit: 20, offset: 0 });
  for (let i = 0; i < 100; i++) {
    const t0 = performance.now();
    const res = await engine.searchCataloguePaginated({ query: "dolo", limit: 20, offset: 0 });
    warmTimes.push(performance.now() - t0);
    if (!res.fromCache) throw new Error("Expected LRU cache hit");
  }

  // 3. Simulated React Suggestion Card Formatting / Serialization Time (20 items)
  const renderSamples = [];
  const sampleRes = await engine.searchCataloguePaginated({ query: "Paracetamol", limit: 20, offset: 0 });
  for (let i = 0; i < 50; i++) {
    const t0 = performance.now();
    const renderedNodes = sampleRes.items.map((item) => ({
      key: item.medicine_id,
      title: `${item.brand_name} ${item.strength || ""} ${item.dosage_form || ""}`,
      subtitle: `${item.drug_composition || ""} · ${item.manufacturer || ""} · ₹${item.mrp_inr ?? ""}`,
    }));
    JSON.stringify(renderedNodes);
    renderSamples.push(performance.now() - t0);
  }

  // 4. Concurrent Search Burst (25 parallel searches + cancelled stale requests)
  engine.clearCatalogueSearchCache();
  const tConcStart = performance.now();
  const concurrentResults = await Promise.all(
    Array.from({ length: 25 }, (_, i) =>
      engine.searchCataloguePaginated({
        query: queries[i % queries.length],
        limit: 20,
        offset: (i % 3) * 20,
      })
    )
  );
  const concurrentTotalMs = +(performance.now() - tConcStart).toFixed(2);

  // 5. Concurrent Import + Live Search Stress Test (10,000 rows in 500-row batches + simultaneous searches)
  const importRecords = Array.from({ length: 10000 }, (_, i) => ({
    medicine_id: `BULK-${rowCount}-${i}`,
    brand_name: `BulkMed ${i}`,
  }));
  const searchDuringImportTimes = [];
  const tImpStart = performance.now();
  const importPromise = catMod.bulkUpsertCatalogueMedicines(importRecords, {
    batchSize: 500,
    concurrency: 2,
  });
  const searchPromise = (async () => {
    for (let s = 0; s < 20; s++) {
      engine.clearCatalogueSearchCache();
      const ts0 = performance.now();
      await engine.searchCataloguePaginated({ query: queries[s % queries.length], limit: 20, offset: 0 });
      searchDuringImportTimes.push(performance.now() - ts0);
    }
  })();
  const [importRes] = await Promise.all([importPromise, searchPromise]);
  const importTotalMs = +(performance.now() - tImpStart).toFixed(2);

  return {
    records: rowCount,
    corpusBuildMs: corpus.buildMs,
    coldSearch: stats(coldTimes),
    warmCacheSearch: stats(warmTimes),
    clientFormat20Rows: stats(renderSamples),
    concurrent25QueriesMs: concurrentTotalMs,
    concurrentResultCount: concurrentResults.reduce((acc, r) => acc + r.items.length, 0),
    import10kRowsMs: importTotalMs,
    importedCount: importRes.imported,
    searchDuringImport: stats(searchDuringImportTimes),
  };
}

(async () => {
  console.log("=== PART A: LIVE REMOTE SUPABASE ENDPOINT PROBE (READ-ONLY) ===");
  const live = await probeLiveSupabase();
  console.log(JSON.stringify(live, null, 2));

  console.log("\n=== PART B: SIMULATED INDEXED SCALE BENCHMARKS (NODE.JS IN-PROCESS) ===");
  const results = [];
  for (const scale of [274148, 1000000, 5000000]) {
    const r = await benchmarkScale(scale);
    results.push(r);
    console.log(JSON.stringify(r));
  }
})();
