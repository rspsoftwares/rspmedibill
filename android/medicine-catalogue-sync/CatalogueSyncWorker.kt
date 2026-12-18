package com.rspsoftwares.medibill.catalogue

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/**
 * Background WorkManager Worker for Initial Resumable Download & Periodic Delta Sync.
 * Runs off the main UI thread with automatic network constraints and backoff.
 */
class CatalogueSyncWorker(
    appContext: Context,
    params: WorkerParameters,
    private val syncManager: CatalogueSyncManager,
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val state = syncManager.syncCatalogue(forceFull = false)
        return when (state.phase) {
            CatalogueSyncPhase.UP_TO_DATE -> Result.success()
            CatalogueSyncPhase.OFFLINE,
            CatalogueSyncPhase.ERROR -> Result.retry()
            else -> Result.success()
        }
    }

    companion object {
        private const val UNIQUE_IMMEDIATE_WORK = "rsp_catalogue_sync_immediate"
        private const val UNIQUE_PERIODIC_WORK = "rsp_catalogue_sync_periodic"

        fun enqueueImmediate(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            val request = OneTimeWorkRequestBuilder<CatalogueSyncWorker>()
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
                .build()

            WorkManager.getInstance(context).enqueueUniqueWork(
                UNIQUE_IMMEDIATE_WORK,
                ExistingWorkPolicy.KEEP,
                request
            )
        }

        fun schedulePeriodicDeltaSync(context: Context, repeatHours: Long = 6L) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            val request = PeriodicWorkRequestBuilder<CatalogueSyncWorker>(
                repeatHours, TimeUnit.HOURS
            )
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()

            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                UNIQUE_PERIODIC_WORK,
                ExistingPeriodicWorkPolicy.KEEP,
                request
            )
        }
    }
}
