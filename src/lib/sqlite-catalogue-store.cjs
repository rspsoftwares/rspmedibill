/**
 * Runnable SQLite Local Catalogue Store & 7-Tier Ranked Search
 *
 * Uses Node.js built-in `node:sqlite` (DatabaseSync) to execute the exact
 * relational schema, B-tree indexes, WAL configuration, schema migrations,
 * transactional batch upserts, tombstone deletions, and 7-tier ranked search
 * matching both Android SQLite (`MedicineCatalogueDbHelper.kt`) and Web IndexedDB.
 */

const { DatabaseSync } = require("node:sqlite");

const SQLITE_SCHEMA_VERSION = 2;

function escapeLike(input) {
  return String(input || "").replace(/[\\%_]/g, "\\$&");
}

function normalizeRow(raw) {
  if (!raw || typeof raw !== "object") return null;
  const medId = typeof raw.medicine_id === "string" ? raw.medicine_id.trim() : "";
  const brand = typeof raw.brand_name === "string" ? raw.brand_name.trim() : "";
  if (!medId || !brand) return null;

  const mrpNum =
    raw.mrp_inr !== null && raw.mrp_inr !== undefined && raw.mrp_inr !== ""
      ? Number(raw.mrp_inr)
      : null;

  return {
    medicine_id: medId,
    brand_name: brand,
    company_name: raw.company_name ?? null,
    types: raw.types ?? null,
    drug_composition: raw.drug_composition ?? null,
    strength: raw.strength ?? null,
    component_in_pack: raw.component_in_pack ?? null,
    dosage_form: raw.dosage_form ?? null,
    ethical_generic_classification: raw.ethical_generic_classification ?? null,
    prescription_requirement: raw.prescription_requirement ?? null,
    pack_size: raw.pack_size ?? null,
    pack_unit: raw.pack_unit ?? null,
    mrp_inr: mrpNum !== null && Number.isFinite(mrpNum) && mrpNum >= 0 ? mrpNum : null,
    manufacturer: raw.manufacturer ?? null,
    marketing_company: raw.marketing_company ?? null,
    therapeutic_class: raw.therapeutic_class ?? null,
    listing_status: raw.listing_status ?? null,
    source_url: raw.source_url ?? null,
    image_link: raw.image_link ?? null,
    is_active: raw.is_active === false || raw.is_active === 0 ? 0 : 1,
    is_imported: raw.is_imported ? 1 : 0,
    is_edited: raw.is_edited ? 1 : 0,
    is_deleted: raw.is_deleted === true || raw.is_deleted === 1 ? 1 : 0,
    import_batch_id: raw.import_batch_id ?? null,
    created_at: raw.created_at || new Date().toISOString(),
    updated_at: raw.updated_at || new Date().toISOString(),
    sync_version: Number(raw.sync_version) || 0,
    brand_name_lc: brand.toLowerCase(),
    medicine_id_lc: medId.toLowerCase(),
    drug_composition_lc: (raw.drug_composition || "").trim().toLowerCase(),
    company_name_lc: (raw.company_name || "").trim().toLowerCase(),
    manufacturer_lc: (raw.manufacturer || "").trim().toLowerCase(),
    marketing_company_lc: (raw.marketing_company || "").trim().toLowerCase(),
    strength_lc: (raw.strength || "").trim().toLowerCase(),
    dosage_form_lc: (raw.dosage_form || "").trim().toLowerCase(),
  };
}

class SqliteCatalogueStore {
  constructor(dbPath = ":memory:") {
    this.dbPath = dbPath;
    this.db = null;
    this.upsertStmt = null;
    this.deleteStmt = null;
  }

  init() {
    if (this.db) return;
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA temp_store = MEMORY;
      PRAGMA cache_size = -32000;
    `);
    this.migrate();
    this.prepareStatements();
  }

  getUserVersion() {
    const row = this.db.prepare("PRAGMA user_version").get();
    return Number(row.user_version) || 0;
  }

  migrate() {
    const current = this.getUserVersion();
    if (current < 1) {
      this.db.exec(`
        BEGIN;
        CREATE TABLE IF NOT EXISTS medicine_catalogue (
          medicine_id TEXT PRIMARY KEY,
          brand_name TEXT NOT NULL,
          company_name TEXT,
          types TEXT,
          drug_composition TEXT,
          strength TEXT,
          component_in_pack TEXT,
          dosage_form TEXT,
          ethical_generic_classification TEXT,
          prescription_requirement TEXT,
          pack_size TEXT,
          pack_unit TEXT,
          mrp_inr REAL,
          manufacturer TEXT,
          marketing_company TEXT,
          therapeutic_class TEXT,
          listing_status TEXT,
          source_url TEXT,
          image_link TEXT,
          is_active INTEGER NOT NULL DEFAULT 1,
          is_imported INTEGER NOT NULL DEFAULT 0,
          is_edited INTEGER NOT NULL DEFAULT 0,
          is_deleted INTEGER NOT NULL DEFAULT 0,
          import_batch_id TEXT,
          created_at TEXT,
          updated_at TEXT,
          sync_version INTEGER NOT NULL DEFAULT 0,
          brand_name_lc TEXT NOT NULL,
          medicine_id_lc TEXT NOT NULL,
          drug_composition_lc TEXT NOT NULL DEFAULT '',
          company_name_lc TEXT NOT NULL DEFAULT '',
          manufacturer_lc TEXT NOT NULL DEFAULT '',
          marketing_company_lc TEXT NOT NULL DEFAULT '',
          strength_lc TEXT NOT NULL DEFAULT '',
          dosage_form_lc TEXT NOT NULL DEFAULT ''
        );

        CREATE INDEX IF NOT EXISTS idx_sql_cat_active_brand ON medicine_catalogue(is_active, is_deleted, brand_name_lc);
        CREATE INDEX IF NOT EXISTS idx_sql_cat_active_medid ON medicine_catalogue(is_active, is_deleted, medicine_id_lc);
        CREATE INDEX IF NOT EXISTS idx_sql_cat_active_comp ON medicine_catalogue(is_active, is_deleted, drug_composition_lc);
        CREATE INDEX IF NOT EXISTS idx_sql_cat_active_mfr ON medicine_catalogue(is_active, is_deleted, manufacturer_lc);
        CREATE INDEX IF NOT EXISTS idx_sql_cat_active_mkt ON medicine_catalogue(is_active, is_deleted, marketing_company_lc);
        CREATE INDEX IF NOT EXISTS idx_sql_cat_active_compname ON medicine_catalogue(is_active, is_deleted, company_name_lc);
        CREATE INDEX IF NOT EXISTS idx_sql_cat_active_strength ON medicine_catalogue(is_active, is_deleted, strength_lc);
        CREATE INDEX IF NOT EXISTS idx_sql_cat_active_dosage ON medicine_catalogue(is_active, is_deleted, dosage_form_lc);
        CREATE INDEX IF NOT EXISTS idx_sql_cat_sync_ver ON medicine_catalogue(sync_version);

        CREATE VIRTUAL TABLE IF NOT EXISTS medicine_catalogue_fts USING fts5(
          medicine_id,
          brand_name,
          drug_composition,
          company_name,
          manufacturer,
          marketing_company,
          strength,
          dosage_form,
          content='medicine_catalogue',
          content_rowid='rowid',
          tokenize='trigram'
        );

        CREATE TRIGGER IF NOT EXISTS trg_sql_cat_fts_ai AFTER INSERT ON medicine_catalogue BEGIN
          INSERT INTO medicine_catalogue_fts(
            rowid, medicine_id, brand_name, drug_composition, company_name,
            manufacturer, marketing_company, strength, dosage_form
          ) VALUES (
            new.rowid, new.medicine_id, new.brand_name, COALESCE(new.drug_composition, ''),
            COALESCE(new.company_name, ''), COALESCE(new.manufacturer, ''),
            COALESCE(new.marketing_company, ''), COALESCE(new.strength, ''), COALESCE(new.dosage_form, '')
          );
        END;

        CREATE TRIGGER IF NOT EXISTS trg_sql_cat_fts_ad AFTER DELETE ON medicine_catalogue BEGIN
          INSERT INTO medicine_catalogue_fts(
            medicine_catalogue_fts, rowid, medicine_id, brand_name, drug_composition, company_name,
            manufacturer, marketing_company, strength, dosage_form
          ) VALUES (
            'delete', old.rowid, old.medicine_id, old.brand_name, COALESCE(old.drug_composition, ''),
            COALESCE(old.company_name, ''), COALESCE(old.manufacturer, ''),
            COALESCE(old.marketing_company, ''), COALESCE(old.strength, ''), COALESCE(old.dosage_form, '')
          );
        END;

        CREATE TRIGGER IF NOT EXISTS trg_sql_cat_fts_au AFTER UPDATE ON medicine_catalogue BEGIN
          INSERT INTO medicine_catalogue_fts(
            medicine_catalogue_fts, rowid, medicine_id, brand_name, drug_composition, company_name,
            manufacturer, marketing_company, strength, dosage_form
          ) VALUES (
            'delete', old.rowid, old.medicine_id, old.brand_name, COALESCE(old.drug_composition, ''),
            COALESCE(old.company_name, ''), COALESCE(old.manufacturer, ''),
            COALESCE(old.marketing_company, ''), COALESCE(old.strength, ''), COALESCE(old.dosage_form, '')
          );
          INSERT INTO medicine_catalogue_fts(
            rowid, medicine_id, brand_name, drug_composition, company_name,
            manufacturer, marketing_company, strength, dosage_form
          ) VALUES (
            new.rowid, new.medicine_id, new.brand_name, COALESCE(new.drug_composition, ''),
            COALESCE(new.company_name, ''), COALESCE(new.manufacturer, ''),
            COALESCE(new.marketing_company, ''), COALESCE(new.strength, ''), COALESCE(new.dosage_form, '')
          );
        END;

        CREATE TABLE IF NOT EXISTS catalogue_sync_meta (
          key TEXT PRIMARY KEY,
          schema_version INTEGER NOT NULL DEFAULT 1,
          is_initial_complete INTEGER NOT NULL DEFAULT 0,
          cursor_medicine_id TEXT,
          snapshot_max_version INTEGER NOT NULL DEFAULT 0,
          last_sync_version INTEGER NOT NULL DEFAULT 0,
          last_synced_at TEXT,
          total_expected INTEGER NOT NULL DEFAULT 0,
          downloaded_count INTEGER NOT NULL DEFAULT 0,
          local_record_count INTEGER NOT NULL DEFAULT 0,
          catalogue_version TEXT NOT NULL DEFAULT 'v0',
          last_error TEXT
        );

        CREATE TABLE IF NOT EXISTS catalogue_sync_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          at TEXT NOT NULL,
          level TEXT NOT NULL,
          message TEXT NOT NULL
        );

        PRAGMA user_version = 1;
        COMMIT;
      `);
    }

    if (current < 2) {
      // Safe non-destructive migration v1 -> v2 (adds composite active+brand index + FTS5 trigram index)
      this.db.exec(`
        BEGIN;
        CREATE INDEX IF NOT EXISTS idx_sql_cat_active_brand
          ON medicine_catalogue(is_active, is_deleted, brand_name_lc);
        CREATE INDEX IF NOT EXISTS idx_sql_cat_active_medid
          ON medicine_catalogue(is_active, is_deleted, medicine_id_lc);
        CREATE INDEX IF NOT EXISTS idx_sql_cat_active_comp
          ON medicine_catalogue(is_active, is_deleted, drug_composition_lc);
        CREATE INDEX IF NOT EXISTS idx_sql_cat_active_mfr
          ON medicine_catalogue(is_active, is_deleted, manufacturer_lc);
        CREATE INDEX IF NOT EXISTS idx_sql_cat_active_mkt
          ON medicine_catalogue(is_active, is_deleted, marketing_company_lc);
        CREATE INDEX IF NOT EXISTS idx_sql_cat_active_compname
          ON medicine_catalogue(is_active, is_deleted, company_name_lc);
        CREATE INDEX IF NOT EXISTS idx_sql_cat_active_strength
          ON medicine_catalogue(is_active, is_deleted, strength_lc);
        CREATE INDEX IF NOT EXISTS idx_sql_cat_active_dosage
          ON medicine_catalogue(is_active, is_deleted, dosage_form_lc);
        CREATE VIRTUAL TABLE IF NOT EXISTS medicine_catalogue_fts USING fts5(
          medicine_id,
          brand_name,
          drug_composition,
          company_name,
          manufacturer,
          marketing_company,
          strength,
          dosage_form,
          content='medicine_catalogue',
          content_rowid='rowid',
          tokenize='trigram'
        );
        INSERT INTO medicine_catalogue_fts(medicine_catalogue_fts) VALUES('rebuild');
        CREATE TRIGGER IF NOT EXISTS trg_sql_cat_fts_ai AFTER INSERT ON medicine_catalogue BEGIN
          INSERT INTO medicine_catalogue_fts(
            rowid, medicine_id, brand_name, drug_composition, company_name,
            manufacturer, marketing_company, strength, dosage_form
          ) VALUES (
            new.rowid, new.medicine_id, new.brand_name, COALESCE(new.drug_composition, ''),
            COALESCE(new.company_name, ''), COALESCE(new.manufacturer, ''),
            COALESCE(new.marketing_company, ''), COALESCE(new.strength, ''), COALESCE(new.dosage_form, '')
          );
        END;
        CREATE TRIGGER IF NOT EXISTS trg_sql_cat_fts_ad AFTER DELETE ON medicine_catalogue BEGIN
          INSERT INTO medicine_catalogue_fts(
            medicine_catalogue_fts, rowid, medicine_id, brand_name, drug_composition, company_name,
            manufacturer, marketing_company, strength, dosage_form
          ) VALUES (
            'delete', old.rowid, old.medicine_id, old.brand_name, COALESCE(old.drug_composition, ''),
            COALESCE(old.company_name, ''), COALESCE(old.manufacturer, ''),
            COALESCE(old.marketing_company, ''), COALESCE(old.strength, ''), COALESCE(old.dosage_form, '')
          );
        END;
        CREATE TRIGGER IF NOT EXISTS trg_sql_cat_fts_au AFTER UPDATE ON medicine_catalogue BEGIN
          INSERT INTO medicine_catalogue_fts(
            medicine_catalogue_fts, rowid, medicine_id, brand_name, drug_composition, company_name,
            manufacturer, marketing_company, strength, dosage_form
          ) VALUES (
            'delete', old.rowid, old.medicine_id, old.brand_name, COALESCE(old.drug_composition, ''),
            COALESCE(old.company_name, ''), COALESCE(old.manufacturer, ''),
            COALESCE(old.marketing_company, ''), COALESCE(old.strength, ''), COALESCE(old.dosage_form, '')
          );
          INSERT INTO medicine_catalogue_fts(
            rowid, medicine_id, brand_name, drug_composition, company_name,
            manufacturer, marketing_company, strength, dosage_form
          ) VALUES (
            new.rowid, new.medicine_id, new.brand_name, COALESCE(new.drug_composition, ''),
            COALESCE(new.company_name, ''), COALESCE(new.manufacturer, ''),
            COALESCE(new.marketing_company, ''), COALESCE(new.strength, ''), COALESCE(new.dosage_form, '')
          );
        END;
        UPDATE catalogue_sync_meta SET schema_version = 2 WHERE key = 'catalogue_meta';
        PRAGMA user_version = ${SQLITE_SCHEMA_VERSION};
        COMMIT;
      `);
    }
  }

  prepareStatements() {
    this.upsertStmt = this.db.prepare(`
      INSERT INTO medicine_catalogue (
        medicine_id, brand_name, company_name, types, drug_composition, strength,
        component_in_pack, dosage_form, ethical_generic_classification,
        prescription_requirement, pack_size, pack_unit, mrp_inr, manufacturer,
        marketing_company, therapeutic_class, listing_status, source_url, image_link,
        is_active, is_imported, is_edited, is_deleted, import_batch_id,
        created_at, updated_at, sync_version,
        brand_name_lc, medicine_id_lc, drug_composition_lc, company_name_lc,
        manufacturer_lc, marketing_company_lc, strength_lc, dosage_form_lc
      ) VALUES (
        @medicine_id, @brand_name, @company_name, @types, @drug_composition, @strength,
        @component_in_pack, @dosage_form, @ethical_generic_classification,
        @prescription_requirement, @pack_size, @pack_unit, @mrp_inr, @manufacturer,
        @marketing_company, @therapeutic_class, @listing_status, @source_url, @image_link,
        @is_active, @is_imported, @is_edited, @is_deleted, @import_batch_id,
        @created_at, @updated_at, @sync_version,
        @brand_name_lc, @medicine_id_lc, @drug_composition_lc, @company_name_lc,
        @manufacturer_lc, @marketing_company_lc, @strength_lc, @dosage_form_lc
      )
      ON CONFLICT(medicine_id) DO UPDATE SET
        brand_name = excluded.brand_name,
        company_name = excluded.company_name,
        types = excluded.types,
        drug_composition = excluded.drug_composition,
        strength = excluded.strength,
        component_in_pack = excluded.component_in_pack,
        dosage_form = excluded.dosage_form,
        ethical_generic_classification = excluded.ethical_generic_classification,
        prescription_requirement = excluded.prescription_requirement,
        pack_size = excluded.pack_size,
        pack_unit = excluded.pack_unit,
        mrp_inr = excluded.mrp_inr,
        manufacturer = excluded.manufacturer,
        marketing_company = excluded.marketing_company,
        therapeutic_class = excluded.therapeutic_class,
        listing_status = excluded.listing_status,
        source_url = excluded.source_url,
        image_link = excluded.image_link,
        is_active = excluded.is_active,
        is_imported = excluded.is_imported,
        is_edited = excluded.is_edited,
        is_deleted = excluded.is_deleted,
        import_batch_id = excluded.import_batch_id,
        updated_at = excluded.updated_at,
        sync_version = excluded.sync_version,
        brand_name_lc = excluded.brand_name_lc,
        medicine_id_lc = excluded.medicine_id_lc,
        drug_composition_lc = excluded.drug_composition_lc,
        company_name_lc = excluded.company_name_lc,
        manufacturer_lc = excluded.manufacturer_lc,
        marketing_company_lc = excluded.marketing_company_lc,
        strength_lc = excluded.strength_lc,
        dosage_form_lc = excluded.dosage_form_lc
    `);

    this.deleteStmt = this.db.prepare("DELETE FROM medicine_catalogue WHERE medicine_id = ?");
  }

  getMeta() {
    this.init();
    const row = this.db.prepare("SELECT * FROM catalogue_sync_meta WHERE key = 'catalogue_meta'").get();
    if (!row) {
      return {
        key: "catalogue_meta",
        schemaVersion: SQLITE_SCHEMA_VERSION,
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
    }
    return {
      key: "catalogue_meta",
      schemaVersion: Number(row.schema_version) || SQLITE_SCHEMA_VERSION,
      isInitialComplete: Boolean(row.is_initial_complete),
      cursorMedicineId: row.cursor_medicine_id || null,
      snapshotMaxVersion: Number(row.snapshot_max_version) || 0,
      lastSyncVersion: Number(row.last_sync_version) || 0,
      lastSyncedAt: row.last_synced_at || null,
      totalExpected: Number(row.total_expected) || 0,
      downloadedCount: Number(row.downloaded_count) || 0,
      localRecordCount: Number(row.local_record_count) || 0,
      catalogueVersion: row.catalogue_version || "v0",
      lastError: row.last_error || null,
    };
  }

  saveMeta(patch) {
    this.init();
    const next = { ...this.getMeta(), ...patch };
    this.db.prepare(`
      INSERT INTO catalogue_sync_meta (
        key, schema_version, is_initial_complete, cursor_medicine_id,
        snapshot_max_version, last_sync_version, last_synced_at,
        total_expected, downloaded_count, local_record_count,
        catalogue_version, last_error
      ) VALUES (
        'catalogue_meta', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      )
      ON CONFLICT(key) DO UPDATE SET
        schema_version = excluded.schema_version,
        is_initial_complete = excluded.is_initial_complete,
        cursor_medicine_id = excluded.cursor_medicine_id,
        snapshot_max_version = excluded.snapshot_max_version,
        last_sync_version = excluded.last_sync_version,
        last_synced_at = excluded.last_synced_at,
        total_expected = excluded.total_expected,
        downloaded_count = excluded.downloaded_count,
        local_record_count = excluded.local_record_count,
        catalogue_version = excluded.catalogue_version,
        last_error = excluded.last_error
    `).run(
      next.schemaVersion,
      next.isInitialComplete ? 1 : 0,
      next.cursorMedicineId,
      next.snapshotMaxVersion,
      next.lastSyncVersion,
      next.lastSyncedAt,
      next.totalExpected,
      next.downloadedCount,
      next.localRecordCount,
      next.catalogueVersion,
      next.lastError
    );
    return next;
  }

  upsertBatch(records) {
    this.init();
    if (!records || records.length === 0) return 0;
    let written = 0;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const raw of records) {
        const norm = normalizeRow(raw);
        if (!norm) continue;
        if (norm.is_deleted === 1 || norm.is_active === 0) {
          this.deleteStmt.run(norm.medicine_id);
        } else {
          this.upsertStmt.run(norm);
          written++;
        }
      }
      this.db.exec("COMMIT");
    } catch (e) {
      try { this.db.exec("ROLLBACK"); } catch {}
      throw e;
    }
    return written;
  }

  deleteBatch(medicineIds) {
    this.init();
    if (!medicineIds || medicineIds.length === 0) return 0;
    let deleted = 0;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const id of medicineIds) {
        const clean = typeof id === "string" ? id.trim() : "";
        if (clean) {
          const info = this.deleteStmt.run(clean);
          deleted += info.changes || 0;
        }
      }
      this.db.exec("COMMIT");
    } catch (e) {
      try { this.db.exec("ROLLBACK"); } catch {}
      throw e;
    }
    return deleted;
  }

  count() {
    this.init();
    const row = this.db.prepare("SELECT COUNT(*) AS c FROM medicine_catalogue WHERE is_deleted = 0 AND is_active = 1").get();
    return Number(row.c) || 0;
  }

  getById(medicineId) {
    this.init();
    return this.db
      .prepare("SELECT * FROM medicine_catalogue WHERE medicine_id = ? AND is_deleted = 0 AND is_active = 1")
      .get(medicineId) || null;
  }

  /**
   * 7-Tier Ranked Case-Insensitive SQLite Search (does NOT load table into app memory)
   */
  search(rawQuery, limit = 20, offset = 0) {
    this.init();
    const clean = String(rawQuery || "").trim().slice(0, 100);
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
    const safeOffset = Math.max(0, Number(offset) || 0);
    if (!clean) return { items: [], hasMore: false, elapsedMs: 0 };

    const t0 = performance.now();
    const q = clean.toLowerCase();
    const upperBound = q + "\uffff";
    const esc = escapeLike(q);
    const containsPat = `%${esc}%`;
    const wordBoundaryPat = `% ${esc}%`;
    const hyphenBoundaryPat = `%-${esc}%`;
    const target = safeOffset + safeLimit + 1;

    const seen = new Set();
    const collected = [];

    const pushRows = (rows, tier) => {
      for (const r of rows) {
        if (seen.has(r.medicine_id)) continue;
        seen.add(r.medicine_id);
        r.search_rank = tier;
        collected.push(r);
      }
    };

    const capPool = Math.max(target * 8, 200);

    const runStage = (sql, params, tier, sortFn) => {
      if (collected.length >= target) return;
      const rows = this.db.prepare(sql).all(...params, capPool);
      if (sortFn && rows.length > 1) {
        rows.sort(sortFn);
      }
      pushRows(rows, tier);
    };

    const byLengthThenBrand = (a, b) => {
      if (a.brand_name_lc.length !== b.brand_name_lc.length) {
        return a.brand_name_lc.length - b.brand_name_lc.length;
      }
      return a.brand_name_lc < b.brand_name_lc ? -1 : a.brand_name_lc > b.brand_name_lc ? 1 : 0;
    };
    const byBrandAsc = (a, b) =>
      a.brand_name_lc < b.brand_name_lc ? -1 : a.brand_name_lc > b.brand_name_lc ? 1 : 0;

    // ── O(log N) Indexed Exact & Prefix Tiers (zero multi-OR table scans) ──
    // Tier 1: Exact brand name
    runStage(
      `SELECT * FROM medicine_catalogue WHERE is_deleted = 0 AND is_active = 1 AND brand_name_lc = ? LIMIT ?`,
      [q],
      1
    );

    // Tier 2: Brand name prefix (B-tree range scan)
    runStage(
      `SELECT * FROM medicine_catalogue WHERE is_deleted = 0 AND is_active = 1 AND brand_name_lc >= ? AND brand_name_lc < ? AND brand_name_lc != ? LIMIT ?`,
      [q, upperBound, q],
      2,
      byLengthThenBrand
    );

    // Tier 3: Exact medicine_id & prefix medicine_id
    runStage(
      `SELECT * FROM medicine_catalogue WHERE is_deleted = 0 AND is_active = 1 AND medicine_id_lc = ? LIMIT ?`,
      [q],
      3
    );
    runStage(
      `SELECT * FROM medicine_catalogue WHERE is_deleted = 0 AND is_active = 1 AND medicine_id_lc >= ? AND medicine_id_lc < ? AND medicine_id_lc != ? LIMIT ?`,
      [q, upperBound, q],
      3,
      (a, b) => (a.medicine_id_lc < b.medicine_id_lc ? -1 : a.medicine_id_lc > b.medicine_id_lc ? 1 : 0)
    );

    // Note: Keep Tier 4 (partial brand name) BEFORE Tiers 5..7 for small queries or via FTS5 trigram!
    if (collected.length < target && q.length >= 3) {
      // Bounded FTS5 Trigram Inverted-Index Partial Match across all 8 fields (zero full-table scan!)
      const ftsPhrase = `"${clean.replace(/"/g, '""')}"`;
      const ftsRows = this.db.prepare(`
        WITH fts_hits AS (
          SELECT rowid FROM medicine_catalogue_fts WHERE medicine_catalogue_fts MATCH ? LIMIT ?
        )
        SELECT mc.*
        FROM fts_hits
        JOIN medicine_catalogue mc ON mc.rowid = fts_hits.rowid
        WHERE mc.is_deleted = 0 AND mc.is_active = 1
      `).all(ftsPhrase, Math.max(target * 12, 250));

      for (const r of ftsRows) {
        if (seen.has(r.medicine_id)) continue;
        let tier = 8;
        let subScore = 10;
        if (r.brand_name_lc === q) {
          tier = 1;
          subScore = 100;
        } else if (r.brand_name_lc.startsWith(q)) {
          tier = 2;
          subScore = 90 - Math.min(20, r.brand_name_lc.length - q.length);
        } else if (r.medicine_id_lc === q) {
          tier = 3;
          subScore = 100;
        } else if (r.medicine_id_lc.startsWith(q)) {
          tier = 3;
          subScore = 80;
        } else if (r.brand_name_lc.includes(q)) {
          tier = 4;
          subScore = r.brand_name_lc.includes(` ${q}`) || r.brand_name_lc.includes(`-${q}`) ? 90 : 70;
        } else if (r.drug_composition_lc.includes(q)) {
          tier = 5;
          subScore = r.drug_composition_lc.startsWith(q) ? 90 : 70;
        } else if (r.manufacturer_lc.includes(q) || r.marketing_company_lc.includes(q) || r.company_name_lc.includes(q)) {
          tier = 6;
          subScore = r.manufacturer_lc.startsWith(q) || r.marketing_company_lc.startsWith(q) ? 90 : 70;
        } else if (r.strength_lc.includes(q) || r.dosage_form_lc.includes(q)) {
          tier = 7;
          subScore = r.strength_lc.startsWith(q) || r.dosage_form_lc.startsWith(q) ? 90 : 70;
        }
        if (tier <= 7) {
          seen.add(r.medicine_id);
          r.search_rank = tier;
          r._subScore = subScore;
          collected.push(r);
        }
      }
      collected.sort((a, b) => {
        if (a.search_rank !== b.search_rank) return a.search_rank - b.search_rank;
        const sa = a._subScore || 0;
        const sb = b._subScore || 0;
        if (sb !== sa) return sb - sa;
        return a.brand_name_lc < b.brand_name_lc ? -1 : a.brand_name_lc > b.brand_name_lc ? 1 : 0;
      });
    }

    // Indexed Single-Column Prefix Tiers 5..7 (guarantee instant results even when FTS5 wasn't used, e.g. <3 chars or FTS5 capped before Tier 5..7)
    runStage(
      `SELECT * FROM medicine_catalogue WHERE is_deleted = 0 AND is_active = 1 AND drug_composition_lc >= ? AND drug_composition_lc < ? LIMIT ?`,
      [q, upperBound],
      5,
      byBrandAsc
    );
    runStage(
      `SELECT * FROM medicine_catalogue WHERE is_deleted = 0 AND is_active = 1 AND manufacturer_lc >= ? AND manufacturer_lc < ? LIMIT ?`,
      [q, upperBound],
      6,
      byBrandAsc
    );
    runStage(
      `SELECT * FROM medicine_catalogue WHERE is_deleted = 0 AND is_active = 1 AND marketing_company_lc >= ? AND marketing_company_lc < ? LIMIT ?`,
      [q, upperBound],
      6,
      byBrandAsc
    );
    runStage(
      `SELECT * FROM medicine_catalogue WHERE is_deleted = 0 AND is_active = 1 AND company_name_lc >= ? AND company_name_lc < ? LIMIT ?`,
      [q, upperBound],
      6,
      byBrandAsc
    );
    runStage(
      `SELECT * FROM medicine_catalogue WHERE is_deleted = 0 AND is_active = 1 AND strength_lc >= ? AND strength_lc < ? LIMIT ?`,
      [q, upperBound],
      7,
      byBrandAsc
    );
    runStage(
      `SELECT * FROM medicine_catalogue WHERE is_deleted = 0 AND is_active = 1 AND dosage_form_lc >= ? AND dosage_form_lc < ? LIMIT ?`,
      [q, upperBound],
      7,
      byBrandAsc
    );

    if (collected.length < target && q.length < 3) {
      // Bounded fallback only for tiny 1-2 char queries if B-tree prefix yielded fewer than target
      runStage(
        `SELECT * FROM medicine_catalogue WHERE is_deleted = 0 AND is_active = 1 AND brand_name_lc LIKE ? ESCAPE '\\' LIMIT ?`,
        [containsPat],
        4,
        byBrandAsc
      );
    }

    const hasMore = collected.length > safeOffset + safeLimit;
    const items = collected.slice(safeOffset, safeOffset + safeLimit);
    const elapsedMs = Math.round((performance.now() - t0) * 100) / 100;
    return { items, hasMore, elapsedMs };
  }

  appendLog(entry) {
    this.init();
    this.db
      .prepare("INSERT INTO catalogue_sync_logs (at, level, message) VALUES (?, ?, ?)")
      .run(entry.at || new Date().toISOString(), entry.level || "info", entry.message || "");
  }

  getLogs(limit = 50) {
    this.init();
    return this.db.prepare("SELECT * FROM catalogue_sync_logs ORDER BY id DESC LIMIT ?").all(limit);
  }

  clearAll() {
    this.init();
    this.db.exec(`
      BEGIN IMMEDIATE;
      DELETE FROM medicine_catalogue;
      DELETE FROM catalogue_sync_meta;
      COMMIT;
    `);
  }

  close() {
    this.upsertStmt = null;
    this.deleteStmt = null;
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }
}

module.exports = {
  SqliteCatalogueStore,
  SQLITE_SCHEMA_VERSION,
  normalizeRow,
};
