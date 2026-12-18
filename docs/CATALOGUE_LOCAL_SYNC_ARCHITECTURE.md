# RSP MediBill – Local Medicine Catalogue & Auto-Sync Architecture

## Overview

RSP MediBill separates the **Global Master Medicine Catalogue** (`public.medicine_catalogue`) from **Tenant Shop Inventory** (`public.medicines`). To eliminate repeated Supabase search latency and provide full offline search capability, each device/browser downloads the active master catalogue once in resumable batches and synchronizes only incremental deltas thereafter.

- **Central Master Source of Truth**: Supabase PostgreSQL (`public.medicine_catalogue`, `public.medicine_catalogue_deletions`)
- **Android Application**: SQLite (`MedicineCatalogueDbHelper.kt`, `MedicineCatalogueRepository.kt`, `CatalogueSyncManager.kt`, `CatalogueSyncWorker.kt`)
- **Website / Browser**: IndexedDB (`IndexedDBCatalogueStore`, `CatalogueSyncController` in `src/lib/catalogue-sync-engine.ts`)
- **Runnable SQLite Core (Desktop/Verification)**: `src/lib/sqlite-catalogue-store.cjs`

---

## 1. Supabase Server Architecture (Migration 038)

File: `supabase/migrations/portal/038_catalogue_local_sync_and_tombstones.sql`

1. **Monotonic Sync Sequence & Auto-Timestamp Trigger**:
   - `public.medicine_catalogue_sync_seq` increments on every `INSERT` and `UPDATE` via `BEFORE INSERT OR UPDATE` trigger `trg_medicine_catalogue_touch_sync`, maintaining both `updated_at = clock_timestamp()` and `sync_version = nextval(...)`.
2. **Tombstone Deletion Log**:
   - `public.medicine_catalogue_deletions (id, medicine_id, deleted_at, sync_version, reason)` captures hard deletions via `AFTER DELETE` trigger `trg_medicine_catalogue_record_deletion` (covering single hard deletes and full resets).
   - Soft deletes (`is_deleted = true`) and deactivations (`is_active = false`) bump `sync_version` and `updated_at` in `medicine_catalogue` so incremental clients remove them locally.
3. **Keyset-Paginated RPCs (`SECURITY DEFINER`, authenticated-only, no `service_role` keys in clients)**:
   - `fn_get_catalogue_sync_manifest()`: Returns live `active_count`, `total_count`, `max_sync_version`, and `latest_updated_at`. Record counts are never hardcoded.
   - `fn_sync_catalogue_full_batch(p_after_medicine_id, p_limit, p_max_sync_version)`: Keyset pagination ordered by `medicine_id ASC` (`p_limit` bounded `100..2000`, default `1500`).
   - `fn_sync_catalogue_delta(p_since_sync_version, p_since_updated_at, p_limit)`: Streams `upserts` (active changes) and `removals` (deactivations, soft deletes, and hard-delete tombstones) ordered monotonically by `sync_version ASC`.

---

## 2. Resumable Initial Sync & Incremental Delta Lifecycle

1. **Batch Commit Before Cursor Advance**:
   - Each batch (`1500` records) is written inside an atomic local DB transaction (`BEGIN IMMEDIATE ... COMMIT` in SQLite; `readwrite` transaction in IndexedDB).
   - Only after the batch commits does the client persist `cursor_medicine_id`, `downloaded_count`, and `snapshot_max_version` into `catalogue_sync_meta` / `sync_meta`.
   - If interrupted (app killed, browser refreshed, network dropped), the next sync resumes cleanly from `cursor_medicine_id`.
2. **Integrity & Honest Progress**:
   - `is_initial_complete` is set to `true` **only** after the final batch (`has_more = false`) commits cleanly and record count is verified.
   - Existing complete local data is **never** wiped before a replacement sync finishes.
3. **Incremental Delta Catch-Up**:
   - Immediately after initial sync completes (and on subsequent app launches, logins, online restoration, periodic background intervals, or manual Sync Now), `fn_sync_catalogue_delta` downloads only rows where `sync_version > last_sync_version`.
   - Per `medicine_id`, causal conflicts (e.g., delete at v10 then re-insert at v25) are resolved deterministically by highest `sync_version`.
4. **Concurrency & Locking**:
   - `CatalogueSyncController` (Web) holds a single-flight promise lock; `CatalogueSyncManager` (Android) holds a coroutine `Mutex`. Duplicate sync triggers share or skip safely without parallel writes.

---

## 3. Local Search Engine & 7-Tier Priority Ranking

Both SQLite (`MedicineCatalogueRepository.kt` / `sqlite-catalogue-store.cjs`) and IndexedDB (`IndexedDBCatalogueStore.search`) filter strictly on `is_deleted = false AND is_active = true`, operate case-insensitively across lowercase shadow columns/indexes without loading the catalogue into memory, and apply the identical 7-tier ranking:

1. Exact Brand Name (`brand_name_lc = q`)
2. Brand Name Prefix (`brand_name_lc >= q AND brand_name_lc < q || \uffff`)
3. Exact Medicine ID & Prefix (`medicine_id_lc`)
4. Partial Brand Name (`brand_name_lc LIKE '%q%'`, word-boundary prioritized)
5. Drug Composition (`drug_composition_lc`)
6. Company Name / Manufacturer / Marketing Company (`company_name_lc`, `manufacturer_lc`, `marketing_company_lc`)
7. Strength & Dosage Form (`strength_lc`, `dosage_form_lc`)

---

## 4. Offline / Online Behavior Matrix

| Situation | Runtime Behavior |
|---|---|
| First launch (online) | Starts resumable full catalogue sync (`1,500`/batch); search uses Supabase online RPC until complete |
| Initial sync interrupted | Preserves downloaded batches + `cursor_medicine_id`; resumes automatically on restart or reconnect |
| Initial sync complete | Searches execute strictly against local DB (SQLite / IndexedDB); zero Supabase calls needed |
| Internet unavailable (post-sync) | Searches complete local catalogue offline (`Up to date` -> `Offline (Local DB Active)`) |
| Internet restored | Automatically runs incremental delta sync (or resumes interrupted initial download) |
| Super Admin adds/edits/deactivates/deletes | Trigger updates `sync_version`/`updated_at` or tombstone log; clients pull only the changed record |
| Browser Quota / Storage | Requests `navigator.storage.persist()` cleanly and isolates cursor per device/browser |

---

## 5. Android SQLite Module Integration Note

No Android/Gradle project exists in the `c:\RSP Softwares\RSP MediBill` workspace (the repository is React + Vite + TanStack Start + Electron). The Android implementation is delivered as a standalone, drop-in Kotlin module under `android/medicine-catalogue-sync/`:

- `MedicineCatalogueDbHelper.kt`: SQLite WAL database (`rsp_medibill_catalogue.db`, schema v2), lowercase shadow columns (`*_lc`), and composite `(is_active, is_deleted, *_lc)` indexes + v1 -> v2 migration.
- `MedicineCatalogueModels.kt`: Data entities (`CatalogueMedicineEntity`, `LocalSyncMeta`, `CatalogueSyncUiState`, `LocalSearchResult`).
- `MedicineCatalogueRepository.kt`: Transactional batch upserts, tombstone deletes, and single-column indexed 7-tier SQLite search.
- `CatalogueSyncManager.kt`: Coroutine `Mutex` single-flight coordinator, `ConnectivityManager.NetworkCallback` resume hook, resumable full + incremental delta sync, and `StateFlow<CatalogueSyncUiState>`.
- `CatalogueSyncWorker.kt`: `WorkManager` `CoroutineWorker` constrained to `NetworkType.CONNECTED` (one-off + 12h periodic scheduling).
- `CatalogueSyncStatusCard.kt`: Jetpack Compose progress bar & synchronized status UI.

---

## 6. Measured Verification & Benchmark Results

- **274,148-Record Node `node:sqlite` + FTS5 Trigram Benchmark (`tests/catalogue-local-sync.test.cjs`)**:
  - Bulk batched insert (274,148 records, 2,000/batch): `54,122.27 ms`
  - Exact brand lookup (`"Dolo 650"`): `49.64 ms`
  - Brand prefix (`"Pan-D"`): `54.73 ms`
  - Exact/prefix Medicine ID (`"ACA0002"`): `50.25 ms`
  - FTS5 trigram partial match (`"Care 15000"`): `73.04 ms`
  - Composition prefix (`"Cefixime"`): `5.74 ms`
  - Manufacturer (`"Mankind"`): `68.40 ms`
- **Chromium IndexedDB End-to-End Verification (Production `.output/server/index.mjs`, 6,000-Record Mock Catalogue)**:
  - Full resumable download completed in 4 batches (`1,500`/batch), offline detection + offline search passed, online recovery incremental delta (`v6002` + tombstone deletion) passed, and `0` Supabase search RPC calls occurred after sync.
  - Chromium IndexedDB cursor lookup latency (`6,000` rows): exact brand `0.8 ms`, prefix `0.6 ms`, medicine ID `0.5 ms`, manufacturer `2.6 ms`.
