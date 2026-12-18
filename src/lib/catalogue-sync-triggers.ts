/**
 * Automatic & Manual Sync Lifecycle Manager for RSP MediBill Catalogue
 *
 * Responsibilities:
 * - Registers the local IndexedDB search provider with `catalogue-search-engine`
 * - Runs initial resumable sync on first launch (when online)
 * - Runs incremental delta sync on app launch, user login, connectivity restored,
 *   manual trigger, and periodic background intervals
 * - Prevents overlapping jobs and respects offline/network states without
 *   interrupting billing or inventory operations
 */

import { useEffect, useState } from "react";
import {
  registerLocalCatalogueProvider,
  clearCatalogueSearchCache,
} from "@/lib/catalogue-search-engine";
import {
  catalogueSync,
  defaultIndexedDbStore,
  type CatalogueSyncStatus,
} from "@/lib/catalogue-sync-engine";
import { getUser } from "@/lib/auth";

const INCREMENTAL_COOLDOWN_MS = 5 * 60 * 1000; // avoid redundant delta syncs within 5m
const BACKGROUND_RESUME_POLL_MS = 60 * 1000; // automatically resume interrupted partial syncs every 60s
const BACKGROUND_DELTA_POLL_MS = 15 * 60 * 1000; // check incremental deltas every 15m once complete

let providerRegistered = false;
let listenersBound = false;
let periodicTimer: ReturnType<typeof setInterval> | null = null;
let lastDeltaAttemptAt = 0;

export function ensureLocalCatalogueProviderRegistered() {
  if (providerRegistered || typeof window === "undefined") return;
  providerRegistered = true;

  registerLocalCatalogueProvider({
    sourceName: "local_indexeddb",
    isReady: () => catalogueSync.isOfflineSearchReady(),
    isComplete: () => catalogueSync.isCatalogueComplete(),
    search: (query, limit, offset, signal) =>
      catalogueSync.searchLocal(query, limit, offset, signal),
    getVariants: async (brandName, limit = 50) => {
      const clean = brandName?.trim();
      if (!clean) return [];
      const res = await defaultIndexedDbStore.search(clean, limit, 0);
      const lower = clean.toLowerCase();
      return res.items.filter((m) => m.brand_name.toLowerCase() === lower);
    },
  });
}

export async function startOrResumeCatalogueSync(options: {
  reason: "first_launch" | "app_launch" | "login" | "online_restored" | "manual" | "periodic";
  force?: boolean;
  forceFull?: boolean;
}): Promise<CatalogueSyncStatus> {
  if (typeof window === "undefined") {
    return catalogueSync.getStatus();
  }

  ensureLocalCatalogueProviderRegistered();
  const status = await catalogueSync.init();

  // Require an authenticated user session before calling Supabase RPCs
  const user = getUser();
  if (!user && !options.force) {
    return status;
  }

  const now = Date.now();
  const shouldThrottle =
    options.reason !== "manual" &&
    options.reason !== "online_restored" &&
    options.reason !== "first_launch" &&
    !options.force &&
    status.isInitialComplete &&
    now - lastDeltaAttemptAt < INCREMENTAL_COOLDOWN_MS;

  if (shouldThrottle) {
    return status;
  }

  lastDeltaAttemptAt = now;
  const res = await catalogueSync.sync({
    forceFull: options.forceFull,
    reason: options.reason,
  });

  if (res.isInitialComplete) {
    clearCatalogueSearchCache();
  }
  return res;
}

export function bindAutomaticCatalogueSyncListeners(): () => void {
  if (typeof window === "undefined") return () => {};
  ensureLocalCatalogueProviderRegistered();

  if (!listenersBound) {
    listenersBound = true;

    window.addEventListener("online", () => {
      catalogueSync.setOnlineStatus(true);
      startOrResumeCatalogueSync({ reason: "online_restored", force: true }).catch(() => {});
    });

    window.addEventListener("offline", () => {
      catalogueSync.setOnlineStatus(false);
    });

    periodicTimer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      const st = catalogueSync.getStatus();
      if (st.isSyncing || st.phase === "paused") return;
      if (!st.isInitialComplete) {
        // Auto-resume incomplete or interrupted progressive syncs seamlessly
        startOrResumeCatalogueSync({ reason: "periodic", force: true }).catch(() => {});
        return;
      }
      if (Date.now() - lastDeltaAttemptAt >= BACKGROUND_DELTA_POLL_MS) {
        startOrResumeCatalogueSync({ reason: "periodic" }).catch(() => {});
      }
    }, BACKGROUND_RESUME_POLL_MS);
  }

  return () => {
    if (periodicTimer) {
      clearInterval(periodicTimer);
      periodicTimer = null;
    }
    listenersBound = false;
  };
}

export function useCatalogueSyncStatus() {
  const [status, setStatus] = useState<CatalogueSyncStatus>(() => catalogueSync.getStatus());

  useEffect(() => {
    ensureLocalCatalogueProviderRegistered();
    const unsub = catalogueSync.subscribe(setStatus);
    catalogueSync.init().catch(() => {});
    return unsub;
  }, []);

  return {
    status,
    syncNow: (forceFull = false) =>
      startOrResumeCatalogueSync({ reason: "manual", force: true, forceFull }),
    pauseSync: () => catalogueSync.pauseSync(),
    resetLocalCatalogue: async () => {
      await defaultIndexedDbStore.clearAll();
      clearCatalogueSearchCache();
      return catalogueSync.init(true);
    },
  };
}
