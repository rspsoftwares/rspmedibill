/**
 * Scalable Global Medicine Search Engine Client (1M–5M+ Catalogue Ready)
 *
 * Features:
 * - Server-side execution in PostgreSQL (`fn_search_medicine_catalogue_paginated`)
 * - Capped initial suggestions (max 20) + server-side keyset/offset pagination
 * - 250-entry true LRU + 5-minute TTL memory cache for frequent searches
 * - Native AbortSignal cancellation + stale-request protection
 * - Slim column projection (never SELECT *, omits heavy/unused fields)
 * - Strict 7-tier priority ranking matching SQL specification:
 *     1. Exact brand name
 *     2. Brand name prefix
 *     3. Exact medicine ID (and prefix secondary)
 *     4. Partial brand name
 *     5. Composition
 *     6. Manufacturer / marketing company
 *     7. Strength & dosage form
 * - Zero startup downloads or eager localStorage hydration
 */

import { supabase } from "@/lib/supabase";
import type { CatalogueMedicine } from "@/lib/catalogue-supabase";

export const CATALOGUE_SEARCH_SELECT = [
  "medicine_id",
  "brand_name",
  "types",
  "drug_composition",
  "strength",
  "component_in_pack",
  "dosage_form",
  "ethical_generic_classification",
  "prescription_requirement",
  "pack_size",
  "pack_unit",
  "mrp_inr",
  "manufacturer",
  "marketing_company",
  "therapeutic_class",
  "listing_status",
  "image_link",
].join(",");

export const DEFAULT_SEARCH_LIMIT = 20;
export const MAX_SEARCH_LIMIT = 50;
export const SEARCH_DEBOUNCE_MS = 300; // Within 250–350ms target window

export type PaginatedCatalogueSearchResult = {
  items: CatalogueMedicine[];
  hasMore: boolean;
  limit: number;
  offset: number;
  fromCache: boolean;
  elapsedMs: number;
  source:
    | "local_indexeddb"
    | "local_sqlite"
    | "rpc_paginated"
    | "rpc_legacy"
    | "postgrest_slim"
    | "offline_fallback";
};

export interface LocalCatalogueSearchProvider {
  sourceName: "local_indexeddb" | "local_sqlite";
  isReady: () => boolean;
  isComplete?: () => boolean;
  search: (
    query: string,
    limit: number,
    offset: number,
    signal?: AbortSignal
  ) => Promise<{ items: CatalogueMedicine[]; hasMore: boolean; elapsedMs: number }>;
  getVariants?: (brandName: string, limit?: number) => Promise<CatalogueMedicine[]>;
}

let registeredLocalProvider: LocalCatalogueSearchProvider | null = null;
const cacheClearListeners = new Set<() => void>();

export function registerLocalCatalogueProvider(provider: LocalCatalogueSearchProvider | null): void {
  registeredLocalProvider = provider;
  clearCatalogueSearchCache();
}

export function getLocalCatalogueProvider(): LocalCatalogueSearchProvider | null {
  return registeredLocalProvider;
}

export function onCatalogueSearchCacheClear(listener: () => void): () => void {
  cacheClearListeners.add(listener);
  return () => cacheClearListeners.delete(listener);
}

// ─── True LRU + TTL Cache ─────────────────────────────────────────────────────

const SEARCH_CACHE_MAX_ENTRIES = 250;
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;

type CacheEntry = {
  value: PaginatedCatalogueSearchResult;
  expiresAt: number;
};

const searchCache = new Map<string, CacheEntry>();

function getFromCache(key: string): PaginatedCatalogueSearchResult | null {
  const entry = searchCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    searchCache.delete(key);
    return null;
  }
  // Refresh LRU recency
  searchCache.delete(key);
  searchCache.set(key, entry);
  return { ...entry.value, fromCache: true };
}

function setInCache(key: string, value: PaginatedCatalogueSearchResult) {
  if (searchCache.has(key)) searchCache.delete(key);
  while (searchCache.size >= SEARCH_CACHE_MAX_ENTRIES) {
    const oldest = searchCache.keys().next().value;
    if (!oldest) break;
    searchCache.delete(oldest);
  }
  searchCache.set(key, {
    value: { ...value, fromCache: false },
    expiresAt: Date.now() + SEARCH_CACHE_TTL_MS,
  });
}

export function clearCatalogueSearchCache(): void {
  searchCache.clear();
  for (const listener of cacheClearListeners) {
    try {
      listener();
    } catch {}
  }
}

export function getCatalogueSearchCacheStats(): { size: number; maxEntries: number } {
  return { size: searchCache.size, maxEntries: SEARCH_CACHE_MAX_ENTRIES };
}

// ─── 7-Tier Priority Ranking ──────────────────────────────────────────────────

export function scoreCatalogueMatch7Tier(
  item: Pick<
    CatalogueMedicine,
    "medicine_id" | "brand_name" | "drug_composition" | "manufacturer" | "marketing_company" | "strength" | "dosage_form"
  >,
  rawQuery: string
): { tier: number; subScore: number } {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return { tier: 99, subScore: 0 };

  const brand = (item.brand_name || "").trim().toLowerCase();
  const medId = (item.medicine_id || "").trim().toLowerCase();
  const comp = (item.drug_composition || "").trim().toLowerCase();
  const mfr = (item.manufacturer || "").trim().toLowerCase();
  const mkt = (item.marketing_company || "").trim().toLowerCase();
  const strength = (item.strength || "").trim().toLowerCase();
  const dosage = (item.dosage_form || "").trim().toLowerCase();

  // 1. Exact brand name
  if (brand === q) return { tier: 1, subScore: 100 };

  // 2. Brand name prefix
  if (brand.startsWith(q)) return { tier: 2, subScore: 90 - Math.min(20, brand.length - q.length) };

  // 3. Exact medicine ID (& prefix secondary within tier 3)
  if (medId === q) return { tier: 3, subScore: 100 };
  if (medId.startsWith(q)) return { tier: 3, subScore: 80 };

  // 4. Partial brand name (word-boundary preferred)
  if (brand.includes(q)) {
    const wordBoundary = brand.includes(` ${q}`) || brand.includes(`-${q}`);
    return { tier: 4, subScore: wordBoundary ? 90 : 70 };
  }

  // 5. Composition
  if (comp.includes(q)) {
    return { tier: 5, subScore: comp.startsWith(q) ? 90 : 70 };
  }

  // 6. Manufacturer / marketing company
  if (mfr.includes(q) || mkt.includes(q)) {
    return { tier: 6, subScore: mfr.startsWith(q) || mkt.startsWith(q) ? 90 : 70 };
  }

  // 7. Strength and dosage form
  if (strength.includes(q) || dosage.includes(q)) {
    return { tier: 7, subScore: strength.startsWith(q) || dosage.startsWith(q) ? 90 : 70 };
  }

  // Fuzzy fallback / non-direct match
  return { tier: 8, subScore: 10 };
}

export function rankCataloguePriority7<T extends CatalogueMedicine>(
  rows: T[],
  rawQuery: string,
  limit = DEFAULT_SEARCH_LIMIT
): T[] {
  const clean = rawQuery.trim();
  if (!clean) return [];

  const decorated: Array<{ row: T; tier: number; subScore: number }> = [];
  for (const row of rows) {
    const serverRank = (row as CatalogueMedicine & { search_rank?: number }).search_rank;
    const computed = scoreCatalogueMatch7Tier(row, clean);
    if (computed.tier > 7 && (!serverRank || serverRank > 8)) continue;
    const tier = Math.min(serverRank && serverRank >= 1 ? serverRank : 99, computed.tier);
    decorated.push({ row, tier, subScore: computed.subScore });
  }

  decorated.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (b.subScore !== a.subScore) return b.subScore - a.subScore;
    return (a.row.brand_name || "").localeCompare(b.row.brand_name || "");
  });

  return decorated.slice(0, limit).map((d) => d.row);
}

// ─── Paginated Server-Side Search Execution ───────────────────────────────────

let paginatedRpcUnavailable = false;

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    const err = new Error("Aborted");
    err.name = "AbortError";
    throw err;
  }
}

export async function searchCataloguePaginated(params: {
  query: string;
  limit?: number;
  offset?: number;
  signal?: AbortSignal;
  offlineFallbackPool?: CatalogueMedicine[];
}): Promise<PaginatedCatalogueSearchResult> {
  const clean = (params.query || "").trim().slice(0, 100);
  const limit = Math.min(MAX_SEARCH_LIMIT, Math.max(1, Number(params.limit) || DEFAULT_SEARCH_LIMIT));
  const offset = Math.max(0, Math.min(2000, Number(params.offset) || 0));

  if (!clean) {
    return {
      items: [],
      hasMore: false,
      limit,
      offset,
      fromCache: false,
      elapsedMs: 0,
      source: "rpc_paginated",
    };
  }

  throwIfAborted(params.signal);
  const start = typeof performance !== "undefined" ? performance.now() : Date.now();
  const localProvider = registeredLocalProvider;
  const localReady = Boolean(localProvider?.isReady());
  const localComplete = localReady && (localProvider?.isComplete ? localProvider.isComplete() : true);
  const modeKey = localComplete ? "local" : localReady ? "partial" : "remote";
  const cacheKey = `${modeKey}|${clean.toLowerCase()}|${limit}|${offset}`;
  if (localComplete || !localReady) {
    const cached = getFromCache(cacheKey);
    if (cached) {
      return cached;
    }
  }

  let partialLocalResult: PaginatedCatalogueSearchResult | null = null;

  // 0. Local Database First Path
  // - Serve strictly locally when complete, offline, or when partial cache already fills `limit`.
  // - When partial sync is still in progress and online with < limit local hits, merge with remote RPC so un-downloaded rows remain reachable.
  if (localProvider && localReady) {
    try {
      const localRes = await localProvider.search(clean, limit, offset, params.signal);
      throwIfAborted(params.signal);
      const localWrapped: PaginatedCatalogueSearchResult = {
        items: localRes.items,
        hasMore: localRes.hasMore,
        limit,
        offset,
        fromCache: false,
        elapsedMs: localRes.elapsedMs,
        source: localProvider.sourceName,
      };
      const isDeviceOffline = typeof navigator !== "undefined" && navigator.onLine === false;
      if (localComplete || isDeviceOffline || localRes.items.length >= limit) {
        if (localComplete) {
          setInCache(cacheKey, localWrapped);
        }
        return localWrapped;
      }
      partialLocalResult = localWrapped;
    } catch (err: any) {
      if (err?.name === "AbortError") throw err;
    }
  }

  const mergeWithPartialLocal = (remoteRes: PaginatedCatalogueSearchResult): PaginatedCatalogueSearchResult => {
    if (!partialLocalResult || partialLocalResult.items.length === 0) {
      return remoteRes;
    }
    const mergedMap = new Map<string, CatalogueMedicine>();
    for (const item of partialLocalResult.items) mergedMap.set(item.medicine_id, item);
    for (const item of remoteRes.items) {
      if (!mergedMap.has(item.medicine_id)) mergedMap.set(item.medicine_id, item);
    }
    const ranked = rankCataloguePriority7(Array.from(mergedMap.values()), clean, limit);
    return {
      ...remoteRes,
      items: ranked,
      hasMore: remoteRes.hasMore || partialLocalResult.hasMore,
    };
  };

  // 1. Primary scalable path: zero-temp-table staged paginated Postgres RPC (Migration 037)
  if (!paginatedRpcUnavailable) {
    try {
      const rpcBuilder = supabase.rpc("fn_search_medicine_catalogue_paginated", {
        p_query: clean,
        p_limit: limit,
        p_offset: offset,
      });
      if (params.signal && typeof (rpcBuilder as any).abortSignal === "function") {
        (rpcBuilder as any).abortSignal(params.signal);
      }
      const { data, error } = await rpcBuilder;
      throwIfAborted(params.signal);

      if (!error && data && typeof data === "object" && Array.isArray((data as any).items)) {
        const items = rankCataloguePriority7((data as any).items as CatalogueMedicine[], clean, limit);
        const result = mergeWithPartialLocal({
          items,
          hasMore: Boolean((data as any).has_more),
          limit,
          offset,
          fromCache: false,
          elapsedMs: Math.round(((typeof performance !== "undefined" ? performance.now() : Date.now()) - start) * 100) / 100,
          source: "rpc_paginated",
        });
        if (!partialLocalResult) setInCache(cacheKey, result);
        return result;
      }

      if (
        error &&
        (error.code === "PGRST202" ||
          /could not find the function|does not exist|schema cache/i.test(error.message || ""))
      ) {
        paginatedRpcUnavailable = true;
      }
    } catch (err: any) {
      if (err?.name === "AbortError") throw err;
    }
  }

  // 2. Backwards-compatible RPC path (Migration 030): only for environments before 037 is applied
  if (offset === 0) {
    try {
      const legacyBuilder = supabase.rpc("fn_search_medicine_catalogue", {
        p_query: clean,
        p_limit: limit,
      });
      if (params.signal && typeof (legacyBuilder as any).abortSignal === "function") {
        (legacyBuilder as any).abortSignal(params.signal);
      }
      const { data: rpcData, error: rpcErr } = await legacyBuilder;
      throwIfAborted(params.signal);

      if (!rpcErr && Array.isArray(rpcData)) {
        const items = rankCataloguePriority7(rpcData as CatalogueMedicine[], clean, limit);
        const result = mergeWithPartialLocal({
          items,
          hasMore: rpcData.length >= limit,
          limit,
          offset: 0,
          fromCache: false,
          elapsedMs: Math.round(((typeof performance !== "undefined" ? performance.now() : Date.now()) - start) * 100) / 100,
          source: "rpc_legacy",
        });
        if (!partialLocalResult) setInCache(cacheKey, result);
        return result;
      }
    } catch (err: any) {
      if (err?.name === "AbortError") throw err;
    }
  }

  if (partialLocalResult && partialLocalResult.items.length > 0) {
    return partialLocalResult;
  }

  // 3. Slim indexed PostgREST path (prefix -> partial, bounded strictly by limit+1, zero SELECT *)
  try {
    const escaped = clean.replace(/[\\%_]/g, "\\$&");
    let queryBuilder = supabase
      .from("medicine_catalogue")
      .select(CATALOGUE_SEARCH_SELECT)
      .eq("is_deleted", false)
      .eq("is_active", true)
      .or(
        `brand_name.ilike.${escaped}%,medicine_id.ilike.${escaped}%,brand_name.ilike.%${escaped}%,drug_composition.ilike.%${escaped}%,manufacturer.ilike.%${escaped}%,strength.ilike.%${escaped}%,dosage_form.ilike.%${escaped}%`
      )
      .range(offset, offset + limit); // fetch limit + 1 to detect hasMore

    if (params.signal && typeof (queryBuilder as any).abortSignal === "function") {
      queryBuilder = (queryBuilder as any).abortSignal(params.signal);
    }

    const { data, error } = await queryBuilder;
    throwIfAborted(params.signal);

    if (!error && Array.isArray(data)) {
      const hasMore = data.length > limit;
      const items = rankCataloguePriority7((data as unknown as CatalogueMedicine[]).slice(0, limit), clean, limit);
      const result: PaginatedCatalogueSearchResult = {
        items,
        hasMore,
        limit,
        offset,
        fromCache: false,
        elapsedMs: Math.round(((typeof performance !== "undefined" ? performance.now() : Date.now()) - start) * 100) / 100,
        source: "postgrest_slim",
      };
      setInCache(cacheKey, result);
      return result;
    }
  } catch (err: any) {
    if (err?.name === "AbortError") throw err;
  }

  // 4. Offline / explicit fallback pool ONLY when remote DB could not answer
  const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (isOffline && localProvider) {
    try {
      const partialLocal = await localProvider.search(clean, limit, offset, params.signal);
      if (partialLocal.items.length > 0) {
        return {
          items: partialLocal.items,
          hasMore: partialLocal.hasMore,
          limit,
          offset,
          fromCache: false,
          elapsedMs: partialLocal.elapsedMs,
          source: "offline_fallback",
        };
      }
    } catch (err: any) {
      if (err?.name === "AbortError") throw err;
    }
  }

  const pool = params.offlineFallbackPool || [];
  if (pool.length > 0) {
    const matched = pool.filter((m) => {
      if (m.is_deleted || m.is_active === false) return false;
      const score = scoreCatalogueMatch7Tier(m, clean);
      return score.tier <= 7;
    });
    const sorted = rankCataloguePriority7(matched, clean, offset + limit + 1);
    const slice = sorted.slice(offset, offset + limit);
    return {
      items: slice,
      hasMore: sorted.length > offset + limit,
      limit,
      offset,
      fromCache: false,
      elapsedMs: Math.round(((typeof performance !== "undefined" ? performance.now() : Date.now()) - start) * 100) / 100,
      source: "offline_fallback",
    };
  }

  return {
    items: [],
    hasMore: false,
    limit,
    offset,
    fromCache: false,
    elapsedMs: Math.round(((typeof performance !== "undefined" ? performance.now() : Date.now()) - start) * 100) / 100,
    source: "rpc_paginated",
  };
}
