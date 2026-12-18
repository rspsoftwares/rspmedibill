/**
 * Master Medicine Catalogue Local Database & Auto-Sync Engine
 *
 * Shared architecture for:
 * - Browser / Web App -> IndexedDB (`IndexedDBCatalogueStore`)
 * - SQLite / Android / Desktop -> `LocalCatalogueStore` contract
 * - Central Source of Truth -> Supabase `medicine_catalogue` + `medicine_catalogue_deletions`
 *
 * Guarantees:
 * - Batched resumable full initial download using keyset pagination (`medicine_id ASC`)
 * - Cursor persisted strictly AFTER each batch transaction commits
 * - Incremental delta sync (inserts, edits, deactivations, soft-deletes, hard-delete tombstones)
 * - Single-flight synchronization lock (prevents duplicate concurrent jobs)
 * - Never deletes an existing synchronized local catalogue before a new sync succeeds
 * - Local 8-field case-insensitive search preserving exact 7-tier ranking without Supabase calls
 */

import { supabase } from "@/lib/supabase";
import type { CatalogueMedicine } from "@/lib/catalogue-supabase";
import {
  clearCatalogueSearchCache,
  DEFAULT_SEARCH_LIMIT,
  MAX_SEARCH_LIMIT,
  rankCataloguePriority7,
  scoreCatalogueMatch7Tier,
} from "@/lib/catalogue-search-engine";

export const CATALOGUE_IDB_NAME = "rsp_medibill_catalogue_db";
export const CATALOGUE_IDB_SCHEMA_VERSION = 1;
export const SYNC_BATCH_SIZE = 1000;

export type CatalogueSyncPhase =
  | "idle"
  | "checking"
  | "downloading_full"
  | "downloading_delta"
  | "paused"
  | "offline"
  | "error"
  | "up_to_date";

export interface LocalSyncMeta {
  key: string;
  schemaVersion: number;
  isInitialComplete: boolean;
  cursorMedicineId: string | null;
  snapshotMaxVersion: number;
  lastSyncVersion: number;
  lastSyncedAt: string | null;
  totalExpected: number;
  downloadedCount: number;
  localRecordCount: number;
  catalogueVersion: string;
  lastError: string | null;
}

export interface SyncLogEntry {
  id?: number;
  at: string;
  level: "info" | "warn" | "error";
  message: string;
}

export interface CatalogueSyncStatus {
  phase: CatalogueSyncPhase;
  statusLabel: string;
  isSyncing: boolean;
  isInitialComplete: boolean;
  offlineSearchReady: boolean;
  isOnline: boolean;
  downloaded: number;
  total: number;
  remaining: number;
  percent: number;
  localRecordCount: number;
  lastSyncedAt: string | null;
  catalogueVersion: string;
  lastSyncVersion: number;
  error: string | null;
  persistentStorageGranted: boolean | null;
  storageQuotaBytes: number | null;
  storageUsageBytes: number | null;
  logs: SyncLogEntry[];
}

export interface SyncManifest {
  active_count: number;
  total_count: number;
  max_sync_version: number;
  latest_updated_at: string | null;
  schema_version?: number;
}

export interface FullBatchResponse {
  items: CatalogueMedicine[];
  count: number;
  has_more: boolean;
  last_medicine_id: string | null;
  batch_max_sync_version: number;
}

export interface DeltaRemovalItem {
  medicine_id: string;
  reason: "deactivate" | "delete";
  sync_version: number;
  at?: string;
}

export interface DeltaSyncResponse {
  upserts: Array<CatalogueMedicine & { sync_version?: number }>;
  removals: DeltaRemovalItem[];
  next_sync_version: number;
  latest_updated_at: string | null;
  has_more: boolean;
}

export interface CatalogueRemoteClient {
  fetchManifest(): Promise<SyncManifest>;
  fetchFullBatch(params: {
    afterMedicineId: string | null;
    limit: number;
    maxSyncVersion: number | null;
    signal?: AbortSignal;
  }): Promise<FullBatchResponse>;
  fetchDeltaBatch(params: {
    sinceSyncVersion: number;
    sinceUpdatedAt: string | null;
    limit: number;
    signal?: AbortSignal;
  }): Promise<DeltaSyncResponse>;
}

export interface LocalCatalogueRecord extends CatalogueMedicine {
  sync_version?: number;
  brand_name_lc: string;
  medicine_id_lc: string;
  drug_composition_lc: string;
  company_name_lc: string;
  manufacturer_lc: string;
  marketing_company_lc: string;
  strength_lc: string;
  dosage_form_lc: string;
}

export interface LocalCatalogueStore {
  init(): Promise<void>;
  getMeta(): Promise<LocalSyncMeta>;
  saveMeta(patch: Partial<LocalSyncMeta>): Promise<LocalSyncMeta>;
  upsertBatch(records: CatalogueMedicine[]): Promise<number>;
  deleteBatch(medicineIds: string[]): Promise<number>;
  search(
    query: string,
    limit?: number,
    offset?: number,
    signal?: AbortSignal
  ): Promise<{ items: CatalogueMedicine[]; hasMore: boolean; elapsedMs: number }>;
  getVariants(
    medicineId: string,
    drugComposition?: string | null,
    limit?: number
  ): Promise<CatalogueMedicine[]>;
  getById(medicineId: string): Promise<CatalogueMedicine | null>;
  count(): Promise<number>;
  getMaxMedicineId?(): Promise<string | null>;
  appendLog(entry: SyncLogEntry): Promise<void>;
  getLogs(limit?: number): Promise<SyncLogEntry[]>;
  clearAll(): Promise<void>;
}

export interface SyncProgressMetrics {
  downloaded: number;
  total: number;
  remaining: number;
  percent: number;
}

/**
 * Single source of truth for catalogue synchronization progress.
 * Guarantees:
 * - remaining = Math.max(0, total - downloaded)
 * - percent = (downloaded / total) * 100 rounded to 2 decimals
 * - Never returns 100% until isCommittedComplete is verified true
 */
export function calculateSyncProgress(params: {
  downloaded: number;
  total: number;
  isCommittedComplete: boolean;
}): SyncProgressMetrics {
  const safeTotal = Math.max(0, Math.floor(Number(params.total) || 0));
  const rawDownloaded = Math.max(0, Math.floor(Number(params.downloaded) || 0));
  const safeDownloaded = safeTotal > 0 ? Math.min(rawDownloaded, safeTotal) : 0;
  const remaining = Math.max(0, safeTotal - safeDownloaded);

  if (safeTotal === 0) {
    return {
      downloaded: 0,
      total: 0,
      remaining: 0,
      percent: params.isCommittedComplete ? 100 : 0,
    };
  }

  const rawPercent = (safeDownloaded / safeTotal) * 100;
  const roundedPercent = Math.round(rawPercent * 100) / 100;
  const allDownloaded = safeDownloaded >= safeTotal && remaining === 0;
  const percent =
    params.isCommittedComplete && allDownloaded
      ? 100
      : Math.min(99.99, roundedPercent);

  return {
    downloaded: safeDownloaded,
    total: safeTotal,
    remaining,
    percent,
  };
}

export function createDefaultMeta(): LocalSyncMeta {
  return {
    key: "catalogue_meta",
    schemaVersion: CATALOGUE_IDB_SCHEMA_VERSION,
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

export function normalizeCatalogueRow(raw: any): LocalCatalogueRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const medId = typeof raw.medicine_id === "string" ? raw.medicine_id.trim() : "";
  const brandName = typeof raw.brand_name === "string" ? raw.brand_name.trim() : "";
  if (!medId || !brandName) return null;

  const mrpNum =
    raw.mrp_inr !== null && raw.mrp_inr !== undefined && raw.mrp_inr !== ""
      ? Number(raw.mrp_inr)
      : null;

  const normalized: LocalCatalogueRecord = {
    medicine_id: medId,
    brand_name: brandName,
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
    company_name: raw.company_name ?? null,
    is_active: raw.is_active !== false,
    is_imported: Boolean(raw.is_imported),
    is_edited: Boolean(raw.is_edited),
    is_deleted: Boolean(raw.is_deleted),
    import_batch_id: raw.import_batch_id ?? null,
    created_at: raw.created_at ?? undefined,
    updated_at: raw.updated_at ?? undefined,
    sync_version: typeof raw.sync_version === "number" ? raw.sync_version : undefined,
    brand_name_lc: brandName.toLowerCase(),
    medicine_id_lc: medId.toLowerCase(),
    drug_composition_lc: (raw.drug_composition || "").trim().toLowerCase(),
    company_name_lc: (raw.company_name || "").trim().toLowerCase(),
    manufacturer_lc: (raw.manufacturer || "").trim().toLowerCase(),
    marketing_company_lc: (raw.marketing_company || "").trim().toLowerCase(),
    strength_lc: (raw.strength || "").trim().toLowerCase(),
    dosage_form_lc: (raw.dosage_form || "").trim().toLowerCase(),
  };

  return normalized;
}

export function stripInternalFields(rec: LocalCatalogueRecord): CatalogueMedicine {
  const {
    brand_name_lc: _b,
    medicine_id_lc: _m,
    drug_composition_lc: _c,
    company_name_lc: _co,
    manufacturer_lc: _mf,
    marketing_company_lc: _mk,
    strength_lc: _s,
    dosage_form_lc: _d,
    sync_version: _sv,
    ...publicFields
  } = rec;
  return publicFields;
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    const err = new Error("Sync or search aborted");
    err.name = "AbortError";
    throw err;
  }
}

// ─── Browser IndexedDB Store Implementation ───────────────────────────────────

const IDB_SEARCH_INDEXES = [
  "brand_name_lc",
  "medicine_id_lc",
  "drug_composition_lc",
  "manufacturer_lc",
  "marketing_company_lc",
  "company_name_lc",
  "strength_lc",
  "dosage_form_lc",
] as const;

export class IndexedDBCatalogueStore implements LocalCatalogueStore {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private dbName: string;

  constructor(dbName = CATALOGUE_IDB_NAME) {
    this.dbName = dbName;
  }

  private isSupported(): boolean {
    return typeof indexedDB !== "undefined";
  }

  private async getDb(): Promise<IDBDatabase> {
    if (!this.isSupported()) {
      throw new Error("IndexedDB is not supported in this environment.");
    }
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(this.dbName, CATALOGUE_IDB_SCHEMA_VERSION);

      req.onupgradeneeded = (event) => {
        const db = req.result;
        const tx = req.transaction;
        const oldVersion = event.oldVersion || 0;

        if (oldVersion < 1) {
          if (!db.objectStoreNames.contains("medicines")) {
            const store = db.createObjectStore("medicines", { keyPath: "medicine_id" });
            for (const idx of IDB_SEARCH_INDEXES) {
              store.createIndex(idx, idx, { unique: false });
            }
            store.createIndex("updated_at", "updated_at", { unique: false });
            store.createIndex("sync_version", "sync_version", { unique: false });
          }

          if (!db.objectStoreNames.contains("sync_meta")) {
            db.createObjectStore("sync_meta", { keyPath: "key" });
          }

          if (!db.objectStoreNames.contains("sync_logs")) {
            db.createObjectStore("sync_logs", { keyPath: "id", autoIncrement: true });
          }
        } else if (tx && db.objectStoreNames.contains("medicines")) {
          const store = tx.objectStore("medicines");
          for (const idx of IDB_SEARCH_INDEXES) {
            if (!store.indexNames.contains(idx)) {
              store.createIndex(idx, idx, { unique: false });
            }
          }
        }
      };

      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          this.dbPromise = null;
        };
        resolve(db);
      };

      req.onerror = () => {
        this.dbPromise = null;
        reject(req.error || new Error("Failed to open IndexedDB catalogue"));
      };
    });

    return this.dbPromise;
  }

  async init(): Promise<void> {
    if (!this.isSupported()) return;
    await this.getDb();
  }

  async getMeta(): Promise<LocalSyncMeta> {
    if (!this.isSupported()) return createDefaultMeta();
    const db = await this.getDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("sync_meta", "readonly");
      const req = tx.objectStore("sync_meta").get("catalogue_meta");
      req.onsuccess = () => {
        resolve(req.result ? { ...createDefaultMeta(), ...req.result } : createDefaultMeta());
      };
      req.onerror = () => reject(req.error);
    });
  }

  async saveMeta(patch: Partial<LocalSyncMeta>): Promise<LocalSyncMeta> {
    const current = await this.getMeta();
    const next: LocalSyncMeta = {
      ...current,
      ...patch,
      key: "catalogue_meta",
    };
    if (!this.isSupported()) return next;
    const db = await this.getDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("sync_meta", "readwrite");
      tx.objectStore("sync_meta").put(next);
      tx.oncomplete = () => resolve(next);
      tx.onerror = () => reject(tx.error);
    });
  }

  async upsertBatch(records: CatalogueMedicine[]): Promise<number> {
    if (!this.isSupported() || records.length === 0) return 0;
    const db = await this.getDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("medicines", "readwrite");
      const store = tx.objectStore("medicines");
      let written = 0;

      for (const raw of records) {
        const rec = normalizeCatalogueRow(raw);
        if (!rec) continue;
        if (rec.is_deleted || rec.is_active === false) {
          store.delete(rec.medicine_id);
        } else {
          store.put(rec);
          written++;
        }
      }

      tx.oncomplete = () => resolve(written);
      tx.onerror = () => reject(tx.error);
    });
  }

  async deleteBatch(medicineIds: string[]): Promise<number> {
    if (!this.isSupported() || medicineIds.length === 0) return 0;
    const db = await this.getDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("medicines", "readwrite");
      const store = tx.objectStore("medicines");
      let count = 0;
      for (const id of medicineIds) {
        const clean = id?.trim();
        if (clean) {
          store.delete(clean);
          count++;
        }
      }
      tx.oncomplete = () => resolve(count);
      tx.onerror = () => reject(tx.error);
    });
  }

  async count(): Promise<number> {
    if (!this.isSupported()) return 0;
    const db = await this.getDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("medicines", "readonly");
      const req = tx.objectStore("medicines").count();
      req.onsuccess = () => resolve(Number(req.result) || 0);
      req.onerror = () => reject(req.error);
    });
  }

  async getMaxMedicineId(): Promise<string | null> {
    if (!this.isSupported()) return null;
    const db = await this.getDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("medicines", "readonly");
      const req = tx.objectStore("medicines").openKeyCursor(null, "prev");
      req.onsuccess = () => {
        const cur = req.result;
        resolve(cur && typeof cur.key === "string" ? cur.key : null);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async getById(medicineId: string): Promise<CatalogueMedicine | null> {
    const clean = medicineId?.trim();
    if (!clean || !this.isSupported()) return null;
    const db = await this.getDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("medicines", "readonly");
      const req = tx.objectStore("medicines").get(clean);
      req.onsuccess = () => {
        const res = req.result as LocalCatalogueRecord | undefined;
        if (!res || res.is_deleted || res.is_active === false) resolve(null);
        else resolve(stripInternalFields(res));
      };
      req.onerror = () => reject(req.error);
    });
  }

  async getVariants(
    medicineId: string,
    drugComposition?: string | null,
    limit = 6
  ): Promise<CatalogueMedicine[]> {
    if (!this.isSupported()) return [];
    const compLc = (drugComposition || "").trim().toLowerCase();
    if (!compLc) return [];
    const db = await this.getDb();
    const hits: CatalogueMedicine[] = [];
    const range = IDBKeyRange.only(compLc);

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("medicines", "readonly");
      const index = tx.objectStore("medicines").index("drug_composition_lc");
      const cursorReq = index.openCursor(range);
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor || hits.length >= limit) {
          resolve();
          return;
        }
        const rec = cursor.value as LocalCatalogueRecord;
        if (rec.medicine_id !== medicineId && rec.is_active !== false && !rec.is_deleted) {
          hits.push(stripInternalFields(rec));
        }
        cursor.continue();
      };
      cursorReq.onerror = () => reject(cursorReq.error);
    });

    return hits;
  }

  async search(
    rawQuery: string,
    limit = DEFAULT_SEARCH_LIMIT,
    offset = 0,
    signal?: AbortSignal
  ): Promise<{ items: CatalogueMedicine[]; hasMore: boolean; elapsedMs: number }> {
    const clean = (rawQuery || "").trim().slice(0, 100);
    const safeLimit = Math.min(MAX_SEARCH_LIMIT, Math.max(1, Number(limit) || DEFAULT_SEARCH_LIMIT));
    const safeOffset = Math.max(0, Number(offset) || 0);
    const start = typeof performance !== "undefined" ? performance.now() : Date.now();

    if (!clean || !this.isSupported()) {
      return { items: [], hasMore: false, elapsedMs: 0 };
    }
    throwIfAborted(signal);

    const lower = clean.toLowerCase();
    const targetPoolSize = safeOffset + safeLimit + 1;
    const candidates = new Map<string, CatalogueMedicine>();
    const db = await this.getDb();

    const scanIndexRange = async (
      indexName: (typeof IDB_SEARCH_INDEXES)[number],
      maxCollect: number
    ) => {
      throwIfAborted(signal);
      const upper = lower + "\uffff";
      const range = IDBKeyRange.bound(lower, upper);
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("medicines", "readonly");
        const index = tx.objectStore("medicines").index(indexName);
        const req = index.openCursor(range);
        let collectedHere = 0;

        req.onsuccess = () => {
          if (signal?.aborted) {
            resolve();
            return;
          }
          const cursor = req.result;
          if (!cursor || collectedHere >= maxCollect) {
            resolve();
            return;
          }
          const rec = cursor.value as LocalCatalogueRecord;
          if (rec && rec.is_active !== false && !rec.is_deleted) {
            if (!candidates.has(rec.medicine_id)) {
              candidates.set(rec.medicine_id, stripInternalFields(rec));
            }
            collectedHere++;
          }
          cursor.continue();
        };
        req.onerror = () => reject(req.error);
      });
    };

    // 1. O(log N) Indexed exact + prefix sweeps across prioritized columns
    const perIndexCap = Math.max(40, targetPoolSize * 2);
    for (const idxName of IDB_SEARCH_INDEXES) {
      await scanIndexRange(idxName, perIndexCap);
      throwIfAborted(signal);
    }

    // 2. Bounded streaming cursor fallback for partial infix substring matches when needed
    // Never materializes whole object store in JS heap.
    if (candidates.size < targetPoolSize && lower.length >= 2) {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("medicines", "readonly");
        const store = tx.objectStore("medicines");
        const req = store.openCursor();
        let scanned = 0;
        const maxScan = 120000;

        req.onsuccess = () => {
          if (signal?.aborted) {
            resolve();
            return;
          }
          const cursor = req.result;
          if (!cursor || candidates.size >= targetPoolSize * 3 || scanned >= maxScan) {
            resolve();
            return;
          }
          scanned++;
          const rec = cursor.value as LocalCatalogueRecord;
          if (rec && rec.is_active !== false && !rec.is_deleted && !candidates.has(rec.medicine_id)) {
            if (
              rec.brand_name_lc.includes(lower) ||
              rec.medicine_id_lc.includes(lower) ||
              rec.drug_composition_lc.includes(lower) ||
              rec.company_name_lc.includes(lower) ||
              rec.manufacturer_lc.includes(lower) ||
              rec.marketing_company_lc.includes(lower) ||
              rec.strength_lc.includes(lower) ||
              rec.dosage_form_lc.includes(lower)
            ) {
              candidates.set(rec.medicine_id, stripInternalFields(rec));
            }
          }
          cursor.continue();
        };
        req.onerror = () => reject(req.error);
      });
    }

    throwIfAborted(signal);

    // Apply strict 7-tier ranking including company_name fallback alongside manufacturer
    const matched = Array.from(candidates.values()).filter((item) => {
      const s = scoreCatalogueMatch7Tier(item, clean);
      if (s.tier <= 7) return true;
      return (item.company_name || "").toLowerCase().includes(lower);
    });

    const ranked = rankCataloguePriority7(matched, clean, safeOffset + safeLimit + 1);
    const items = ranked.slice(safeOffset, safeOffset + safeLimit);
    const elapsedMs =
      Math.round(((typeof performance !== "undefined" ? performance.now() : Date.now()) - start) * 100) / 100;

    return {
      items,
      hasMore: ranked.length > safeOffset + safeLimit,
      elapsedMs,
    };
  }

  async appendLog(entry: SyncLogEntry): Promise<void> {
    if (!this.isSupported()) return;
    const db = await this.getDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("sync_logs", "readwrite");
      const store = tx.objectStore("sync_logs");
      store.add({
        at: entry.at || new Date().toISOString(),
        level: entry.level,
        message: entry.message,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async getLogs(limit = 50): Promise<SyncLogEntry[]> {
    if (!this.isSupported()) return [];
    const db = await this.getDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("sync_logs", "readonly");
      const req = tx.objectStore("sync_logs").openCursor(null, "prev");
      const out: SyncLogEntry[] = [];
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor || out.length >= limit) {
          resolve(out);
          return;
        }
        out.push(cursor.value as SyncLogEntry);
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
  }

  async clearAll(): Promise<void> {
    if (!this.isSupported()) return;
    const db = await this.getDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["medicines", "sync_meta"], "readwrite");
      tx.objectStore("medicines").clear();
      tx.objectStore("sync_meta").put(createDefaultMeta());
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}

// ─── Supabase Remote Sync Client ──────────────────────────────────────────────

function isRpcMissingError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || "");
  const msg = String(error.message || "");
  const status = Number(error.status || error.statusCode || 0);
  return (
    code === "PGRST202" ||
    code === "42883" ||
    status === 404 ||
    /could not find the function|does not exist|schema cache/i.test(msg)
  );
}

export const SUPABASE_CATALOGUE_REMOTE: CatalogueRemoteClient = {
  async fetchManifest(): Promise<SyncManifest> {
    const { data, error } = await supabase.rpc("fn_get_catalogue_sync_manifest");
    if (!error && data && typeof data === "object") {
      return {
        active_count: Number((data as any).active_count) || 0,
        total_count: Number((data as any).total_count) || 0,
        max_sync_version: Number((data as any).max_sync_version) || 0,
        latest_updated_at: (data as any).latest_updated_at || null,
        schema_version: Number((data as any).schema_version) || 1,
      };
    }

    // Fallback when migration 038 isn't applied yet (e.g. Super Admin table count query)
    const { count, error: countErr } = await supabase
      .from("medicine_catalogue")
      .select("medicine_id", { count: "exact", head: true })
      .eq("is_deleted", false)
      .eq("is_active", true);

    if (countErr) throw new Error(countErr.message);

    return {
      active_count: Number(count) || 0,
      total_count: Number(count) || 0,
      max_sync_version: 0,
      latest_updated_at: null,
      schema_version: 1,
    };
  },

  async fetchFullBatch({ afterMedicineId, limit, maxSyncVersion, signal }) {
    let builder = supabase.rpc("fn_sync_catalogue_full_batch", {
      p_after_medicine_id: afterMedicineId,
      p_limit: limit,
      p_max_sync_version: maxSyncVersion,
    });
    if (signal && typeof (builder as any).abortSignal === "function") {
      builder = (builder as any).abortSignal(signal);
    }
    const { data, error } = await builder;
    throwIfAborted(signal);

    if (!error && data && typeof data === "object") {
      const items = Array.isArray((data as any).items) ? (data as any).items : [];
      return {
        items,
        count: Number((data as any).count) || items.length,
        has_more: Boolean((data as any).has_more),
        last_medicine_id: (data as any).last_medicine_id ?? (items.length > 0 ? items[items.length - 1].medicine_id : null),
        batch_max_sync_version: Number((data as any).batch_max_sync_version) || 0,
      };
    }

    // Safe keyset table fallback if RPC not deployed yet (never downloads whole table in 1 call)
    // Cap page size <= 900 so PostgREST default max_rows=1000 never silently truncates `limit + 1`.
    if (isRpcMissingError(error)) {
      const safeLimit = Math.min(limit, 900);
      let query = supabase
        .from("medicine_catalogue")
        .select("*")
        .eq("is_deleted", false)
        .eq("is_active", true)
        .order("medicine_id", { ascending: true })
        .limit(safeLimit + 1);
      if (afterMedicineId) {
        query = query.gt("medicine_id", afterMedicineId);
      }
      if (signal && typeof (query as any).abortSignal === "function") {
        query = (query as any).abortSignal(signal);
      }
      const { data: rows, error: tblErr } = await query;
      throwIfAborted(signal);
      if (tblErr) throw new Error(tblErr.message);

      const list = Array.isArray(rows) ? rows : [];
      const hasMore = list.length > safeLimit || list.length === 1000 || list.length === 500;
      const sliced = list.length > safeLimit ? list.slice(0, safeLimit) : list;
      return {
        items: sliced as CatalogueMedicine[],
        count: sliced.length,
        has_more: hasMore,
        last_medicine_id: sliced.length > 0 ? (sliced[sliced.length - 1] as any).medicine_id : afterMedicineId,
        batch_max_sync_version: 0,
      };
    }

    throw new Error(error?.message || "Failed to download catalogue batch");
  },

  async fetchDeltaBatch({ sinceSyncVersion, sinceUpdatedAt, limit, signal }) {
    let builder = supabase.rpc("fn_sync_catalogue_delta", {
      p_since_sync_version: sinceSyncVersion,
      p_since_updated_at: sinceUpdatedAt,
      p_limit: limit,
    });
    if (signal && typeof (builder as any).abortSignal === "function") {
      builder = (builder as any).abortSignal(signal);
    }
    const { data, error } = await builder;
    throwIfAborted(signal);

    if (!error && data && typeof data === "object") {
      return {
        upserts: Array.isArray((data as any).upserts) ? (data as any).upserts : [],
        removals: Array.isArray((data as any).removals) ? (data as any).removals : [],
        next_sync_version: Number((data as any).next_sync_version) || sinceSyncVersion,
        latest_updated_at: (data as any).latest_updated_at || sinceUpdatedAt,
        has_more: Boolean((data as any).has_more),
      };
    }

    if (isRpcMissingError(error)) {
      if (!sinceUpdatedAt) {
        return {
          upserts: [],
          removals: [],
          next_sync_version: sinceSyncVersion,
          latest_updated_at: new Date().toISOString(),
          has_more: false,
        };
      }
      const safeLimit = Math.min(limit, 900);
      let query = supabase
        .from("medicine_catalogue")
        .select("*")
        .gt("updated_at", sinceUpdatedAt)
        .order("updated_at", { ascending: true })
        .limit(safeLimit + 1);
      if (signal && typeof (query as any).abortSignal === "function") {
        query = (query as any).abortSignal(signal);
      }
      const { data: rows, error: tblErr } = await query;
      throwIfAborted(signal);
      if (tblErr) throw new Error(tblErr.message);

      const list = Array.isArray(rows) ? rows : [];
      const hasMore = list.length > safeLimit || list.length === 1000 || list.length === 500;
      const sliced = (list.length > safeLimit ? list.slice(0, safeLimit) : list) as any[];
      const upserts: CatalogueMedicine[] = [];
      const removals: DeltaRemovalItem[] = [];
      for (const r of sliced) {
        if (r.is_deleted || r.is_active === false) {
          removals.push({ medicine_id: r.medicine_id, reason: "deactivate", sync_version: 0, at: r.updated_at });
        } else {
          upserts.push(r);
        }
      }
      return {
        upserts,
        removals,
        next_sync_version: sinceSyncVersion,
        latest_updated_at: sliced.length > 0 ? sliced[sliced.length - 1].updated_at : sinceUpdatedAt,
        has_more: hasMore,
      };
    }

    throw new Error(error?.message || "Failed to fetch incremental catalogue changes");
  },
};

// ─── Resumable Sync Controller ────────────────────────────────────────────────

export class CatalogueSyncController {
  private store: LocalCatalogueStore;
  private remote: CatalogueRemoteClient;
  private batchSize: number;
  private activePromise: Promise<CatalogueSyncStatus> | null = null;
  private abortController: AbortController | null = null;
  private listeners = new Set<(status: CatalogueSyncStatus) => void>();
  private status: CatalogueSyncStatus;
  private initialized = false;

  constructor(
    store: LocalCatalogueStore,
    remote: CatalogueRemoteClient = SUPABASE_CATALOGUE_REMOTE,
    batchSize = SYNC_BATCH_SIZE
  ) {
    this.store = store;
    this.remote = remote;
    this.batchSize = Math.min(2000, Math.max(100, batchSize));
    const online = typeof navigator !== "undefined" ? navigator.onLine !== false : true;
    this.status = {
      phase: "idle",
      statusLabel: "Initializing local catalogue...",
      isSyncing: false,
      isInitialComplete: false,
      offlineSearchReady: false,
      isOnline: online,
      downloaded: 0,
      total: 0,
      remaining: 0,
      percent: 0,
      localRecordCount: 0,
      lastSyncedAt: null,
      catalogueVersion: "v0",
      lastSyncVersion: 0,
      error: null,
      persistentStorageGranted: null,
      storageQuotaBytes: null,
      storageUsageBytes: null,
      logs: [],
    };
  }

  private emit(patch: Partial<CatalogueSyncStatus>) {
    this.status = { ...this.status, ...patch };
    for (const listener of this.listeners) {
      try {
        listener(this.status);
      } catch {}
    }
  }

  subscribe(listener: (status: CatalogueSyncStatus) => void): () => void {
    this.listeners.add(listener);
    listener(this.status);
    return () => this.listeners.delete(listener);
  }

  getStatus(): CatalogueSyncStatus {
    return this.status;
  }

  isOfflineSearchReady(): boolean {
    return this.status.localRecordCount > 0;
  }

  isCatalogueComplete(): boolean {
    return this.status.isInitialComplete;
  }

  setOnlineStatus(online: boolean) {
    if (this.status.isOnline === online) return;
    const hasPartial = !this.status.isInitialComplete && this.status.localRecordCount > 0;
    this.emit({
      isOnline: online,
      phase: !online
        ? "offline"
        : this.status.isInitialComplete
          ? "up_to_date"
          : this.status.phase === "offline"
            ? hasPartial
              ? "paused"
              : "idle"
            : this.status.phase,
      statusLabel: !online
        ? this.status.isInitialComplete
          ? "Offline — searching complete local catalogue"
          : hasPartial
            ? "Partially Available – Offline (local search active)"
            : "Offline — awaiting internet for initial sync"
        : this.status.isInitialComplete
          ? "Catalogue Ready – Up to date"
          : hasPartial
            ? "Partially Available – Paused"
            : this.status.statusLabel,
    });
  }

  async init(forceRefresh = false): Promise<CatalogueSyncStatus> {
    if (this.initialized && !forceRefresh) return this.status;
    await this.store.init();
    const meta = await this.store.getMeta();
    const actualCount = await this.store.count();
    const logs = await this.store.getLogs(30);

    // Integrity check: if meta claims complete but local store was externally cleared to 0 while totalExpected > 0
    const validComplete = meta.isInitialComplete && (actualCount > 0 || meta.totalExpected === 0);
    const hasPartial = !validComplete && actualCount > 0;

    await this.refreshStorageQuota();

    this.initialized = true;
    const initTotal = validComplete ? actualCount : Math.max(meta.totalExpected || 0, actualCount);
    const initDownloaded = validComplete ? actualCount : Math.max(meta.downloadedCount || 0, actualCount);
    const progress = calculateSyncProgress({
      downloaded: initDownloaded,
      total: initTotal,
      isCommittedComplete: validComplete,
    });

    this.emit({
      phase: validComplete
        ? "up_to_date"
        : meta.lastError
          ? "error"
          : meta.cursorMedicineId || hasPartial
            ? "paused"
            : "idle",
      statusLabel: validComplete
        ? "Catalogue Ready – Up to date"
        : hasPartial
          ? "Partially Available – Paused"
          : meta.lastError
            ? "Interrupted — can resume safely"
            : "Pending initial download",
      isSyncing: false,
      isInitialComplete: validComplete,
      offlineSearchReady: actualCount > 0,
      downloaded: progress.downloaded,
      total: progress.total,
      remaining: progress.remaining,
      percent: progress.percent,
      localRecordCount: actualCount,
      lastSyncedAt: meta.lastSyncedAt,
      catalogueVersion: meta.catalogueVersion || `v${meta.lastSyncVersion || 0}`,
      lastSyncVersion: meta.lastSyncVersion || 0,
      error: meta.lastError,
      logs,
    });

    return this.status;
  }

  private async refreshStorageQuota() {
    if (typeof navigator === "undefined" || !navigator.storage) return;
    try {
      if (typeof navigator.storage.persisted === "function") {
        let granted = await navigator.storage.persisted();
        if (!granted && typeof navigator.storage.persist === "function") {
          granted = await navigator.storage.persist();
        }
        this.status.persistentStorageGranted = granted;
      }
      if (typeof navigator.storage.estimate === "function") {
        const est = await navigator.storage.estimate();
        this.status.storageQuotaBytes = est.quota ?? null;
        this.status.storageUsageBytes = est.usage ?? null;
      }
    } catch {}
  }

  private async log(level: SyncLogEntry["level"], message: string) {
    const entry: SyncLogEntry = { at: new Date().toISOString(), level, message };
    try {
      await this.store.appendLog(entry);
      const logs = await this.store.getLogs(30);
      this.emit({ logs });
    } catch {
      this.emit({ logs: [entry, ...this.status.logs].slice(0, 30) });
    }
  }

  pauseSync() {
    if (this.abortController) {
      this.abortController.abort();
      const progress = calculateSyncProgress({
        downloaded: this.status.downloaded,
        total: this.status.total,
        isCommittedComplete: this.status.isInitialComplete,
      });
      const hasPartial = !this.status.isInitialComplete && this.status.localRecordCount > 0;
      this.emit({
        phase: "paused",
        statusLabel: hasPartial ? "Partially Available – Paused" : "Paused (resumable)",
        isSyncing: false,
        downloaded: progress.downloaded,
        total: progress.total,
        remaining: progress.remaining,
        percent: progress.percent,
      });
    }
  }

  sync(options: { forceFull?: boolean; reason?: string } = {}): Promise<CatalogueSyncStatus> {
    if (this.activePromise) {
      return this.activePromise;
    }

    const runner = this.runSyncInternal(options).finally(() => {
      this.activePromise = null;
      this.abortController = null;
    });
    this.activePromise = runner;
    return runner;
  }

  private async withRetry<T>(fn: () => Promise<T>, signal?: AbortSignal, maxRetries = 3): Promise<T> {
    let lastErr: any;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      throwIfAborted(signal);
      try {
        return await fn();
      } catch (err: any) {
        lastErr = err;
        if (err?.name === "AbortError" || attempt >= maxRetries) break;
        const delayMs = 600 * Math.pow(2, attempt);
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
    throw lastErr;
  }

  private async runSyncInternal(options: { forceFull?: boolean; reason?: string }): Promise<CatalogueSyncStatus> {
    await this.init();

    const online = typeof navigator !== "undefined" ? navigator.onLine !== false : true;
    if (!online) {
      this.emit({
        phase: "offline",
        isOnline: false,
        isSyncing: false,
        statusLabel: this.status.isInitialComplete
          ? "Offline — searching local catalogue"
          : "Offline — awaiting internet for initial sync",
      });
      await this.log("warn", "Sync skipped because device is offline.");
      return this.status;
    }

    await this.refreshStorageQuota();
    const controller = new AbortController();
    this.abortController = controller;
    const signal = controller.signal;

    this.emit({
      phase: "checking",
      isSyncing: true,
      isOnline: true,
      error: null,
      statusLabel: "Checking remote catalogue manifest...",
    });
    await this.log("info", `Started sync (${options.reason || "auto"}).`);

    try {
      let meta = await this.store.getMeta();
      const actualBeforeSync = await this.store.count();
      const manifest = await this.withRetry(() => this.remote.fetchManifest(), signal, 2);
      throwIfAborted(signal);

      const serverActive = Math.max(0, manifest.active_count);
      // Detect stuck partial stores (e.g. legacy 1,000-row truncated builds marked complete) without resetting local data
      const legacyIncompleteLocal =
        meta.isInitialComplete &&
        serverActive > actualBeforeSync &&
        (meta.totalExpected < serverActive ||
          (meta.lastSyncVersion === 0 && actualBeforeSync <= 1000 && serverActive > 1000));

      const needsFull =
        options.forceFull === true ||
        !meta.isInitialComplete ||
        legacyIncompleteLocal ||
        (serverActive > 0 && actualBeforeSync === 0);

      if (needsFull) {
        // NOTE: Never reset existing local records on resume or forceFull; keep them searchable throughout.
        let cursorId = options.forceFull ? null : meta.cursorMedicineId;
        let downloaded = options.forceFull
          ? 0
          : Math.max(meta.downloadedCount || 0, actualBeforeSync);

        if (legacyIncompleteLocal && !cursorId) {
          cursorId = (await this.store.getMaxMedicineId?.()) ?? null;
          downloaded = actualBeforeSync;
          await this.log(
            "info",
            `Resuming incomplete local catalogue from ${actualBeforeSync.toLocaleString()} existing records (cursor: ${cursorId || "start"}).`
          );
        }

        let snapshotMax =
          meta.snapshotMaxVersion > 0 && cursorId
            ? meta.snapshotMaxVersion
            : manifest.max_sync_version;

        const initialTotal = Math.max(serverActive, downloaded);
        meta = await this.store.saveMeta({
          isInitialComplete: false,
          totalExpected: initialTotal,
          snapshotMaxVersion: snapshotMax,
          cursorMedicineId: cursorId,
          downloadedCount: downloaded,
          localRecordCount: actualBeforeSync,
          lastError: null,
        });

        const startProgress = calculateSyncProgress({
          downloaded,
          total: initialTotal,
          isCommittedComplete: false,
        });
        this.emit({
          phase: "downloading_full",
          isSyncing: true,
          isInitialComplete: false,
          offlineSearchReady: actualBeforeSync > 0,
          localRecordCount: actualBeforeSync,
          statusLabel:
            actualBeforeSync > 0
              ? "Partially Available – Syncing"
              : "Downloading medicine catalogue...",
          total: startProgress.total,
          downloaded: startProgress.downloaded,
          remaining: startProgress.remaining,
          percent: startProgress.percent,
        });

        let batchIndex = 0;
        let didReconcilePass = false;
        let hasMore = serverActive > 0;
        let verifiedExpected = Math.max(serverActive, downloaded);

        while (hasMore || didReconcilePass === false) {
          while (hasMore) {
            throwIfAborted(signal);
            const batch = await this.withRetry(
              () =>
                this.remote.fetchFullBatch({
                  afterMedicineId: cursorId,
                  limit: this.batchSize,
                  maxSyncVersion: snapshotMax > 0 ? snapshotMax : null,
                  signal,
                }),
              signal,
              3
            );
            throwIfAborted(signal);

            if (batch.items.length > 0) {
              await this.store.upsertBatch(batch.items);
            }

            const batchCommittedCount = batch.items.length > 0 ? batch.items.length : batch.count;
            const prevCursor = cursorId;
            if (!didReconcilePass) {
              downloaded += batchCommittedCount;
            }
            cursorId = batch.last_medicine_id;

            const cursorAdvanced =
              Boolean(cursorId) && cursorId !== prevCursor && batchCommittedCount > 0;
            hasMore = Boolean(batch.has_more) && cursorAdvanced;

            if (batch.batch_max_sync_version > snapshotMax) {
              snapshotMax = batch.batch_max_sync_version;
            }

            const shouldExactCount =
              batchIndex === 0 || !hasMore || batchIndex % 10 === 0 || didReconcilePass;
            const currentLocalCount = shouldExactCount
              ? await this.store.count()
              : Math.max(actualBeforeSync, downloaded);

            if (didReconcilePass) {
              downloaded = Math.max(downloaded, currentLocalCount);
            }

            const totalSoFar = Math.max(serverActive, downloaded, currentLocalCount);

            // Persist cursor STRICTLY after batch commit succeeds
            meta = await this.store.saveMeta({
              isInitialComplete: false,
              cursorMedicineId: cursorId,
              downloadedCount: downloaded,
              snapshotMaxVersion: snapshotMax,
              totalExpected: totalSoFar,
              localRecordCount: currentLocalCount,
            });

            if (batchIndex === 0 && currentLocalCount > 0) {
              // Make Batch #1 immediately searchable in the active session
              clearCatalogueSearchCache();
            }

            const stepProgress = calculateSyncProgress({
              downloaded: didReconcilePass ? currentLocalCount : downloaded,
              total: totalSoFar,
              isCommittedComplete: false,
            });

            this.emit({
              phase: "downloading_full",
              isSyncing: true,
              isInitialComplete: false,
              offlineSearchReady: currentLocalCount > 0,
              downloaded: stepProgress.downloaded,
              total: stepProgress.total,
              remaining: stepProgress.remaining,
              percent: stepProgress.percent,
              localRecordCount: currentLocalCount,
              statusLabel: hasMore
                ? currentLocalCount > 0
                  ? "Partially Available – Syncing"
                  : "Downloading medicine catalogue..."
                : "Verifying committed records...",
            });

            batchIndex++;
            if (batchIndex % 10 === 0 || !hasMore) {
              await this.log(
                "info",
                `Full sync committed ${stepProgress.downloaded.toLocaleString()} / ${stepProgress.total.toLocaleString()} records (${stepProgress.percent.toFixed(2)}%, batch #${batchIndex}).`
              );
            }

            if (hasMore) {
              // Yield to UI event loop so medicine search and purchase entry stay responsive
              await new Promise((r) => setTimeout(r, 25));
            }
          }

          const liveCountAfterLoop = await this.store.count();
          verifiedExpected = Math.max(serverActive, downloaded);
          if (liveCountAfterLoop < serverActive) {
            const liveManifest = await this.withRetry(() => this.remote.fetchManifest(), signal, 1);
            verifiedExpected = Math.max(0, liveManifest.active_count);
          }

          // If a resumed cursor missed rows earlier in keyset order, run one idempotent reconciliation pass without wiping records
          if (
            !didReconcilePass &&
            verifiedExpected > 0 &&
            liveCountAfterLoop < verifiedExpected &&
            actualBeforeSync > 0
          ) {
            didReconcilePass = true;
            cursorId = null;
            hasMore = true;
            await this.log(
              "warn",
              `Local store has ${liveCountAfterLoop.toLocaleString()} / ${verifiedExpected.toLocaleString()} records; reconciling missing keyset range without clearing local records.`
            );
            continue;
          }
          break;
        }

        const finalCount = await this.store.count();
        if (verifiedExpected > 0 && finalCount < verifiedExpected && downloaded < verifiedExpected) {
          await this.store.saveMeta({
            isInitialComplete: false,
            totalExpected: verifiedExpected,
            downloadedCount: Math.max(finalCount, downloaded),
            localRecordCount: finalCount,
            cursorMedicineId: cursorId,
          });
          throw new Error(
            `Incomplete catalogue batch response: committed ${finalCount.toLocaleString()} of ${verifiedExpected.toLocaleString()} records.`
          );
        }

        if (verifiedExpected > 0 && finalCount === 0) {
          throw new Error("Local storage verification failed: 0 records persisted after sync.");
        }

        const syncedAt = new Date().toISOString();
        const finalVersion = snapshotMax || manifest.max_sync_version || 1;
        const completedTotal = finalCount;
        meta = await this.store.saveMeta({
          isInitialComplete: true,
          cursorMedicineId: null,
          lastSyncVersion: finalVersion,
          lastSyncedAt: syncedAt,
          totalExpected: completedTotal,
          downloadedCount: completedTotal,
          localRecordCount: finalCount,
          catalogueVersion: `v${finalVersion}`,
          lastError: null,
        });

        clearCatalogueSearchCache();
        await this.log("info", `Initial full sync completed cleanly (${finalCount.toLocaleString()} records, v${finalVersion}).`);
      }

      // Always execute incremental delta catch-up afterward (captures changes during initial sync or since last sync)
      await this.runIncrementalDelta(meta, signal);

      const finalMeta = await this.store.getMeta();
      const verifiedCount = await this.store.count();
      const complete =
        finalMeta.isInitialComplete && (verifiedCount > 0 || finalMeta.totalExpected === 0);
      const finalTotal = complete
        ? verifiedCount
        : Math.max(finalMeta.totalExpected, verifiedCount);
      const finalProgress = calculateSyncProgress({
        downloaded: complete ? verifiedCount : Math.max(finalMeta.downloadedCount, verifiedCount),
        total: finalTotal,
        isCommittedComplete: complete,
      });

      this.emit({
        phase: complete ? "up_to_date" : verifiedCount > 0 ? "paused" : "error",
        statusLabel: complete
          ? "Catalogue Ready – Up to date"
          : verifiedCount > 0
            ? "Partially Available – Paused"
            : "Sync incomplete — resume required",
        isSyncing: false,
        isInitialComplete: complete,
        offlineSearchReady: verifiedCount > 0,
        downloaded: finalProgress.downloaded,
        total: finalProgress.total,
        remaining: finalProgress.remaining,
        percent: finalProgress.percent,
        localRecordCount: verifiedCount,
        lastSyncedAt: finalMeta.lastSyncedAt,
        catalogueVersion: finalMeta.catalogueVersion,
        lastSyncVersion: finalMeta.lastSyncVersion,
        error: null,
      });

      return this.status;
    } catch (err: any) {
      if (err?.name === "AbortError") {
        const pausedMeta = await this.store.getMeta().catch(() => null);
        const pausedLocalCount = await this.store.count().catch(() => this.status.localRecordCount);
        const pausedComplete = Boolean(pausedMeta?.isInitialComplete);
        const pausedProgress = calculateSyncProgress({
          downloaded: pausedMeta?.downloadedCount ?? pausedLocalCount,
          total: pausedMeta?.totalExpected ?? this.status.total,
          isCommittedComplete: pausedComplete,
        });
        const hasPartial = !pausedComplete && pausedLocalCount > 0;
        this.emit({
          phase: "paused",
          isSyncing: false,
          isInitialComplete: pausedComplete,
          offlineSearchReady: pausedLocalCount > 0,
          localRecordCount: pausedLocalCount,
          statusLabel: hasPartial ? "Partially Available – Paused" : "Paused (resumable)",
          downloaded: pausedProgress.downloaded,
          total: pausedProgress.total,
          remaining: pausedProgress.remaining,
          percent: pausedProgress.percent,
        });
        await this.log("warn", "Sync paused by caller; cursor safely preserved.");
        return this.status;
      }

      const msg = err?.message || String(err);
      const latestMeta = await this.store.saveMeta({ lastError: msg }).catch(() => null);
      const errLocalCount = await this.store.count().catch(() => this.status.localRecordCount);
      await this.log("error", `Sync failed: ${msg}`);

      const errComplete = Boolean(latestMeta?.isInitialComplete);
      const errProgress = calculateSyncProgress({
        downloaded: latestMeta?.downloadedCount ?? errLocalCount,
        total: latestMeta?.totalExpected ?? this.status.total,
        isCommittedComplete: errComplete,
      });
      const hasPartial = !errComplete && errLocalCount > 0;

      this.emit({
        phase: "error",
        isSyncing: false,
        isInitialComplete: errComplete,
        offlineSearchReady: errLocalCount > 0,
        localRecordCount: errLocalCount,
        statusLabel: hasPartial
          ? "Partially Available – Paused"
          : "Interrupted — can resume safely",
        downloaded: errProgress.downloaded,
        total: errProgress.total,
        remaining: errProgress.remaining,
        percent: errProgress.percent,
        error: msg,
      });
      return this.status;
    }
  }

  private async runIncrementalDelta(meta: LocalSyncMeta, signal: AbortSignal) {
    let sinceVer = meta.lastSyncVersion || 0;
    let sinceAt = meta.lastSyncedAt;
    let hasMore = true;
    let totalUpserted = 0;
    let totalRemoved = 0;

    this.emit({
      phase: "downloading_delta",
      statusLabel: "Checking incremental catalogue updates...",
    });

    while (hasMore) {
      throwIfAborted(signal);
      const delta = await this.withRetry(
        () =>
          this.remote.fetchDeltaBatch({
            sinceSyncVersion: sinceVer,
            sinceUpdatedAt: sinceAt,
            limit: this.batchSize,
            signal,
          }),
        signal,
        3
      );
      throwIfAborted(signal);

      // Resolve causal ordering per medicine_id using highest sync_version
      const actionMap = new Map<
        string,
        { kind: "upsert" | "remove"; syncVer: number; row?: CatalogueMedicine }
      >();

      for (const row of delta.upserts) {
        const sv = Number((row as any).sync_version) || 0;
        const prev = actionMap.get(row.medicine_id);
        if (!prev || sv >= prev.syncVer) {
          actionMap.set(row.medicine_id, { kind: "upsert", syncVer: sv, row });
        }
      }

      for (const rem of delta.removals) {
        const sv = Number(rem.sync_version) || 0;
        const prev = actionMap.get(rem.medicine_id);
        if (!prev || sv >= prev.syncVer) {
          actionMap.set(rem.medicine_id, { kind: "remove", syncVer: sv });
        }
      }

      const toUpsert: CatalogueMedicine[] = [];
      const toDelete: string[] = [];
      for (const [id, act] of actionMap.entries()) {
        if (act.kind === "upsert" && act.row) toUpsert.push(act.row);
        else toDelete.push(id);
      }

      if (toUpsert.length > 0) {
        totalUpserted += await this.store.upsertBatch(toUpsert);
      }
      if (toDelete.length > 0) {
        totalRemoved += await this.store.deleteBatch(toDelete);
      }

      sinceVer = Math.max(sinceVer, delta.next_sync_version || sinceVer);
      sinceAt = delta.latest_updated_at || sinceAt || new Date().toISOString();
      hasMore = Boolean(delta.has_more) && (delta.upserts.length > 0 || delta.removals.length > 0);

      const currentCount = await this.store.count();
      await this.store.saveMeta({
        lastSyncVersion: sinceVer,
        lastSyncedAt: new Date().toISOString(),
        localRecordCount: currentCount,
        catalogueVersion: `v${sinceVer}`,
      });
    }

    if (totalUpserted > 0 || totalRemoved > 0) {
      clearCatalogueSearchCache();
      await this.log(
        "info",
        `Incremental sync applied ${totalUpserted} updates/adds and ${totalRemoved} removals (now v${sinceVer}).`
      );
    } else {
      await this.store.saveMeta({ lastSyncedAt: new Date().toISOString() });
    }
  }

  async searchLocal(
    query: string,
    limit = DEFAULT_SEARCH_LIMIT,
    offset = 0,
    signal?: AbortSignal
  ) {
    await this.init();
    return this.store.search(query, limit, offset, signal);
  }
}

export const defaultIndexedDbStore = new IndexedDBCatalogueStore();
export const catalogueSync = new CatalogueSyncController(defaultIndexedDbStore, SUPABASE_CATALOGUE_REMOTE);
