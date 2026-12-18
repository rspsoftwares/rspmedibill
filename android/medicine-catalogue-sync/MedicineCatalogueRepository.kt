package com.rspsoftwares.medibill.catalogue

import android.content.ContentValues
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import kotlin.math.max
import kotlin.math.min

/**
 * Transactional SQLite Repository & 7-Tier Ranked Local Medicine Search.
 * Executes completely offline on background IO dispatchers with bounded memory.
 */
class MedicineCatalogueRepository(
    private val dbHelper: MedicineCatalogueDbHelper,
) {
    private val upsertSql = """
        INSERT INTO ${MedicineCatalogueDbHelper.TABLE_CATALOGUE} (
            medicine_id, brand_name, company_name, types, drug_composition, strength,
            component_in_pack, dosage_form, ethical_generic_classification,
            prescription_requirement, pack_size, pack_unit, mrp_inr, manufacturer,
            marketing_company, therapeutic_class, listing_status, source_url, image_link,
            is_active, is_imported, is_edited, is_deleted, created_at, updated_at, sync_version,
            brand_name_lc, medicine_id_lc, drug_composition_lc, company_name_lc,
            manufacturer_lc, marketing_company_lc, strength_lc, dosage_form_lc
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(medicine_id) DO UPDATE SET
            brand_name=excluded.brand_name, company_name=excluded.company_name,
            types=excluded.types, drug_composition=excluded.drug_composition,
            strength=excluded.strength, component_in_pack=excluded.component_in_pack,
            dosage_form=excluded.dosage_form,
            ethical_generic_classification=excluded.ethical_generic_classification,
            prescription_requirement=excluded.prescription_requirement,
            pack_size=excluded.pack_size, pack_unit=excluded.pack_unit,
            mrp_inr=excluded.mrp_inr, manufacturer=excluded.manufacturer,
            marketing_company=excluded.marketing_company,
            therapeutic_class=excluded.therapeutic_class, listing_status=excluded.listing_status,
            source_url=excluded.source_url, image_link=excluded.image_link,
            is_active=excluded.is_active, is_imported=excluded.is_imported,
            is_edited=excluded.is_edited, is_deleted=excluded.is_deleted,
            updated_at=excluded.updated_at, sync_version=excluded.sync_version,
            brand_name_lc=excluded.brand_name_lc, medicine_id_lc=excluded.medicine_id_lc,
            drug_composition_lc=excluded.drug_composition_lc,
            company_name_lc=excluded.company_name_lc, manufacturer_lc=excluded.manufacturer_lc,
            marketing_company_lc=excluded.marketing_company_lc,
            strength_lc=excluded.strength_lc, dosage_form_lc=excluded.dosage_form_lc
    """.trimIndent()

    fun upsertBatch(items: List<CatalogueMedicineEntity>): Int {
        if (items.isEmpty()) return 0
        val db = dbHelper.writableDatabase
        var written = 0
        db.beginTransaction()
        try {
            val stmt = db.compileStatement(upsertSql)
            val delStmt = db.compileStatement(
                "DELETE FROM ${MedicineCatalogueDbHelper.TABLE_CATALOGUE} WHERE medicine_id = ?"
            )
            for (item in items) {
                val id = item.medicineId.trim()
                val brand = item.brandName.trim()
                if (id.isEmpty() || brand.isEmpty()) continue
                if (item.isDeleted || !item.isActive) {
                    delStmt.clearBindings()
                    delStmt.bindString(1, id)
                    delStmt.executeUpdateDelete()
                    continue
                }
                stmt.clearBindings()
                stmt.bindString(1, id)
                stmt.bindString(2, brand)
                bindNullableString(stmt, 3, item.companyName)
                bindNullableString(stmt, 4, item.types)
                bindNullableString(stmt, 5, item.drugComposition)
                bindNullableString(stmt, 6, item.strength)
                bindNullableString(stmt, 7, item.componentInPack)
                bindNullableString(stmt, 8, item.dosageForm)
                bindNullableString(stmt, 9, item.ethicalGenericClassification)
                bindNullableString(stmt, 10, item.prescriptionRequirement)
                bindNullableString(stmt, 11, item.packSize)
                bindNullableString(stmt, 12, item.packUnit)
                if (item.mrpInr != null) stmt.bindDouble(13, item.mrpInr) else stmt.bindNull(13)
                bindNullableString(stmt, 14, item.manufacturer)
                bindNullableString(stmt, 15, item.marketingCompany)
                bindNullableString(stmt, 16, item.therapeuticClass)
                bindNullableString(stmt, 17, item.listingStatus)
                bindNullableString(stmt, 18, item.sourceUrl)
                bindNullableString(stmt, 19, item.imageLink)
                stmt.bindLong(20, if (item.isActive) 1L else 0L)
                stmt.bindLong(21, if (item.isImported) 1L else 0L)
                stmt.bindLong(22, if (item.isEdited) 1L else 0L)
                stmt.bindLong(23, if (item.isDeleted) 1L else 0L)
                bindNullableString(stmt, 24, item.createdAt)
                bindNullableString(stmt, 25, item.updatedAt)
                stmt.bindLong(26, item.syncVersion)
                stmt.bindString(27, brand.lowercase())
                stmt.bindString(28, id.lowercase())
                stmt.bindString(29, (item.drugComposition ?: "").trim().lowercase())
                stmt.bindString(30, (item.companyName ?: "").trim().lowercase())
                stmt.bindString(31, (item.manufacturer ?: "").trim().lowercase())
                stmt.bindString(32, (item.marketingCompany ?: "").trim().lowercase())
                stmt.bindString(33, (item.strength ?: "").trim().lowercase())
                stmt.bindString(34, (item.dosageForm ?: "").trim().lowercase())
                stmt.executeInsert()
                written++
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return written
    }

    fun deleteBatch(medicineIds: List<String>): Int {
        if (medicineIds.isEmpty()) return 0
        val db = dbHelper.writableDatabase
        var removed = 0
        db.beginTransaction()
        try {
            val delStmt = db.compileStatement(
                "DELETE FROM ${MedicineCatalogueDbHelper.TABLE_CATALOGUE} WHERE medicine_id = ?"
            )
            for (raw in medicineIds) {
                val id = raw.trim()
                if (id.isNotEmpty()) {
                    delStmt.clearBindings()
                    delStmt.bindString(1, id)
                    removed += delStmt.executeUpdateDelete()
                }
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return removed
    }

    fun countActive(): Long {
        val db = dbHelper.readableDatabase
        db.rawQuery(
            "SELECT COUNT(*) FROM ${MedicineCatalogueDbHelper.TABLE_CATALOGUE} WHERE is_deleted = 0 AND is_active = 1",
            null
        ).use { c ->
            return if (c.moveToFirst()) c.getLong(0) else 0L
        }
    }

    fun getMeta(): LocalSyncMeta {
        val db = dbHelper.readableDatabase
        db.rawQuery(
            "SELECT * FROM ${MedicineCatalogueDbHelper.TABLE_SYNC_META} WHERE key = 'catalogue_meta'",
            null
        ).use { c ->
            if (!c.moveToFirst()) return LocalSyncMeta()
            return LocalSyncMeta(
                schemaVersion = c.getInt(c.getColumnIndexOrThrow("schema_version")),
                isInitialComplete = c.getInt(c.getColumnIndexOrThrow("is_initial_complete")) == 1,
                cursorMedicineId = c.getStringOrNull("cursor_medicine_id"),
                snapshotMaxVersion = c.getLong(c.getColumnIndexOrThrow("snapshot_max_version")),
                lastSyncVersion = c.getLong(c.getColumnIndexOrThrow("last_sync_version")),
                lastSyncedAt = c.getStringOrNull("last_synced_at"),
                totalExpected = c.getLong(c.getColumnIndexOrThrow("total_expected")),
                downloadedCount = c.getLong(c.getColumnIndexOrThrow("downloaded_count")),
                localRecordCount = c.getLong(c.getColumnIndexOrThrow("local_record_count")),
                catalogueVersion = c.getStringOrNull("catalogue_version") ?: "v0",
                lastError = c.getStringOrNull("last_error"),
            )
        }
    }

    fun saveMeta(meta: LocalSyncMeta) {
        val db = dbHelper.writableDatabase
        val cv = ContentValues().apply {
            put("key", "catalogue_meta")
            put("schema_version", meta.schemaVersion)
            put("is_initial_complete", if (meta.isInitialComplete) 1 else 0)
            put("cursor_medicine_id", meta.cursorMedicineId)
            put("snapshot_max_version", meta.snapshotMaxVersion)
            put("last_sync_version", meta.lastSyncVersion)
            put("last_synced_at", meta.lastSyncedAt)
            put("total_expected", meta.totalExpected)
            put("downloaded_count", meta.downloadedCount)
            put("local_record_count", meta.localRecordCount)
            put("catalogue_version", meta.catalogueVersion)
            put("last_error", meta.lastError)
        }
        db.insertWithOnConflict(
            MedicineCatalogueDbHelper.TABLE_SYNC_META,
            null,
            cv,
            SQLiteDatabase.CONFLICT_REPLACE
        )
    }

    fun appendLog(level: String, message: String, timestampIso: String) {
        val db = dbHelper.writableDatabase
        val cv = ContentValues().apply {
            put("at", timestampIso)
            put("level", level)
            put("message", message)
        }
        db.insert(MedicineCatalogueDbHelper.TABLE_SYNC_LOGS, null, cv)
    }

    /**
     * Staged 7-tier case-insensitive SQLite search using indexed range scans first
     * and bounded LIMITs so only required rows enter memory.
     */
    fun searchLocal(rawQuery: String, limit: Int = 20, offset: Int = 0): LocalSearchResult {
        val clean = rawQuery.trim().take(100)
        if (clean.isEmpty()) return LocalSearchResult(emptyList(), hasMore = false, elapsedMs = 0.0)

        val t0 = System.nanoTime()
        val safeLimit = min(50, max(1, limit))
        val safeOffset = max(0, offset)
        val target = safeOffset + safeLimit + 1

        val q = clean.lowercase()
        val upper = q + "\uffff"
        val esc = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        val contains = "%$esc%"
        val wordBoundary = "% $esc%"
        val hyphenBoundary = "%-$esc%"

        val db = dbHelper.readableDatabase
        val seen = HashSet<String>(target * 2)
        val collected = ArrayList<CatalogueMedicineEntity>(target)

        fun collect(sql: String, args: Array<String>) {
            if (collected.size >= target) return
            val need = (target - collected.size).toString()
            db.rawQuery(sql, args + need).use { c ->
                while (c.moveToNext()) {
                    val entity = cursorToEntity(c)
                    if (seen.add(entity.medicineId)) {
                        collected.add(entity)
                    }
                }
            }
        }

        val t = MedicineCatalogueDbHelper.TABLE_CATALOGUE
        // 1. Exact brand name
        collect("SELECT * FROM $t WHERE is_deleted=0 AND is_active=1 AND brand_name_lc=? LIMIT ?", arrayOf(q))
        // 2. Brand name prefix
        collect("SELECT * FROM $t WHERE is_deleted=0 AND is_active=1 AND brand_name_lc>=? AND brand_name_lc<? AND brand_name_lc!=? ORDER BY LENGTH(brand_name_lc) ASC, brand_name_lc ASC LIMIT ?", arrayOf(q, upper, q))
        // 3. Exact & prefix medicine_id
        collect("SELECT * FROM $t WHERE is_deleted=0 AND is_active=1 AND medicine_id_lc=? LIMIT ?", arrayOf(q))
        collect("SELECT * FROM $t WHERE is_deleted=0 AND is_active=1 AND medicine_id_lc>=? AND medicine_id_lc<? AND medicine_id_lc!=? ORDER BY medicine_id_lc ASC LIMIT ?", arrayOf(q, upper, q))
        // 4. Partial brand name (word-boundary preferred)
        collect("SELECT * FROM $t WHERE is_deleted=0 AND is_active=1 AND (brand_name_lc LIKE ? ESCAPE '\\' OR brand_name_lc LIKE ? ESCAPE '\\') LIMIT ?", arrayOf(wordBoundary, hyphenBoundary))
        collect("SELECT * FROM $t WHERE is_deleted=0 AND is_active=1 AND brand_name_lc LIKE ? ESCAPE '\\' LIMIT ?", arrayOf(contains))
        // 5. Composition prefix then partial
        collect("SELECT * FROM $t WHERE is_deleted=0 AND is_active=1 AND drug_composition_lc>=? AND drug_composition_lc<? LIMIT ?", arrayOf(q, upper))
        collect("SELECT * FROM $t WHERE is_deleted=0 AND is_active=1 AND drug_composition_lc LIKE ? ESCAPE '\\' LIMIT ?", arrayOf(contains))
        // 6. Company / Manufacturer / Marketing Company (single-column queries preserve B-tree index usage)
        collect("SELECT * FROM $t WHERE is_deleted=0 AND is_active=1 AND manufacturer_lc>=? AND manufacturer_lc<? LIMIT ?", arrayOf(q, upper))
        collect("SELECT * FROM $t WHERE is_deleted=0 AND is_active=1 AND marketing_company_lc>=? AND marketing_company_lc<? LIMIT ?", arrayOf(q, upper))
        collect("SELECT * FROM $t WHERE is_deleted=0 AND is_active=1 AND company_name_lc>=? AND company_name_lc<? LIMIT ?", arrayOf(q, upper))
        collect("SELECT * FROM $t WHERE is_deleted=0 AND is_active=1 AND manufacturer_lc LIKE ? ESCAPE '\\' LIMIT ?", arrayOf(contains))
        collect("SELECT * FROM $t WHERE is_deleted=0 AND is_active=1 AND marketing_company_lc LIKE ? ESCAPE '\\' LIMIT ?", arrayOf(contains))
        collect("SELECT * FROM $t WHERE is_deleted=0 AND is_active=1 AND company_name_lc LIKE ? ESCAPE '\\' LIMIT ?", arrayOf(contains))
        // 7. Strength & Dosage Form (single-column queries preserve B-tree index usage)
        collect("SELECT * FROM $t WHERE is_deleted=0 AND is_active=1 AND strength_lc>=? AND strength_lc<? LIMIT ?", arrayOf(q, upper))
        collect("SELECT * FROM $t WHERE is_deleted=0 AND is_active=1 AND dosage_form_lc>=? AND dosage_form_lc<? LIMIT ?", arrayOf(q, upper))
        collect("SELECT * FROM $t WHERE is_deleted=0 AND is_active=1 AND strength_lc LIKE ? ESCAPE '\\' LIMIT ?", arrayOf(contains))
        collect("SELECT * FROM $t WHERE is_deleted=0 AND is_active=1 AND dosage_form_lc LIKE ? ESCAPE '\\' LIMIT ?", arrayOf(contains))

        val hasMore = collected.size > safeOffset + safeLimit
        val slice = if (safeOffset >= collected.size) emptyList() else collected.subList(safeOffset, min(collected.size, safeOffset + safeLimit))
        val elapsedMs = (System.nanoTime() - t0) / 1_000_000.0
        return LocalSearchResult(items = slice, hasMore = hasMore, elapsedMs = elapsedMs)
    }

    private fun cursorToEntity(c: Cursor): CatalogueMedicineEntity {
        val mrpIdx = c.getColumnIndexOrThrow("mrp_inr")
        return CatalogueMedicineEntity(
            medicineId = c.getString(c.getColumnIndexOrThrow("medicine_id")),
            brandName = c.getString(c.getColumnIndexOrThrow("brand_name")),
            companyName = c.getStringOrNull("company_name"),
            types = c.getStringOrNull("types"),
            drugComposition = c.getStringOrNull("drug_composition"),
            strength = c.getStringOrNull("strength"),
            componentInPack = c.getStringOrNull("component_in_pack"),
            dosageForm = c.getStringOrNull("dosage_form"),
            ethicalGenericClassification = c.getStringOrNull("ethical_generic_classification"),
            prescriptionRequirement = c.getStringOrNull("prescription_requirement"),
            packSize = c.getStringOrNull("pack_size"),
            packUnit = c.getStringOrNull("pack_unit"),
            mrpInr = if (c.isNull(mrpIdx)) null else c.getDouble(mrpIdx),
            manufacturer = c.getStringOrNull("manufacturer"),
            marketingCompany = c.getStringOrNull("marketing_company"),
            therapeuticClass = c.getStringOrNull("therapeutic_class"),
            listingStatus = c.getStringOrNull("listing_status"),
            sourceUrl = c.getStringOrNull("source_url"),
            imageLink = c.getStringOrNull("image_link"),
            isActive = c.getInt(c.getColumnIndexOrThrow("is_active")) == 1,
            isImported = c.getInt(c.getColumnIndexOrThrow("is_imported")) == 1,
            isEdited = c.getInt(c.getColumnIndexOrThrow("is_edited")) == 1,
            isDeleted = c.getInt(c.getColumnIndexOrThrow("is_deleted")) == 1,
            createdAt = c.getStringOrNull("created_at"),
            updatedAt = c.getStringOrNull("updated_at"),
            syncVersion = c.getLong(c.getColumnIndexOrThrow("sync_version")),
        )
    }

    private fun bindNullableString(stmt: android.database.sqlite.SQLiteStatement, idx: Int, value: String?) {
        if (value == null) stmt.bindNull(idx) else stmt.bindString(idx, value)
    }

    private fun Cursor.getStringOrNull(columnName: String): String? {
        val idx = getColumnIndex(columnName)
        if (idx < 0 || isNull(idx)) return null
        return getString(idx)
    }
}
