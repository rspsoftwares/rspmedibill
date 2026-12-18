/**
 * RSP MediBill — Catalogue Sync Progress Calculation & Status Transition Tests
 *
 * Verifies exact progress calculation & status transitions in `src/lib/catalogue-sync-engine.ts`:
 * 1. Manifest-based total record count (no hardcoded totals)
 * 2. Percentage = (downloaded / total) * 100 & remaining = Math.max(0, total - downloaded)
 * 3. Prematurely truncated batch (e.g. 1,000 / 3,777,070) NEVER shows 100% or 0 remaining or stays Syncing
 * 4. PostgREST fallback uses <= 900 limit so 1,000-row PostgREST caps never stop batch #1 prematurely
 * 5. Never shows 100% until all required records are committed to local storage
 * 6. Shows Syncing only while sync runs; Completed / Up to date after verified commit
 * 7. Handles empty catalogues, failed batches, paused/resumed downloads, and incremental delta syncs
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

function loadSyncEngine(supabaseMock) {
  const defaultSupabaseMock = supabaseMock || {
    supabase: {
      rpc: async () => ({ data: null, error: { code: "PGRST202", message: "not found" } }),
      from: () => {
        throw new Error("Unexpected table call");
      },
    },
  };
  return loadTsModule("src/lib/catalogue-sync-engine.ts", {
    "@/lib/supabase": defaultSupabaseMock,
    "@/lib/catalogue-supabase": {},
  });
}

class MemoryLocalStore {
  constructor() {
    this.rows = new Map();
    this.meta = {
      key: "catalogue_meta",
      schemaVersion: 1,
      isInitialComplete: false,
      cursorMedicineId: null,
      snapshotMaxVersion: 0,
      lastSyncVersion: 0,
      lastSyncedAt: null,
      totalExpected: 0,
      downloadedCount: 0,
      localRecordCount: 0,
      catalogueVersion: "v0",
      lastError: null,
    };
    this.logs = [];
  }
  async init() {}
  async getMeta() {
    return { ...this.meta };
  }
  async saveMeta(patch) {
    this.meta = { ...this.meta, ...patch, key: "catalogue_meta" };
    return { ...this.meta };
  }
  async upsertBatch(records) {
    let written = 0;
    for (const r of records) {
      if (r.is_deleted || r.is_active === false) this.rows.delete(r.medicine_id);
      else {
        this.rows.set(r.medicine_id, r);
        written++;
      }
    }
    return written;
  }
  async deleteBatch(ids) {
    let c = 0;
    for (const id of ids) {
      if (this.rows.delete(id)) c++;
    }
    return c;
  }
  async search() {
    return { items: [], hasMore: false, elapsedMs: 0 };
  }
  async getVariants() {
    return [];
  }
  async getById(id) {
    return this.rows.get(id) || null;
  }
  async count() {
    return this.rows.size;
  }
  async getMaxMedicineId() {
    if (this.rows.size === 0) return null;
    const keys = Array.from(this.rows.keys()).sort();
    return keys[keys.length - 1] || null;
  }
  async appendLog(entry) {
    this.logs.unshift(entry);
  }
  async getLogs(limit = 50) {
    return this.logs.slice(0, limit);
  }
  async clearAll() {
    this.rows.clear();
    await this.saveMeta({
      isInitialComplete: false,
      cursorMedicineId: null,
      downloadedCount: 0,
      totalExpected: 0,
      localRecordCount: 0,
      lastSyncVersion: 0,
      lastSyncedAt: null,
      lastError: null,
    });
  }
}

function makeRows(startIdx, count, syncVersionStart = 1) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const n = startIdx + i;
    out.push({
      medicine_id: `MED-${String(n).padStart(7, "0")}`,
      brand_name: `Medicine ${n}`,
      is_active: true,
      is_deleted: false,
      sync_version: syncVersionStart + i,
    });
  }
  return out;
}

test("1. calculateSyncProgress math matches formula and guards premature 100%", () => {
  const { calculateSyncProgress } = loadSyncEngine();

  // Exact scenario reported in production bug: 1,000 / 3,777,070 uncommitted
  const p = calculateSyncProgress({
    downloaded: 1000,
    total: 3777070,
    isCommittedComplete: false,
  });
  assert.equal(p.downloaded, 1000);
  assert.equal(p.total, 3777070);
  assert.equal(p.remaining, 3776070);
  assert.equal(p.percent, 0.03); // (1000 / 3777070) * 100 = 0.02647 -> 0.03%

  // Full count downloaded BEFORE commit verified: must stay strictly < 100%
  const uncommittedFull = calculateSyncProgress({
    downloaded: 3777070,
    total: 3777070,
    isCommittedComplete: false,
  });
  assert.equal(uncommittedFull.remaining, 0);
  assert.equal(uncommittedFull.percent, 99.99);

  // After local storage commit verified: transitions cleanly to 100%
  const committedFull = calculateSyncProgress({
    downloaded: 3777070,
    total: 3777070,
    isCommittedComplete: true,
  });
  assert.equal(committedFull.remaining, 0);
  assert.equal(committedFull.percent, 100);

  // Empty catalogue
  assert.deepEqual(
    calculateSyncProgress({ downloaded: 0, total: 0, isCommittedComplete: false }),
    { downloaded: 0, total: 0, remaining: 0, percent: 0 }
  );
  assert.deepEqual(
    calculateSyncProgress({ downloaded: 0, total: 0, isCommittedComplete: true }),
    { downloaded: 0, total: 0, remaining: 0, percent: 100 }
  );
});

test("2. Premature batch truncation (1,000 / 3,777,070) stays incomplete with 0.03%, 3,776,070 remaining, and isSyncing=false", async () => {
  const { CatalogueSyncController } = loadSyncEngine();
  const store = new MemoryLocalStore();
  const history = [];

  const remote = {
    async fetchManifest() {
      return {
        active_count: 3777070,
        total_count: 3777070,
        max_sync_version: 3777070,
        latest_updated_at: "2026-12-17T00:00:00.000Z",
      };
    },
    async fetchFullBatch() {
      const batch = makeRows(1, 1000, 1);
      return {
        items: batch,
        count: 1000,
        has_more: false, // simulates buggy/truncated stream ending at 1,000
        last_medicine_id: batch[batch.length - 1].medicine_id,
        batch_max_sync_version: 1000,
      };
    },
    async fetchDeltaBatch() {
      throw new Error("Incremental delta must NOT run when initial full download is incomplete");
    },
  };

  const controller = new CatalogueSyncController(store, remote, 1500);
  controller.subscribe((s) => history.push({ ...s }));
  const finalStatus = await controller.sync({ reason: "manual" });

  assert.equal(finalStatus.isInitialComplete, false);
  assert.equal(finalStatus.isSyncing, false);
  assert.equal(finalStatus.phase, "error");
  assert.equal(finalStatus.downloaded, 1000);
  assert.equal(finalStatus.total, 3777070);
  assert.equal(finalStatus.remaining, 3776070);
  assert.equal(finalStatus.percent, 0.03);

  // Verify NO emitted snapshot ever claimed 100% or remaining === 0 during or after
  for (const snap of history) {
    if (snap.total === 3777070) {
      assert.ok(snap.percent < 100, `Unexpected 100% snapshot: ${JSON.stringify(snap)}`);
      assert.equal(snap.downloaded + snap.remaining, snap.total);
    }
  }
});

test("3. Batch-by-batch full sync keeps downloaded/total/remaining/percent synchronized and shows 100% only after commit", async () => {
  const { CatalogueSyncController } = loadSyncEngine();
  const store = new MemoryLocalStore();
  const TOTAL = 4000;
  const allRows = makeRows(1, TOTAL, 1);
  const snapshots = [];

  const remote = {
    async fetchManifest() {
      return {
        active_count: TOTAL,
        total_count: TOTAL,
        max_sync_version: TOTAL,
        latest_updated_at: "2026-12-17T00:00:00.000Z",
      };
    },
    async fetchFullBatch({ afterMedicineId, limit }) {
      const start = afterMedicineId
        ? allRows.findIndex((r) => r.medicine_id > afterMedicineId)
        : 0;
      const items = start >= 0 ? allRows.slice(start, start + limit) : [];
      const hasMore = start >= 0 && start + items.length < allRows.length;
      return {
        items,
        count: items.length,
        has_more: hasMore,
        last_medicine_id: items.length > 0 ? items[items.length - 1].medicine_id : afterMedicineId,
        batch_max_sync_version: items.length > 0 ? items[items.length - 1].sync_version : 0,
      };
    },
    async fetchDeltaBatch({ sinceSyncVersion }) {
      return {
        upserts: [],
        removals: [],
        next_sync_version: sinceSyncVersion,
        latest_updated_at: "2026-12-17T00:00:00.000Z",
        has_more: false,
      };
    },
  };

  const controller = new CatalogueSyncController(store, remote, 1500);
  controller.subscribe((s) => snapshots.push({ ...s }));
  const finalStatus = await controller.sync({ reason: "first_launch" });

  // Inspect downloading snapshots (deduplicating log-only re-emissions at the same downloaded count)
  const downloadSnaps = snapshots.filter((s) => s.phase === "downloading_full");
  for (const s of downloadSnaps) {
    assert.equal(s.downloaded + s.remaining, s.total);
    assert.ok(s.percent < 100, "Downloading snapshots must stay < 100% before commit");
    assert.equal(s.isSyncing, true);
  }

  const distinctSteps = [];
  for (const s of downloadSnaps) {
    const prev = distinctSteps[distinctSteps.length - 1];
    if (!prev || prev.d !== s.downloaded) {
      distinctSteps.push({ d: s.downloaded, t: s.total, r: s.remaining, p: s.percent, syncing: s.isSyncing });
    }
  }

  assert.deepEqual(
    distinctSteps,
    [
      { d: 0, t: 4000, r: 4000, p: 0, syncing: true },
      { d: 1500, t: 4000, r: 2500, p: 37.5, syncing: true },
      { d: 3000, t: 4000, r: 1000, p: 75, syncing: true },
      { d: 4000, t: 4000, r: 0, p: 99.99, syncing: true }, // Must NOT be 100% until final saveMeta commit completes
    ]
  );

  // Final committed snapshot
  assert.equal(finalStatus.phase, "up_to_date");
  assert.equal(finalStatus.statusLabel, "Catalogue Ready – Up to date");
  assert.equal(finalStatus.isSyncing, false);
  assert.equal(finalStatus.isInitialComplete, true);
  assert.equal(finalStatus.downloaded, 4000);
  assert.equal(finalStatus.total, 4000);
  assert.equal(finalStatus.remaining, 0);
  assert.equal(finalStatus.percent, 100);
});

test("4. PostgREST fallback caps limit <= 900 so 1,000-row Supabase server limits never trigger false has_more=false", async () => {
  let requestedLimit = null;
  const rows1000 = makeRows(1, 1000, 1);

  const builder = {
    select() { return builder; },
    eq() { return builder; },
    order() { return builder; },
    gt() { return builder; },
    limit(n) {
      requestedLimit = n;
      // Simulate Supabase PostgREST db_max_rows=1000 cap returning at most 1000 rows even when more exist
      return Promise.resolve({ data: rows1000.slice(0, Math.min(n, 1000)), error: null });
    },
  };

  const { SUPABASE_CATALOGUE_REMOTE } = loadSyncEngine({
    supabase: {
      rpc: async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } }),
      from: () => builder,
    },
  });

  const batch = await SUPABASE_CATALOGUE_REMOTE.fetchFullBatch({
    afterMedicineId: null,
    limit: 1500,
    maxSyncVersion: null,
  });

  assert.ok(requestedLimit <= 901, `Fallback limit ${requestedLimit} must stay <= 901 inside PostgREST 1,000 cap`);
  assert.equal(batch.count, 900);
  assert.equal(batch.has_more, true);
});

test("5. Empty catalogue, pause/resume mid-download, failed batch, and incremental delta sync transitions", async () => {
  const { CatalogueSyncController } = loadSyncEngine();

  // 5a. Empty catalogue completes cleanly with 0/0, 0 remaining, 100%
  {
    const store = new MemoryLocalStore();
    const remote = {
      async fetchManifest() {
        return { active_count: 0, total_count: 0, max_sync_version: 0, latest_updated_at: null };
      },
      async fetchFullBatch() {
        throw new Error("Should not fetch batches for empty catalogue");
      },
      async fetchDeltaBatch() {
        return { upserts: [], removals: [], next_sync_version: 0, latest_updated_at: null, has_more: false };
      },
    };
    const ctrl = new CatalogueSyncController(store, remote, 1500);
    const res = await ctrl.sync({ reason: "first_launch" });
    assert.equal(res.phase, "up_to_date");
    assert.equal(res.statusLabel, "Catalogue Ready – Up to date");
    assert.equal(res.isSyncing, false);
    assert.equal(res.isInitialComplete, true);
    assert.equal(res.downloaded, 0);
    assert.equal(res.total, 0);
    assert.equal(res.remaining, 0);
    assert.equal(res.percent, 100);
  }

  // 5b. Failed batch & resumed download + incremental delta update
  {
    const store = new MemoryLocalStore();
    const allRows = makeRows(1, 300, 1);
    let failOnBatch2 = true;
    let deltaCalled = false;

    const remote = {
      async fetchManifest() {
        return { active_count: 300, total_count: 300, max_sync_version: 300, latest_updated_at: "2026-12-17T00:00:00Z" };
      },
      async fetchFullBatch({ afterMedicineId }) {
        if (afterMedicineId && failOnBatch2) {
          throw new Error("Network connection lost");
        }
        const start = afterMedicineId ? allRows.findIndex((r) => r.medicine_id > afterMedicineId) : 0;
        const items = allRows.slice(start, start + 100);
        return {
          items,
          count: items.length,
          has_more: start + items.length < allRows.length,
          last_medicine_id: items[items.length - 1].medicine_id,
          batch_max_sync_version: items[items.length - 1].sync_version,
        };
      },
      async fetchDeltaBatch({ sinceSyncVersion }) {
        deltaCalled = true;
        return {
          upserts: sinceSyncVersion === 300
            ? [{ medicine_id: "MED-0000301", brand_name: "Delta New Med", is_active: true, is_deleted: false, sync_version: 301 }]
            : [],
          removals: [],
          next_sync_version: 301,
          latest_updated_at: "2026-12-17T01:00:00Z",
          has_more: false,
        };
      },
    };

    const ctrl = new CatalogueSyncController(store, remote, 100);
    // Speed up retry delays for test determinism
    ctrl.withRetry = async (fn) => fn();

    const failed = await ctrl.sync({ reason: "first_launch" });
    assert.equal(failed.phase, "error");
    assert.equal(failed.statusLabel, "Partially Available – Paused");
    assert.equal(failed.isSyncing, false);
    assert.equal(failed.isInitialComplete, false);
    assert.equal(ctrl.isOfflineSearchReady(), true, "Batch 1 records must stay searchable even after batch 2 fails");
    assert.equal(ctrl.isCatalogueComplete(), false);
    assert.equal(failed.downloaded, 100);
    assert.equal(failed.total, 300);
    assert.equal(failed.remaining, 200);
    assert.equal(failed.percent, 33.33);

    // Resume from committed cursor (100/300 -> completes 300/300 + applies delta 301)
    failOnBatch2 = false;
    const resumed = await ctrl.sync({ reason: "online_restored" });
    assert.equal(deltaCalled, true);
    assert.equal(resumed.phase, "up_to_date");
    assert.equal(resumed.statusLabel, "Catalogue Ready – Up to date");
    assert.equal(resumed.isSyncing, false);
    assert.equal(resumed.isInitialComplete, true);
    assert.equal(resumed.downloaded, 301);
    assert.equal(resumed.total, 301);
    assert.equal(resumed.remaining, 0);
    assert.equal(resumed.percent, 100);
  }

  // 5c. Explicit pauseSync() mid-download stops syncing, keeps accurate partial progress, and resumes cleanly
  {
    const store = new MemoryLocalStore();
    const allRows = makeRows(1, 300, 1);
    let batchCount = 0;

    let ctrl;
    const remote = {
      async fetchManifest() {
        return { active_count: 300, total_count: 300, max_sync_version: 300, latest_updated_at: "2026-12-17T00:00:00Z" };
      },
      async fetchFullBatch({ afterMedicineId }) {
        batchCount++;
        if (batchCount === 2) {
          ctrl.pauseSync();
        }
        const start = afterMedicineId ? allRows.findIndex((r) => r.medicine_id > afterMedicineId) : 0;
        const items = allRows.slice(start, start + 100);
        return {
          items,
          count: items.length,
          has_more: start + items.length < allRows.length,
          last_medicine_id: items[items.length - 1].medicine_id,
          batch_max_sync_version: items[items.length - 1].sync_version,
        };
      },
      async fetchDeltaBatch({ sinceSyncVersion }) {
        return { upserts: [], removals: [], next_sync_version: sinceSyncVersion, latest_updated_at: "2026-12-17T00:00:00Z", has_more: false };
      },
    };

    ctrl = new CatalogueSyncController(store, remote, 100);
    const paused = await ctrl.sync({ reason: "manual" });
    assert.equal(paused.phase, "paused");
    assert.equal(paused.statusLabel, "Partially Available – Paused");
    assert.equal(paused.isSyncing, false);
    assert.equal(paused.isInitialComplete, false);
    assert.equal(paused.downloaded, 100);
    assert.equal(paused.total, 300);
    assert.equal(paused.remaining, 200);
    assert.equal(paused.percent, 33.33);

    const finished = await ctrl.sync({ reason: "manual" });
    assert.equal(finished.phase, "up_to_date");
    assert.equal(finished.statusLabel, "Catalogue Ready – Up to date");
    assert.equal(finished.isSyncing, false);
    assert.equal(finished.downloaded, 300);
    assert.equal(finished.remaining, 0);
    assert.equal(finished.percent, 100);
  }
});

test("6. Legacy 1,000-record local store automatically resumes remaining records WITHOUT resetting existing 1,000 records", async () => {
  const { CatalogueSyncController } = loadSyncEngine();
  const store = new MemoryLocalStore();
  const initial1000 = makeRows(1, 1000, 0);
  await store.upsertBatch(initial1000);
  await store.saveMeta({
    isInitialComplete: true, // Legacy buggy state from pre-fix build
    cursorMedicineId: null,
    totalExpected: 1000,
    downloadedCount: 1000,
    localRecordCount: 1000,
    lastSyncVersion: 0,
    lastSyncedAt: "2026-12-17T00:00:00Z",
  });

  const all4500 = makeRows(1, 4500, 0);
  const requestedAfterCursors = [];
  const snapshots = [];

  const remote = {
    async fetchManifest() {
      return { active_count: 4500, total_count: 4500, max_sync_version: 0, latest_updated_at: null };
    },
    async fetchFullBatch({ afterMedicineId, limit }) {
      requestedAfterCursors.push(afterMedicineId);
      const start = afterMedicineId ? all4500.findIndex((r) => r.medicine_id > afterMedicineId) : 0;
      const safeLimit = Math.min(limit, 900);
      const items = start >= 0 ? all4500.slice(start, start + safeLimit) : [];
      return {
        items,
        count: items.length,
        has_more: start >= 0 && start + items.length < all4500.length,
        last_medicine_id: items.length > 0 ? items[items.length - 1].medicine_id : afterMedicineId,
        batch_max_sync_version: 0,
      };
    },
    async fetchDeltaBatch() {
      return { upserts: [], removals: [], next_sync_version: 0, latest_updated_at: "2026-12-17T01:00:00Z", has_more: false };
    },
  };

  let clearCalled = false;
  store.clearAll = async () => {
    clearCalled = true;
  };

  const ctrl = new CatalogueSyncController(store, remote, 1000);
  ctrl.subscribe((s) => snapshots.push({ ...s }));
  const finalStatus = await ctrl.sync({ reason: "app_launch" });

  assert.equal(clearCalled, false, "Existing 1,000 records must NEVER be cleared/reset");
  assert.equal(requestedAfterCursors[0], "MED-0001000", "Must resume directly after existing 1,000th medicine_id");
  assert.equal(await store.count(), 4500, "All 4,500 records must exist without duplicates");
  assert.equal(finalStatus.isInitialComplete, true);
  assert.equal(finalStatus.statusLabel, "Catalogue Ready – Up to date");
  assert.equal(finalStatus.percent, 100);
  assert.equal(finalStatus.remaining, 0);

  const midDownload = snapshots.find((s) => s.phase === "downloading_full" && s.downloaded > 1000 && s.downloaded < 4500);
  assert.ok(midDownload, "Must emit progressive Partially Available – Syncing states");
  assert.equal(midDownload.statusLabel, "Partially Available – Syncing");
  assert.equal(midDownload.isInitialComplete, false);
});

test("7. PostgREST fallback pagination without Migration 038 fetches multi-batch (>1,000 rows) reliably across 404/schema-cache RPC errors", async () => {
  const allRows = makeRows(1, 2300, 0);

  const createTableQuery = () => {
    let afterId = null;
    let limitCount = 900;
    const q = {
      select() { return q; },
      eq() { return q; },
      order() { return q; },
      gt(col, val) {
        if (col === "medicine_id") afterId = val;
        return q;
      },
      limit(n) {
        limitCount = n;
        return q;
      },
      then(onFulfilled, onRejected) {
        const start = afterId ? allRows.findIndex((r) => r.medicine_id > afterId) : 0;
        // PostgREST max_rows=1000 cap simulated
        const effectiveN = Math.min(limitCount, 1000);
        const rows = start >= 0 ? allRows.slice(start, start + effectiveN) : [];
        return Promise.resolve({ data: rows, error: null }).then(onFulfilled, onRejected);
      },
    };
    return q;
  };

  const { SUPABASE_CATALOGUE_REMOTE } = loadSyncEngine({
    supabase: {
      rpc: async () => ({
        data: null,
        error: { status: 404, message: "Could not find the function public.fn_sync_catalogue_full_batch in the schema cache" },
      }),
      from: () => createTableQuery(),
    },
  });

  const collected = [];
  let cursor = null;
  let hasMore = true;
  while (hasMore) {
    const batch = await SUPABASE_CATALOGUE_REMOTE.fetchFullBatch({
      afterMedicineId: cursor,
      limit: 1000,
      maxSyncVersion: null,
    });
    collected.push(...batch.items);
    cursor = batch.last_medicine_id;
    hasMore = batch.has_more;
  }

  assert.equal(collected.length, 2300, "Fallback pagination without 038 must fetch all 2,300 rows (900 + 900 + 500)");
  assert.equal(new Set(collected.map((x) => x.medicine_id)).size, 2300, "No duplicate records across fallback batches");
});
