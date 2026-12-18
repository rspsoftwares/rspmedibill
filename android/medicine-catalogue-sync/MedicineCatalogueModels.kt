package com.rspsoftwares.medibill.catalogue

data class CatalogueMedicineEntity(
    val medicineId: String,
    val brandName: String,
    val companyName: String? = null,
    val types: String? = null,
    val drugComposition: String? = null,
    val strength: String? = null,
    val componentInPack: String? = null,
    val dosageForm: String? = null,
    val ethicalGenericClassification: String? = null,
    val prescriptionRequirement: String? = null,
    val packSize: String? = null,
    val packUnit: String? = null,
    val mrpInr: Double? = null,
    val manufacturer: String? = null,
    val marketingCompany: String? = null,
    val therapeuticClass: String? = null,
    val listingStatus: String? = null,
    val sourceUrl: String? = null,
    val imageLink: String? = null,
    val isActive: Boolean = true,
    val isImported: Boolean = false,
    val isEdited: Boolean = false,
    val isDeleted: Boolean = false,
    val createdAt: String? = null,
    val updatedAt: String? = null,
    val syncVersion: Long = 0L,
)

enum class CatalogueSyncPhase {
    IDLE, CHECKING, DOWNLOADING_FULL, DOWNLOADING_DELTA, PAUSED, OFFLINE, ERROR, UP_TO_DATE
}

data class LocalSyncMeta(
    val schemaVersion: Int = MedicineCatalogueDbHelper.DB_VERSION,
    val isInitialComplete: Boolean = false,
    val cursorMedicineId: String? = null,
    val snapshotMaxVersion: Long = 0L,
    val lastSyncVersion: Long = 0L,
    val lastSyncedAt: String? = null,
    val totalExpected: Long = 0L,
    val downloadedCount: Long = 0L,
    val localRecordCount: Long = 0L,
    val catalogueVersion: String = "v0",
    val lastError: String? = null,
)

data class CatalogueSyncUiState(
    val phase: CatalogueSyncPhase = CatalogueSyncPhase.IDLE,
    val statusLabel: String = "Initializing...",
    val isSyncing: Boolean = false,
    val isInitialComplete: Boolean = false,
    val offlineSearchReady: Boolean = false,
    val downloaded: Long = 0L,
    val total: Long = 0L,
    val remaining: Long = 0L,
    val percent: Double = 0.0,
    val lastSyncedAt: String? = null,
    val catalogueVersion: String = "v0",
    val error: String? = null,
)

data class LocalSearchResult(
    val items: List<CatalogueMedicineEntity>,
    val hasMore: Boolean,
    val elapsedMs: Double,
)
