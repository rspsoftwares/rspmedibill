const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("os");
const path = require("path");
const ts = require("typescript");
const { DatabaseSync } = require("node:sqlite");
const { SqliteCatalogueStore, SQLITE_SCHEMA_VERSION } = require("../src/lib/sqlite-catalogue-store.cjs");

// Load pure TS ranking helper cleanly for parity comparison against local SQLite search
function loadRankingHelper() {
  const srcPath = path.join(process.cwd(), "src/lib/catalogue-search-engine.ts");
  let code = fs.readFileSync(srcPath, "utf8");
  code = code.replace(/import\s+\{\s*supabase\s*\}\s+from\s+"@\/lib\/supabase";/, "const supabase = {};");
  code = code.replace(/import\s+type\s+[^;]+;/g, "");
  const out = ts.transpileModule(code, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(require, mod, mod.exports);
  return mod.exports;
}

const { rankCataloguePriority7 } = loadRankingHelper();

// Mock Central Supabase Server state simulating triggers + sequence + tombstones
class MockSupabaseCatalogueServer {
  constructor(initialRecords = []) {
    this.seq = 0;
    this.rows = new Map();
    this.tombstones = [];
    this.failAfterBatches = Infinity;
    this.fullBatchCalls = 0;
    for (const r of initialRecords) {
      this.insertOrUpdate(r);
    }
  }

  insertOrUpdate(rec) {
    this.seq += 1;
    const now = new Date(1700000000000 + this.seq * 1000).toISOString();
    const row = {
      company_name: rec.marketing_company || rec.manufacturer || rec.brand_name,
      is_active: true,
      is_deleted: false,
      is_imported: true,
      is_edited: false,
      created_at: now,
      ...rec,
      updated_at: now,
      sync_version: this.seq,
    };
    this.rows.set(row.medicine_id, row);
    return row;
  }

  deactivate(medicineId) {
    const existing = this.rows.get(medicineId);
    if (!existing) return;
    this.seq += 1;
    const now = new Date(1700000000000 + this.seq * 1000).toISOString();
    this.rows.set(medicineId, {
      ...existing,
      is_active: false,
      is_deleted: false,
      updated_at: now,
      sync_version: this.seq,
    });
  }

  hardDelete(medicineId) {
    if (!this.rows.has(medicineId)) return;
    this.rows.delete(medicineId);
    this.seq += 1;
    const now = new Date(1700000000000 + this.seq * 1000).toISOString();
    this.tombstones.push({
      medicine_id: medicineId,
      deleted_at: now,
      sync_version: this.seq,
      reason: "hard_delete",
    });
  }

  fetchManifest() {
    let activeCount = 0;
    for (const r of this.rows.values()) {
      if (!r.is_deleted && r.is_active !== false) activeCount++;
    }
    return {
      active_count: activeCount,
      total_count: this.rows.size,
      max_sync_version: this.seq,
      latest_updated_at: new Date(1700000000000 + this.seq * 1000).toISOString(),
    };
  }

  fetchFullBatch(afterId, limit = 1500, maxSyncVersion = null) {
    this.fullBatchCalls += 1;
    if (this.fullBatchCalls > this.failAfterBatches) {
      throw new Error("Simulated network / app interruption mid-sync");
    }
    const eligible = Array.from(this.rows.values())
      .filter((r) => !r.is_deleted && r.is_active !== false)
      .filter((r) => (!afterId || r.medicine_id > afterId) && (!maxSyncVersion || r.sync_version <= maxSyncVersion))
      .sort((a, b) => (a.medicine_id < b.medicine_id ? -1 : a.medicine_id > b.medicine_id ? 1 : 0));

    const slice = eligible.slice(0, limit);
    const hasMore = eligible.length > limit;
    const maxVer = slice.reduce((m, r) => Math.max(m, r.sync_version), 0);
    return {
      items: slice,
      count: slice.length,
      has_more: hasMore,
      last_medicine_id: slice.length > 0 ? slice[slice.length - 1].medicine_id : afterId,
      batch_max_sync_version: maxVer,
    };
  }

  fetchDeltaBatch(sinceSyncVersion, limit = 1500) {
    const events = [];
    for (const r of this.rows.values()) {
      if (r.sync_version > sinceSyncVersion) {
        events.push({
          ev_sync_version: r.sync_version,
          ev_kind: r.is_deleted || !r.is_active ? "deactivate" : "upsert",
          medicine_id: r.medicine_id,
          row: r,
        });
      }
    }
    for (const t of this.tombstones) {
      if (t.sync_version > sinceSyncVersion) {
        events.push({
          ev_sync_version: t.sync_version,
          ev_kind: "delete",
          medicine_id: t.medicine_id,
          row: null,
        });
      }
    }
    events.sort((a, b) => a.ev_sync_version - b.ev_sync_version);
    const page = events.slice(0, limit);
    const upserts = [];
    const removals = [];
    for (const ev of page) {
      if (ev.ev_kind === "upsert") upserts.push(ev.row);
      else removals.push({ medicine_id: ev.medicine_id, reason: ev.ev_kind, sync_version: ev.ev_sync_version });
    }
    const nextVer = page.length > 0 ? page[page.length - 1].ev_sync_version : sinceSyncVersion;
    return {
      upserts,
      removals,
      next_sync_version: nextVer,
      has_more: events.length > limit,
    };
  }
}

// Reusable sync runner driving SqliteCatalogueStore (mirrors CatalogueSyncController & Kotlin Manager)
class SqliteSyncRunner {
  constructor(store, remote, batchSize = 500) {
    this.store = store;
    this.remote = remote;
    this.batchSize = batchSize;
    this.activeSync = null;
    this.isOnline = true;
  }

  sync(options = {}) {
    if (this.activeSync) return this.activeSync;
    const p = this._run(options).finally(() => {
      this.activeSync = null;
    });
    this.activeSync = p;
    return p;
  }

  async _run({ forceFull = false } = {}) {
    await Promise.resolve();
    if (!this.isOnline) {
      return { skippedOffline: true, meta: this.store.getMeta() };
    }
    let meta = this.store.getMeta();
    const manifest = this.remote.fetchManifest();
    const needsFull = forceFull || !meta.isInitialComplete || (manifest.active_count > 0 && this.store.count() === 0);

    if (needsFull) {
      let cursorId = forceFull ? null : meta.cursorMedicineId;
      let downloaded = forceFull ? 0 : meta.downloadedCount;
      let snapshotMax = meta.snapshotMaxVersion > 0 && cursorId ? meta.snapshotMaxVersion : manifest.max_sync_version;
      this.store.saveMeta({ totalExpected: manifest.active_count, cursorMedicineId: cursorId, downloadedCount: downloaded, snapshotMaxVersion: snapshotMax });

      let hasMore = true;
      while (hasMore) {
        const batch = this.remote.fetchFullBatch(cursorId, this.batchSize, snapshotMax || null);
        if (batch.items.length > 0) this.store.upsertBatch(batch.items);
        downloaded += batch.count;
        cursorId = batch.last_medicine_id;
        hasMore = batch.has_more && batch.count > 0;
        if (batch.batch_max_sync_version > snapshotMax) snapshotMax = batch.batch_max_sync_version;

        meta = this.store.saveMeta({
          cursorMedicineId: cursorId,
          downloadedCount: downloaded,
          snapshotMaxVersion: snapshotMax,
          totalExpected: Math.max(manifest.active_count, downloaded),
        });
        if (typeof optionsHook === "function") optionsHook({ downloaded, cursorId });
      }

      const finalCount = this.store.count();
      const ver = Math.max(snapshotMax, manifest.max_sync_version);
      meta = this.store.saveMeta({
        isInitialComplete: true,
        cursorMedicineId: null,
        lastSyncVersion: ver,
        lastSyncedAt: new Date().toISOString(),
        totalExpected: finalCount,
        downloadedCount: finalCount,
        localRecordCount: finalCount,
        catalogueVersion: `v${ver}`,
        lastError: null,
      });
    }

    // Incremental delta catchup
    let sinceVer = meta.lastSyncVersion || 0;
    let hasMoreDelta = true;
    while (hasMoreDelta) {
      const delta = this.remote.fetchDeltaBatch(sinceVer, this.batchSize);
      const map = new Map();
      for (const u of delta.upserts) {
        const prev = map.get(u.medicine_id);
        if (!prev || u.sync_version >= prev.sync_version) map.set(u.medicine_id, { kind: "upsert", sync_version: u.sync_version, row: u });
      }
      for (const r of delta.removals) {
        const prev = map.get(r.medicine_id);
        if (!prev || r.sync_version >= prev.sync_version) map.set(r.medicine_id, { kind: "remove", sync_version: r.sync_version });
      }
      const upserts = [];
      const deletes = [];
      for (const [id, ev] of map.entries()) {
        if (ev.kind === "upsert") upserts.push(ev.row);
        else deletes.push(id);
      }
      if (upserts.length > 0) this.store.upsertBatch(upserts);
      if (deletes.length > 0) this.store.deleteBatch(deletes);

      sinceVer = Math.max(sinceVer, delta.next_sync_version);
      hasMoreDelta = delta.has_more;
      const c = this.store.count();
      meta = this.store.saveMeta({
        lastSyncVersion: sinceVer,
        lastSyncedAt: new Date().toISOString(),
        localRecordCount: c,
        totalExpected: c,
        downloadedCount: c,
        catalogueVersion: `v${sinceVer}`,
      });
    }

    return { skippedOffline: false, meta };
  }
}

let optionsHook = null;

function makeSampleBatch(count) {
  const arr = [];
  const salts = ["Azithromycin", "Paracetamol", "Amoxicillin", "Pantoprazole", "Metformin", "Atorvastatin"];
  const forms = ["Tablet", "Capsule", "Syrup", "Injection", "Gel"];
  const mfrs = ["Cipla Ltd", "Sun Pharmaceutical", "Mankind Pharma", "Alkem Laboratories", "Dr Reddy's"];
  for (let i = 1; i <= count; i++) {
    const id = `CAT-${String(i).padStart(6, "0")}`;
    const salt = salts[i % salts.length];
    const mfr = mfrs[i % mfrs.length];
    const form = forms[i % forms.length];
    arr.push({
      medicine_id: id,
      brand_name: i === 42 ? "Dolo 650 Tablet" : `${salt} Brand ${i} ${form}`,
      drug_composition: `${salt} (${(i % 5 + 1) * 100} mg)`,
      strength: `${(i % 5 + 1) * 100} mg`,
      dosage_form: form,
      types: form,
      manufacturer: mfr,
      marketing_company: mfr,
      company_name: mfr,
      pack_size: "10 tablets",
      pack_unit: "1 strip",
      mrp_inr: 30 + (i % 150),
      therapeutic_class: "General Medicine",
    });
  }
  return arr;
}

test("Scenarios 1–5: Fresh full sync, crash/disconnect interruption mid-download, and resumable restart from cursor", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rsp-cat-sqlite-"));
  const dbPath = path.join(tmpDir, "catalogue.db");
  const server = new MockSupabaseCatalogueServer(makeSampleBatch(1200));

  try {
    // Scenarios 2, 3, 4: Interrupt after 1 batch of 400 (simulating app close / network loss)
    server.failAfterBatches = 1;
    let store1 = new SqliteCatalogueStore(dbPath);
    let runner1 = new SqliteSyncRunner(store1, server, 400);

    await assert.rejects(() => runner1.sync(), /Simulated network/);
    const midMeta = store1.getMeta();
    assert.equal(midMeta.isInitialComplete, false, "Must NOT claim initial sync complete when interrupted");
    assert.equal(midMeta.downloadedCount, 400, "First 400 records must be committed safely");
    assert.equal(midMeta.cursorMedicineId, "CAT-000400", "Cursor must persist last committed batch");
    assert.equal(store1.count(), 400);
    store1.close();

    // Scenario 5: Restart app, reconnect, and resume WITHOUT restarting from batch 0
    server.failAfterBatches = Infinity;
    const callsBeforeResume = server.fullBatchCalls;
    const store2 = new SqliteCatalogueStore(dbPath);
    const runner2 = new SqliteSyncRunner(store2, server, 400);
    await runner2.sync();

    const finalMeta = store2.getMeta();
    assert.equal(finalMeta.isInitialComplete, true);
    assert.equal(store2.count(), 1200, "All 1,200 records synced cleanly without duplicates");
    // Only remaining 2 data batches (+ terminating) needed, not all 3+ from start
    assert.equal(server.fullBatchCalls - callsBeforeResume, 2, "Resumed from CAT-000400 instead of restarting");
    store2.close();
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  }
});

test("Scenarios 6–9 & 14: Super Admin add/edit/deactivate/hard-delete propagate incrementally and tenant inventory stays untouched", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rsp-cat-delta-"));
  const dbPath = path.join(tmpDir, "catalogue_delta.db");
  const server = new MockSupabaseCatalogueServer(makeSampleBatch(300));

  try {
    const store = new SqliteCatalogueStore(dbPath);
    // Simulate separate tenant inventory table coexisting safely
    store.init();
    store.db.exec(`
      CREATE TABLE shop_medicines (id TEXT PRIMARY KEY, tenant_id TEXT, name TEXT, stock INTEGER, mrp REAL);
      INSERT INTO shop_medicines VALUES ('MED-1', 'T908675', 'Dolo 650 Tablet', 85, 34.50);
    `);

    const runner = new SqliteSyncRunner(store, server, 150);
    await runner.sync();
    assert.equal(store.count(), 300);
    const prevVer = store.getMeta().lastSyncVersion;

    // 6. Super Admin adds a new medicine
    server.insertOrUpdate({
      medicine_id: "CAT-999001",
      brand_name: "Augmentin 625 Duo",
      drug_composition: "Amoxycillin (500mg) + Clavulanic Acid (125mg)",
      strength: "625 mg",
      dosage_form: "Tablet",
      manufacturer: "GSK Pharmaceuticals",
      marketing_company: "GSK Pharmaceuticals",
    });

    // 7. Super Admin edits an existing medicine
    server.insertOrUpdate({
      medicine_id: "CAT-000042",
      brand_name: "Dolo 650 Tablet Revised",
      drug_composition: "Paracetamol (650 mg)",
      mrp_inr: 35.0,
    });

    // 8. Super Admin deactivates a medicine
    server.deactivate("CAT-000010");

    // 9. Super Admin hard-deletes a medicine (triggers tombstone)
    server.hardDelete("CAT-000020");

    // Sync incrementally ONLY changed rows (no full download)
    const fullCallsSnapshot = server.fullBatchCalls;
    await runner.sync();
    assert.equal(server.fullBatchCalls, fullCallsSnapshot, "Incremental sync must never re-run full batch download");
    assert.ok(store.getMeta().lastSyncVersion > prevVer);

    assert.ok(store.getById("CAT-999001"), "New medicine synced");
    assert.equal(store.getById("CAT-000042")?.brand_name, "Dolo 650 Tablet Revised", "Edited brand updated");
    assert.equal(store.getById("CAT-000010"), null, "Deactivated medicine excluded locally");
    assert.equal(store.getById("CAT-000020"), null, "Hard-deleted medicine removed via tombstone");
    assert.equal(store.count(), 299); // 300 + 1 added - 1 deactivated - 1 deleted

    // 14. Tenant inventory completely untouched
    const shopRow = store.db.prepare("SELECT * FROM shop_medicines WHERE id='MED-1'").get();
    assert.equal(shopRow.stock, 85);
    assert.equal(shopRow.mrp, 34.5);
    store.close();
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  }
});

test("Scenarios 10, 11, 12, 13 & Ranking Parity: Offline search, pagination, concurrent lock, v1->v2 migration, and 7-tier ranking", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rsp-cat-mig-"));
  const dbPath = path.join(tmpDir, "mig.db");

  try {
    // 13. Pre-create a v1 database to test non-destructive v1 -> v2 schema migration
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE medicine_catalogue (
        medicine_id TEXT PRIMARY KEY, brand_name TEXT NOT NULL, company_name TEXT, types TEXT,
        drug_composition TEXT, strength TEXT, component_in_pack TEXT, dosage_form TEXT,
        ethical_generic_classification TEXT, prescription_requirement TEXT, pack_size TEXT, pack_unit TEXT,
        mrp_inr REAL, manufacturer TEXT, marketing_company TEXT, therapeutic_class TEXT, listing_status TEXT,
        source_url TEXT, image_link TEXT, is_active INTEGER NOT NULL DEFAULT 1, is_imported INTEGER NOT NULL DEFAULT 0,
        is_edited INTEGER NOT NULL DEFAULT 0, is_deleted INTEGER NOT NULL DEFAULT 0, import_batch_id TEXT,
        created_at TEXT, updated_at TEXT, sync_version INTEGER NOT NULL DEFAULT 0,
        brand_name_lc TEXT NOT NULL, medicine_id_lc TEXT NOT NULL, drug_composition_lc TEXT NOT NULL DEFAULT '',
        company_name_lc TEXT NOT NULL DEFAULT '', manufacturer_lc TEXT NOT NULL DEFAULT '',
        marketing_company_lc TEXT NOT NULL DEFAULT '', strength_lc TEXT NOT NULL DEFAULT '', dosage_form_lc TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE catalogue_sync_meta (
        key TEXT PRIMARY KEY, schema_version INTEGER NOT NULL DEFAULT 1, is_initial_complete INTEGER NOT NULL DEFAULT 0,
        cursor_medicine_id TEXT, snapshot_max_version INTEGER NOT NULL DEFAULT 0, last_sync_version INTEGER NOT NULL DEFAULT 0,
        last_synced_at TEXT, total_expected INTEGER NOT NULL DEFAULT 0, downloaded_count INTEGER NOT NULL DEFAULT 0,
        local_record_count INTEGER NOT NULL DEFAULT 0, catalogue_version TEXT NOT NULL DEFAULT 'v0', last_error TEXT
      );
      CREATE TABLE catalogue_sync_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, level TEXT NOT NULL, message TEXT NOT NULL);
      INSERT INTO catalogue_sync_meta (key, schema_version, is_initial_complete) VALUES ('catalogue_meta', 1, 1);
      PRAGMA user_version = 1;
    `);
    legacy.close();

    const store = new SqliteCatalogueStore(dbPath);
    store.init();
    assert.equal(store.getUserVersion(), SQLITE_SCHEMA_VERSION, "Schema upgraded cleanly from v1 to v2");
    assert.equal(store.getMeta().schemaVersion, SQLITE_SCHEMA_VERSION);

    const rankingFixtures = [
      { medicine_id: "R-7", brand_name: "Omega Tabs", strength: "Azithro 500mg", dosage_form: "Tablet", manufacturer: "ABC" },
      { medicine_id: "R-6", brand_name: "Bio Health", drug_composition: "Zinc", manufacturer: "Azithro Remedies", marketing_company: "Azithro Remedies" },
      { medicine_id: "R-5", brand_name: "Zetamax", drug_composition: "Azithro 250mg", manufacturer: "Cipla" },
      { medicine_id: "R-4", brand_name: "Super Azithro Forte", drug_composition: "Salt B", manufacturer: "Sun" },
      { medicine_id: "AZITHRO-99", brand_name: "Some Other", drug_composition: "Salt C", manufacturer: "Other" },
      { medicine_id: "AZITHRO", brand_name: "Exact ID Match", drug_composition: "Salt D", manufacturer: "Other" },
      { medicine_id: "R-2", brand_name: "Azithro Plus", drug_composition: "Salt E", manufacturer: "Mankind" },
      { medicine_id: "R-1", brand_name: "Azithro", drug_composition: "Salt F", manufacturer: "Cipla" },
    ];
    store.upsertBatch(rankingFixtures);
    store.saveMeta({ isInitialComplete: true, downloadedCount: rankingFixtures.length, totalExpected: rankingFixtures.length });

    // 10. Offline search when network is disconnected
    const server = new MockSupabaseCatalogueServer([]);
    const runner = new SqliteSyncRunner(store, server, 100);
    runner.isOnline = false;
    const offRes = await runner.sync();
    assert.equal(offRes.skippedOffline, true);

    const localSearch = store.search("azithro", 20, 0);
    const referenceRanked = rankCataloguePriority7(rankingFixtures, "azithro", 20);
    assert.deepEqual(
      localSearch.items.map((x) => x.medicine_id),
      referenceRanked.map((x) => x.medicine_id),
      "Local SQLite search ranking must match central Supabase 7-tier ranking"
    );

    // 11. Pagination over large result sets without loading all matches
    store.upsertBatch(makeSampleBatch(60));
    const page1 = store.search("Brand", 10, 0);
    const page2 = store.search("Brand", 10, 10);
    assert.equal(page1.items.length, 10);
    assert.equal(page1.hasMore, true);
    assert.equal(page2.items.length, 10);
    assert.notEqual(page1.items[0].medicine_id, page2.items[0].medicine_id);

    // 12. Simultaneous duplicate sync prevention (single-flight lock)
    runner.isOnline = true;
    server.rows.clear();
    server.insertOrUpdate({ medicine_id: "CAT-DUP-1", brand_name: "Lock Test Med" });
    const pA = runner.sync();
    const pB = runner.sync();
    assert.equal(pA, pB, "Concurrent sync calls must coalesce into one active job");
    await pA;

    store.close();
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  }
});

test("Scenario 15: Real SQLite benchmark across 274,148 records measures insert throughput & offline search latency", () => {
  const TOTAL = 274148;
  const BATCH = 2000;

  const store = new SqliteCatalogueStore(":memory:");
  try {
    store.init();

    const insertStart = performance.now();
    const salts = ["Paracetamol", "Azithromycin", "Amoxycillin", "Pantoprazole", "Metformin", "Atorvastatin", "Cefixime", "Levocetirizine"];
    const mfrs = ["Cipla Ltd", "Sun Pharma", "Mankind Pharma", "Alkem Labs", "Abbott India", "Lupin Ltd"];
    const forms = ["Tablet", "Capsule", "Syrup", "Injection", "Ointment"];

    for (let offset = 0; offset < TOTAL; offset += BATCH) {
      const end = Math.min(TOTAL, offset + BATCH);
      const chunk = [];
      for (let i = offset + 1; i <= end; i++) {
        const salt = salts[i % salts.length];
        const mfr = mfrs[i % mfrs.length];
        const form = forms[i % forms.length];
        let brand = `${salt} Care ${i} ${form}`;
        let medId = `M-${String(i).padStart(7, "0")}`;
        if (i === 120000) brand = "Dolo 650";
        if (i === 240000) {
          brand = "Pan-D Capsule";
          medId = "ACA0002";
        }
        chunk.push({
          medicine_id: medId,
          brand_name: brand,
          drug_composition: `${salt} (${(i % 4 + 1) * 125} mg)`,
          strength: `${(i % 4 + 1) * 125} mg`,
          dosage_form: form,
          manufacturer: mfr,
          marketing_company: mfr,
          company_name: mfr,
          mrp_inr: 45.5,
        });
      }
      store.upsertBatch(chunk);
    }
    const insertElapsedMs = Math.round((performance.now() - insertStart) * 100) / 100;
    assert.equal(store.count(), TOTAL);

    const exactRes = store.search("Dolo 650", 20, 0);
    const prefixRes = store.search("Pan-D", 20, 0);
    const idRes = store.search("ACA0002", 20, 0);
    const partialRes = store.search("Care 15000", 20, 0);
    const compRes = store.search("Cefixime", 20, 0);
    const mfrRes = store.search("Mankind", 20, 0);

    assert.equal(exactRes.items[0].brand_name, "Dolo 650");
    assert.equal(prefixRes.items[0].medicine_id, "ACA0002");
    assert.equal(idRes.items[0].medicine_id, "ACA0002");
    assert.ok(partialRes.items.length > 0);
    assert.equal(compRes.items.length, 20);
    assert.equal(mfrRes.items.length, 20);

    console.log(
      "SQLITE_274K_BENCHMARK=" +
        JSON.stringify({
          records: TOTAL,
          insertMs: insertElapsedMs,
          exactMs: exactRes.elapsedMs,
          prefixMs: prefixRes.elapsedMs,
          medIdMs: idRes.elapsedMs,
          partialMs: partialRes.elapsedMs,
          compositionMs: compRes.elapsedMs,
          manufacturerMs: mfrRes.elapsedMs,
        })
    );

    assert.ok(exactRes.elapsedMs < 250, `Exact search took too long: ${exactRes.elapsedMs}ms`);
    assert.ok(prefixRes.elapsedMs < 250, `Prefix search took too long: ${prefixRes.elapsedMs}ms`);
    assert.ok(idRes.elapsedMs < 250, `ID search took too long: ${idRes.elapsedMs}ms`);
  } finally {
    store.close();
  }
});
