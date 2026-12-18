package com.rspsoftwares.medibill.catalogue

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

/**
 * SQLite OpenHelper for RSP MediBill Android Local Medicine Catalogue.
 *
 * Mirrors the exact PostgreSQL `public.medicine_catalogue` schema and indexes
 * with lowercase shadow columns (`*_lc`) for fast case-insensitive prefix scans
 * without loading records into JVM memory.
 */
class MedicineCatalogueDbHelper(context: Context) :
    SQLiteOpenHelper(context, DB_NAME, null, DB_VERSION) {

    companion object {
        const val DB_NAME = "rsp_medibill_catalogue.db"
        const val DB_VERSION = 2

        const val TABLE_CATALOGUE = "medicine_catalogue"
        const val TABLE_SYNC_META = "catalogue_sync_meta"
        const val TABLE_SYNC_LOGS = "catalogue_sync_logs"
    }

    override fun onConfigure(db: SQLiteDatabase) {
        super.onConfigure(db)
        db.enableWriteAheadLogging()
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS $TABLE_CATALOGUE (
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
            """.trimIndent()
        )

        db.execSQL("CREATE INDEX IF NOT EXISTS idx_cat_active_brand ON $TABLE_CATALOGUE(is_active, is_deleted, brand_name_lc);")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_cat_active_medid ON $TABLE_CATALOGUE(is_active, is_deleted, medicine_id_lc);")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_cat_active_comp ON $TABLE_CATALOGUE(is_active, is_deleted, drug_composition_lc);")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_cat_active_mfr ON $TABLE_CATALOGUE(is_active, is_deleted, manufacturer_lc);")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_cat_active_mkt ON $TABLE_CATALOGUE(is_active, is_deleted, marketing_company_lc);")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_cat_active_compname ON $TABLE_CATALOGUE(is_active, is_deleted, company_name_lc);")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_cat_active_strength ON $TABLE_CATALOGUE(is_active, is_deleted, strength_lc);")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_cat_active_dosage ON $TABLE_CATALOGUE(is_active, is_deleted, dosage_form_lc);")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_cat_sync_ver ON $TABLE_CATALOGUE(sync_version);")

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS $TABLE_SYNC_META (
                key TEXT PRIMARY KEY,
                schema_version INTEGER NOT NULL DEFAULT 2,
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
            """.trimIndent()
        )

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS $TABLE_SYNC_LOGS (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                at TEXT NOT NULL,
                level TEXT NOT NULL,
                message TEXT NOT NULL
            );
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        if (oldVersion < 2) {
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_cat_active_brand ON $TABLE_CATALOGUE(is_active, is_deleted, brand_name_lc);")
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_cat_active_medid ON $TABLE_CATALOGUE(is_active, is_deleted, medicine_id_lc);")
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_cat_active_comp ON $TABLE_CATALOGUE(is_active, is_deleted, drug_composition_lc);")
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_cat_active_mfr ON $TABLE_CATALOGUE(is_active, is_deleted, manufacturer_lc);")
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_cat_active_mkt ON $TABLE_CATALOGUE(is_active, is_deleted, marketing_company_lc);")
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_cat_active_compname ON $TABLE_CATALOGUE(is_active, is_deleted, company_name_lc);")
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_cat_active_strength ON $TABLE_CATALOGUE(is_active, is_deleted, strength_lc);")
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_cat_active_dosage ON $TABLE_CATALOGUE(is_active, is_deleted, dosage_form_lc);")
            db.execSQL(
                "UPDATE $TABLE_SYNC_META SET schema_version = $newVersion WHERE key = 'catalogue_meta';"
            )
        }
    }
}
