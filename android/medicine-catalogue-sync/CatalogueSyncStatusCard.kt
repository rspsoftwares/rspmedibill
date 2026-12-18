package com.rspsoftwares.medibill.catalogue

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import java.text.NumberFormat
import java.util.Locale

@Composable
fun CatalogueSyncStatusCard(
    state: CatalogueSyncUiState,
    onSyncNow: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val nf = NumberFormat.getNumberInstance(Locale("en", "IN"))

    Card(modifier = modifier.fillMaxWidth()) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            if (!state.isInitialComplete) {
                Text(
                    text = "Initial Catalogue Synchronization",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = if (state.isSyncing) "Downloading medicine catalogue..." else state.statusLabel,
                    style = MaterialTheme.typography.bodySmall
                )
                LinearProgressIndicator(
                    progress = { (state.percent / 100.0).toFloat().coerceIn(0f, 1f) },
                    modifier = Modifier.fillMaxWidth()
                )
                Text(
                    text = "Downloaded: ${nf.format(state.downloaded)} / ${nf.format(state.total)}",
                    style = MaterialTheme.typography.bodySmall
                )
                Text(
                    text = "Progress: ${String.format(Locale.US, "%.2f", state.percent)}%  •  Records remaining: ${nf.format(state.remaining)}",
                    style = MaterialTheme.typography.bodySmall
                )
                Text(
                    text = "Status: ${state.statusLabel}",
                    style = MaterialTheme.typography.bodySmall
                )
            } else {
                Text(
                    text = "Catalogue Ready",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold
                )
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("Total records: ${nf.format(state.downloaded)}", style = MaterialTheme.typography.bodySmall)
                    Text("Version: ${state.catalogueVersion}", style = MaterialTheme.typography.bodySmall)
                }
                Text(
                    text = "Last synchronized: ${state.lastSyncedAt ?: "Just now"}",
                    style = MaterialTheme.typography.bodySmall
                )
                Text(
                    text = "Sync status: ${state.statusLabel}",
                    style = MaterialTheme.typography.bodySmall
                )
            }

            if (state.error != null) {
                Text(
                    text = state.error,
                    color = MaterialTheme.colorScheme.error,
                    style = MaterialTheme.typography.bodySmall
                )
            }

            if (!state.isSyncing) {
                Button(onClick = onSyncNow) {
                    Text(if (state.isInitialComplete) "Sync Now" else "Download / Resume Sync")
                }
            }
        }
    }
}
