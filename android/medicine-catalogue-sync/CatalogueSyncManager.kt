package com.rspsoftwares.medibill.catalogue

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import java.time.Instant
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

data class RemoteManifest(
    val activeCount: Long,
    val totalCount: Long,
    val maxSyncVersion: Long,
    val latestUpdatedAt: String?,
)

data class RemoteFullBatch(
    val items: List<CatalogueMedicineEntity>,
    val count: Long,
    val hasMore: Boolean,
    val lastMedicineId: String?,
    val batchMaxSyncVersion: Long,
)

data class RemoteRemoval(
    val medicineId: String,
    val reason: String,
    val syncVersion: Long,
)

data class RemoteDeltaBatch(
    val upserts: List<CatalogueMedicineEntity>,
    val removals: List<RemoteRemoval>,
    val nextSyncVersion: Long,
    val latestUpdatedAt: String?,
    val hasMore: Boolean,
)

interface CatalogueSupabaseRemoteDataSource {
    suspend fun fetchManifest(): RemoteManifest
    suspend fun fetchFullBatch(afterMedicineId: String?, limit: Int, maxSyncVersion: Long?): RemoteFullBatch
    suspend fun fetchDeltaBatch(sinceSyncVersion: Long, sinceUpdatedAt: String?, limit: Int): RemoteDeltaBatch
}

/**
 * Coordinates resumable initial catalogue synchronization and incremental delta updates
 * using authenticated Supabase RPC endpoints (`fn_get_catalogue_sync_manifest`,
 * `fn_sync_catalogue_full_batch`, `fn_sync_catalogue_delta`). Never exposes service_role keys.
 */
class CatalogueSyncManager(
    private val context: Context,
    private val repository: MedicineCatalogueRepository,
    private val remote: CatalogueSupabaseRemoteDataSource,
    private val batchSize: Int = 1500,
) {
    private val syncMutex = Mutex()
    private val _uiState = MutableStateFlow(CatalogueSyncUiState())
    val uiState: StateFlow<CatalogueSyncUiState> = _uiState.asStateFlow()

    fun isNetworkConnected(): Boolean {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            ?: return false
        val network = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    }

    fun registerConnectivityResumeCallback(onConnected: () -> Unit): ConnectivityManager.NetworkCallback? {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            ?: return null
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                onConnected()
            }
        }
        cm.registerDefaultNetworkCallback(callback)
        return callback
    }

    data class ProgressMetrics(
        val downloaded: Long,
        val total: Long,
        val remaining: Long,
        val percent: Double,
    )

    private fun calculateProgress(
        downloaded: Long,
        total: Long,
        isCommittedComplete: Boolean,
    ): ProgressMetrics {
        val safeTotal = max(0L, total)
        val safeDownloaded = if (safeTotal > 0L) min(max(0L, downloaded), safeTotal) else 0L
        val remaining = max(0L, safeTotal - safeDownloaded)
        if (safeTotal == 0L) {
            return ProgressMetrics(0L, 0L, 0L, if (isCommittedComplete) 100.0 else 0.0)
        }
        val rounded = ((safeDownloaded.toDouble() / safeTotal.toDouble()) * 10000.0).roundToLong() / 100.0
        val allDownloaded = safeDownloaded >= safeTotal && remaining == 0L
        val percent = if (isCommittedComplete && allDownloaded) 100.0 else min(99.99, rounded)
        return ProgressMetrics(safeDownloaded, safeTotal, remaining, percent)
    }

    suspend fun loadInitialState(): CatalogueSyncUiState = withContext(Dispatchers.IO) {
        val meta = repository.getMeta()
        val count = repository.countActive()
        val complete = meta.isInitialComplete && (count > 0L || meta.totalExpected == 0L)
        val total = if (complete) count else max(meta.totalExpected, count)
        val downloaded = if (complete) count else meta.downloadedCount
        val progress = calculateProgress(downloaded, total, complete)
        val state = CatalogueSyncUiState(
            phase = when {
                complete -> CatalogueSyncPhase.UP_TO_DATE
                meta.lastError != null -> CatalogueSyncPhase.ERROR
                meta.cursorMedicineId != null -> CatalogueSyncPhase.PAUSED
                else -> CatalogueSyncPhase.IDLE
            },
            statusLabel = when {
                complete -> "Completed / Up to date"
                meta.lastError != null -> "Interrupted — Resumable"
                meta.cursorMedicineId != null -> "Paused — Resumable"
                else -> "Pending Initial Sync"
            },
            isSyncing = false,
            isInitialComplete = complete,
            offlineSearchReady = complete && count > 0L,
            downloaded = progress.downloaded,
            total = progress.total,
            remaining = progress.remaining,
            percent = progress.percent,
            lastSyncedAt = meta.lastSyncedAt,
            catalogueVersion = meta.catalogueVersion,
            error = meta.lastError,
        )
        _uiState.value = state
        state
    }

    suspend fun syncCatalogue(forceFull: Boolean = false): CatalogueSyncUiState = withContext(Dispatchers.IO) {
        if (!syncMutex.tryLock()) {
            return@withContext _uiState.value
        }

        try {
            if (!isNetworkConnected()) {
                val cur = loadInitialState()
                val offlineState = cur.copy(
                    phase = CatalogueSyncPhase.OFFLINE,
                    statusLabel = if (cur.isInitialComplete) "Offline (Local SQLite Active)" else "Offline",
                    isSyncing = false,
                )
                _uiState.value = offlineState
                repository.appendLog("WARN", "Sync skipped: network unavailable", Instant.now().toString())
                return@withContext offlineState
            }

            _uiState.value = _uiState.value.copy(
                phase = CatalogueSyncPhase.CHECKING,
                statusLabel = "Checking catalogue manifest...",
                isSyncing = true,
                error = null,
            )

            var meta = repository.getMeta()
            val manifest = withRetry { remote.fetchManifest() }
            val activeCount = repository.countActive()
            val needsFull = forceFull || !meta.isInitialComplete || (manifest.activeCount > 0L && activeCount == 0L)

            if (needsFull) {
                var cursorId = if (forceFull) null else meta.cursorMedicineId
                var downloaded = if (forceFull) 0L else meta.downloadedCount
                var snapshotMax = if (meta.snapshotMaxVersion > 0L && cursorId != null) {
                    meta.snapshotMaxVersion
                } else {
                    manifest.maxSyncVersion
                }
                val initialTotal = max(manifest.activeCount, downloaded)

                meta = meta.copy(
                    totalExpected = initialTotal,
                    downloadedCount = downloaded,
                    snapshotMaxVersion = snapshotMax,
                    cursorMedicineId = cursorId,
                    lastError = null,
                )
                repository.saveMeta(meta)

                val startProgress = calculateProgress(downloaded, initialTotal, isCommittedComplete = false)
                _uiState.value = _uiState.value.copy(
                    phase = CatalogueSyncPhase.DOWNLOADING_FULL,
                    statusLabel = "Downloading medicine catalogue...",
                    isSyncing = true,
                    downloaded = startProgress.downloaded,
                    total = startProgress.total,
                    remaining = startProgress.remaining,
                    percent = startProgress.percent,
                )

                var hasMore = manifest.activeCount > 0L
                while (hasMore) {
                    val batch = withRetry {
                        remote.fetchFullBatch(
                            afterMedicineId = cursorId,
                            limit = batchSize,
                            maxSyncVersion = if (snapshotMax > 0L) snapshotMax else null
                        )
                    }
                    if (batch.items.isNotEmpty()) {
                        repository.upsertBatch(batch.items)
                    }
                    val committedCount = if (batch.items.isNotEmpty()) batch.items.size.toLong() else batch.count
                    val prevCursor = cursorId
                    downloaded += committedCount
                    cursorId = batch.lastMedicineId
                    hasMore = batch.hasMore && cursorId != null && cursorId != prevCursor && committedCount > 0L
                    if (batch.batchMaxSyncVersion > snapshotMax) {
                        snapshotMax = batch.batchMaxSyncVersion
                    }

                    val totalSoFar = max(manifest.activeCount, downloaded)
                    // Persist cursor ONLY after SQLite transaction commits
                    meta = meta.copy(
                        cursorMedicineId = cursorId,
                        downloadedCount = downloaded,
                        snapshotMaxVersion = snapshotMax,
                        totalExpected = totalSoFar,
                    )
                    repository.saveMeta(meta)

                    val stepProgress = calculateProgress(downloaded, totalSoFar, isCommittedComplete = false)
                    _uiState.value = _uiState.value.copy(
                        phase = CatalogueSyncPhase.DOWNLOADING_FULL,
                        statusLabel = if (hasMore) "Downloading medicine catalogue..." else "Verifying committed records...",
                        isSyncing = true,
                        downloaded = stepProgress.downloaded,
                        total = stepProgress.total,
                        remaining = stepProgress.remaining,
                        percent = stepProgress.percent,
                    )
                }

                var verifiedExpected = max(manifest.activeCount, downloaded)
                if (downloaded < manifest.activeCount) {
                    val liveManifest = withRetry { remote.fetchManifest() }
                    verifiedExpected = max(0L, liveManifest.activeCount)
                }
                if (verifiedExpected > 0L && downloaded < verifiedExpected) {
                    repository.saveMeta(meta.copy(totalExpected = verifiedExpected, downloadedCount = downloaded, cursorMedicineId = cursorId))
                    throw IllegalStateException("Incomplete catalogue sync: downloaded $downloaded of $verifiedExpected records.")
                }

                val finalCount = repository.countActive()
                val versionNum = max(snapshotMax, manifest.maxSyncVersion)
                val nowIso = Instant.now().toString()
                meta = meta.copy(
                    isInitialComplete = true,
                    cursorMedicineId = null,
                    lastSyncVersion = versionNum,
                    lastSyncedAt = nowIso,
                    totalExpected = finalCount,
                    downloadedCount = finalCount,
                    localRecordCount = finalCount,
                    catalogueVersion = "v$versionNum",
                    lastError = null,
                )
                repository.saveMeta(meta)
                repository.appendLog("INFO", "Full sync complete ($finalCount records, v$versionNum)", nowIso)
            }

            // Incremental catch-up
            runIncrementalDelta(meta)
            val ready = loadInitialState().copy(
                phase = CatalogueSyncPhase.UP_TO_DATE,
                statusLabel = "Completed / Up to date",
                isSyncing = false,
            )
            _uiState.value = ready
            ready
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val meta = repository.getMeta().copy(lastError = e.message)
            repository.saveMeta(meta)
            repository.appendLog("ERROR", "Sync interrupted: ${e.message}", Instant.now().toString())
            val errProgress = calculateProgress(meta.downloadedCount, meta.totalExpected, meta.isInitialComplete)
            val errState = _uiState.value.copy(
                phase = CatalogueSyncPhase.ERROR,
                statusLabel = "Interrupted — Resumable",
                isSyncing = false,
                downloaded = errProgress.downloaded,
                total = errProgress.total,
                remaining = errProgress.remaining,
                percent = errProgress.percent,
                error = e.message,
            )
            _uiState.value = errState
            errState
        } finally {
            syncMutex.unlock()
        }
    }

    private suspend fun runIncrementalDelta(initialMeta: LocalSyncMeta) {
        var sinceVer = initialMeta.lastSyncVersion
        var sinceAt = initialMeta.lastSyncedAt
        var hasMore = true
        var meta = initialMeta

        _uiState.value = _uiState.value.copy(
            phase = CatalogueSyncPhase.DOWNLOADING_DELTA,
            statusLabel = "Syncing incremental updates...",
        )

        while (hasMore) {
            val delta = withRetry {
                remote.fetchDeltaBatch(sinceVer, sinceAt, batchSize)
            }
            val latestById = LinkedHashMap<String, Pair<Long, CatalogueMedicineEntity?>>()
            for (u in delta.upserts) {
                val prev = latestById[u.medicineId]
                if (prev == null || u.syncVersion >= prev.first) {
                    latestById[u.medicineId] = Pair(u.syncVersion, u)
                }
            }
            for (r in delta.removals) {
                val prev = latestById[r.medicineId]
                if (prev == null || r.syncVersion >= prev.first) {
                    latestById[r.medicineId] = Pair(r.syncVersion, null)
                }
            }

            val toUpsert = ArrayList<CatalogueMedicineEntity>()
            val toDelete = ArrayList<String>()
            for ((id, entry) in latestById) {
                if (entry.second != null) toUpsert.add(entry.second!!)
                else toDelete.add(id)
            }

            if (toUpsert.isNotEmpty()) repository.upsertBatch(toUpsert)
            if (toDelete.isNotEmpty()) repository.deleteBatch(toDelete)

            sinceVer = max(sinceVer, delta.nextSyncVersion)
            sinceAt = delta.latestUpdatedAt ?: sinceAt
            hasMore = delta.hasMore && (delta.upserts.isNotEmpty() || delta.removals.isNotEmpty())

            val count = repository.countActive()
            meta = meta.copy(
                lastSyncVersion = sinceVer,
                lastSyncedAt = Instant.now().toString(),
                localRecordCount = count,
                totalExpected = count,
                downloadedCount = count,
                catalogueVersion = "v$sinceVer",
            )
            repository.saveMeta(meta)
        }
    }

    private suspend fun <T> withRetry(maxRetries: Int = 3, block: suspend () -> T): T {
        var lastError: Throwable? = null
        for (attempt in 0..maxRetries) {
            try {
                return block()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                lastError = e
                if (attempt >= maxRetries) break
                delay(600L * (1L shl attempt))
            }
        }
        throw (lastError ?: IllegalStateException("Sync failed"))
    }
}
