import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Database,
  RefreshCw,
  PauseCircle,
  PlayCircle,
  CheckCircle2,
  WifiOff,
  AlertTriangle,
  HardDrive,
  ChevronDown,
  ChevronUp,
  RotateCcw,
} from "lucide-react";
import { useCatalogueSyncStatus } from "@/lib/catalogue-sync-triggers";
import { cn } from "@/lib/utils";

interface CatalogueSyncStatusCardProps {
  compact?: boolean;
  className?: string;
}

export function CatalogueSyncStatusCard({
  compact = false,
  className,
}: CatalogueSyncStatusCardProps) {
  const { status, syncNow, pauseSync, resetLocalCatalogue } = useCatalogueSyncStatus();
  const [showLogs, setShowLogs] = useState(false);

  const formattedLastSync = status.lastSyncedAt
    ? new Date(status.lastSyncedAt).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "Never";

  const hasPartialData = !status.isInitialComplete && status.localRecordCount > 0;
  const isDownloadingInitial =
    !status.isInitialComplete &&
    status.isSyncing &&
    (status.phase === "downloading_full" || status.phase === "checking");

  const statusBadge = (() => {
    if (!status.isOnline) {
      return (
        <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-200 gap-1 text-[11px]">
          <WifiOff className="h-3 w-3" />
          {status.isInitialComplete
            ? "Offline (Local DB Active)"
            : hasPartialData
              ? "Partially Available – Offline"
              : "Offline"}
        </Badge>
      );
    }
    if (status.isSyncing && (status.phase === "downloading_full" || status.phase === "downloading_delta" || status.phase === "checking")) {
      return (
        <Badge className="bg-blue-600 text-white gap-1 text-[11px]">
          <RefreshCw className="h-3 w-3 animate-spin" />
          {status.isInitialComplete
            ? "Syncing"
            : hasPartialData
              ? "Partially Available – Syncing"
              : "Downloading"}
        </Badge>
      );
    }
    if (status.phase === "paused") {
      return (
        <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-200 gap-1 text-[11px]">
          <PauseCircle className="h-3 w-3" />
          {hasPartialData ? "Partially Available – Paused" : "Paused"}
        </Badge>
      );
    }
    if (status.phase === "error") {
      return (
        <Badge variant={hasPartialData ? "outline" : "destructive"} className={hasPartialData ? "bg-amber-50 text-amber-800 border-amber-200 gap-1 text-[11px]" : "gap-1 text-[11px]"}>
          <AlertTriangle className="h-3 w-3" />
          {hasPartialData ? "Partially Available – Paused" : "Interrupted"}
        </Badge>
      );
    }
    if (status.isInitialComplete) {
      return (
        <Badge className="bg-emerald-600 text-white gap-1 text-[11px]">
          <CheckCircle2 className="h-3 w-3" />
          Catalogue Ready – Up to date
        </Badge>
      );
    }
    if (hasPartialData) {
      return (
        <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-200 gap-1 text-[11px]">
          Partially Available – Paused
        </Badge>
      );
    }
    return (
      <Badge variant="outline" className="text-[11px]">
        Not Synced Yet
      </Badge>
    );
  })();

  if (compact) {
    return (
      <div
        className={cn(
          "rounded-xl border bg-white/95 px-3.5 py-2.5 shadow-2xs space-y-2",
          className
        )}
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <Database className="h-4 w-4 text-emerald-600 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 flex items-center gap-2 flex-wrap">
                <span>
                  {status.isInitialComplete
                    ? "Catalogue Ready"
                    : hasPartialData
                      ? status.isSyncing
                        ? "Partially Available – Syncing"
                        : "Partially Available – Paused"
                      : isDownloadingInitial
                        ? "Initial Catalogue Synchronization"
                        : "Local Offline Catalogue"}
                </span>
                {statusBadge}
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                {status.isInitialComplete
                  ? `${status.localRecordCount.toLocaleString("en-IN")} records · ${status.catalogueVersion} · Last sync: ${formattedLastSync}`
                  : status.isSyncing || (status.downloaded > 0 && status.total > 0)
                    ? `Downloaded: ${status.downloaded.toLocaleString("en-IN")} / ${status.total.toLocaleString("en-IN")} (${status.percent.toFixed(2)}%) · Remaining: ${status.remaining.toLocaleString("en-IN")}`
                    : "Download master catalogue once for instant offline local search (online search active meanwhile)."}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {status.isSyncing ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={pauseSync}
                className="h-7 px-2.5 text-[11px] gap-1"
              >
                <PauseCircle className="h-3.5 w-3.5" /> Pause
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant={status.isInitialComplete ? "outline" : "default"}
                onClick={() => syncNow(false)}
                className="h-7 px-2.5 text-[11px] gap-1"
              >
                {status.phase === "paused" || (!status.isInitialComplete && status.downloaded > 0) ? (
                  <>
                    <PlayCircle className="h-3.5 w-3.5" /> Resume
                  </>
                ) : (
                  <>
                    <RefreshCw className="h-3.5 w-3.5" /> {status.isInitialComplete ? "Sync Now" : "Sync Catalogue"}
                  </>
                )}
              </Button>
            )}
          </div>
        </div>

        {(isDownloadingInitial || (!status.isInitialComplete && status.downloaded > 0 && status.total > 0)) && (
          <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
            <div
              className="h-full bg-emerald-600 transition-all duration-300"
              style={{ width: `${Math.max(0, Math.min(100, status.percent))}%` }}
            />
          </div>
        )}
      </div>
    );
  }

  return (
    <Card className={cn("p-4 sm:p-5 space-y-4", className)}>
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="h-9 w-9 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center shrink-0">
            <Database className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-semibold text-foreground">
                {status.isInitialComplete
                  ? "Catalogue Ready"
                  : hasPartialData
                    ? status.isSyncing
                      ? "Partially Available – Syncing"
                      : "Partially Available – Paused"
                    : isDownloadingInitial
                      ? "Initial Catalogue Synchronization"
                      : "Offline Medicine Catalogue Sync"}
              </h2>
              {statusBadge}
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              {status.isInitialComplete
                ? "Master medicine catalogue is stored locally in IndexedDB for instant offline search."
                : status.isSyncing
                  ? "Downloading medicine catalogue..."
                  : "Downloads active medicines once from Supabase in resumable batches, then syncs incremental changes automatically."}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {status.isSyncing ? (
            <Button type="button" variant="outline" size="sm" onClick={pauseSync} className="gap-1.5 h-8 text-xs">
              <PauseCircle className="h-3.5 w-3.5" /> Pause
            </Button>
          ) : (
            <Button type="button" size="sm" onClick={() => syncNow(false)} className="gap-1.5 h-8 text-xs">
              <RefreshCw className="h-3.5 w-3.5" />
              {status.isInitialComplete
                ? "Sync Now"
                : status.downloaded > 0
                  ? "Resume Download"
                  : "Start Full Sync"}
            </Button>
          )}
          {status.isInitialComplete && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={status.isSyncing}
              onClick={() => syncNow(true)}
              className="gap-1.5 h-8 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Re-Sync All
            </Button>
          )}
        </div>
      </div>

      {/* Initial Progress Bar */}
      {(isDownloadingInitial || (!status.isInitialComplete && status.downloaded > 0)) && (
        <div className="rounded-lg border bg-slate-50/80 p-3 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2 font-medium">
            <span>
              {status.isSyncing
                ? "Downloading medicine catalogue..."
                : status.phase === "paused"
                  ? "Synchronization paused (resumable)"
                  : status.phase === "error"
                    ? "Synchronization interrupted (resumable)"
                    : "Pending catalogue synchronization"}
            </span>
            <span className="font-mono font-bold text-emerald-700">{status.percent.toFixed(2)}%</span>
          </div>
          <div className="w-full h-2.5 rounded-full bg-slate-200 overflow-hidden">
            <div
              className="h-full bg-emerald-600 transition-all duration-300"
              style={{ width: `${Math.max(0, Math.min(100, status.percent))}%` }}
            />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1 text-[11px] text-slate-600">
            <div>
              Downloaded:{" "}
              <strong className="text-slate-900">
                {status.downloaded.toLocaleString("en-IN")} / {status.total.toLocaleString("en-IN")}
              </strong>
            </div>
            <div>
              Records remaining:{" "}
              <strong className="text-slate-900">{status.remaining.toLocaleString("en-IN")}</strong>
            </div>
            <div>
              Status: <strong className="text-slate-900">{status.statusLabel}</strong>
            </div>
          </div>
        </div>
      )}

      {/* Ready Summary Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
        <div className="rounded-lg border p-2.5 bg-background">
          <div className="text-[10px] uppercase text-muted-foreground">Total Synchronized</div>
          <div className="font-bold text-sm mt-0.5 tabular-nums">
            {status.localRecordCount.toLocaleString("en-IN")}
          </div>
        </div>
        <div className="rounded-lg border p-2.5 bg-background">
          <div className="text-[10px] uppercase text-muted-foreground">Last Synchronized</div>
          <div className="font-semibold text-xs mt-0.5 truncate">{formattedLastSync}</div>
        </div>
        <div className="rounded-lg border p-2.5 bg-background">
          <div className="text-[10px] uppercase text-muted-foreground">Catalogue Version</div>
          <div className="font-mono font-semibold text-xs mt-0.5">{status.catalogueVersion}</div>
        </div>
        <div className="rounded-lg border p-2.5 bg-background">
          <div className="text-[10px] uppercase text-muted-foreground">Offline Search</div>
          <div className="font-semibold text-xs mt-0.5">
            {status.isInitialComplete ? (
              <span className="text-emerald-700">Ready (Complete Local DB)</span>
            ) : hasPartialData ? (
              <span className="text-amber-700">Partial ({status.localRecordCount.toLocaleString("en-IN")} local)</span>
            ) : (
              <span className="text-amber-700">Pending Initial Sync</span>
            )}
          </div>
        </div>
      </div>

      {status.error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span className="flex-1">{status.error}</span>
        </div>
      )}

      {/* Storage & Sync Logs Footer */}
      <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t text-[11px] text-muted-foreground">
        <div className="flex items-center gap-1.5">
          <HardDrive className="h-3.5 w-3.5" />
          <span>
            Browser IndexedDB
            {status.persistentStorageGranted === true ? " · Persistent Storage Granted" : ""}
            {status.storageUsageBytes !== null && status.storageQuotaBytes !== null
              ? ` · ${(status.storageUsageBytes / (1024 * 1024)).toFixed(1)} MB used`
              : ""}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {status.localRecordCount > 0 && (
            <button
              type="button"
              disabled={status.isSyncing}
              onClick={resetLocalCatalogue}
              className="text-slate-500 hover:text-rose-600 underline cursor-pointer disabled:opacity-50"
            >
              Clear Local Copy
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowLogs((v) => !v)}
            className="inline-flex items-center gap-1 text-primary font-medium cursor-pointer"
          >
            <span>Sync Logs ({status.logs.length})</span>
            {showLogs ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {showLogs && (
        <div className="rounded-lg border bg-slate-950 text-slate-100 p-2.5 max-h-40 overflow-y-auto font-mono text-[11px] space-y-1">
          {status.logs.length === 0 ? (
            <div className="text-slate-400">No sync logs recorded yet.</div>
          ) : (
            status.logs.map((l, idx) => (
              <div key={l.id ?? idx} className="flex gap-2">
                <span className="text-slate-500 shrink-0">
                  {new Date(l.at).toLocaleTimeString("en-IN")}
                </span>
                <span
                  className={cn(
                    l.level === "error"
                      ? "text-rose-400"
                      : l.level === "warn"
                        ? "text-amber-300"
                        : "text-emerald-300"
                  )}
                >
                  [{l.level.toUpperCase()}]
                </span>
                <span className="break-all">{l.message}</span>
              </div>
            ))
          )}
        </div>
      )}
    </Card>
  );
}
