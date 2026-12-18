// ── Intelligent Medicine Data Entry & Opening Stock Service ─────────────────
//
// Tenant-isolated services for:
//   1. Intelligent search with typo tolerance, partial, and middle-character matching
//   2. Shop Data Entry Settings (field visibility, editability, requirement)
//   3. Opening Stock medicine submission into shop inventory (public.medicines)
//   4. Missing medicine requests workflow (public.medicine_catalogue_requests)
//   5. Super Admin approval & rejection RPC integrations
//   6. Opening Stock Excel export (exact 14-column specification)
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from "@/lib/supabase";
import { ensureShopSupabaseSession } from "@/lib/shop-auth-supabase";
import { type CatalogueMedicine, getLocalCatalogueCache } from "@/lib/catalogue-supabase";
import {
  CATALOGUE_SEARCH_SELECT,
  clearCatalogueSearchCache,
  onCatalogueSearchCacheClear,
  searchCataloguePaginated,
} from "@/lib/catalogue-search-engine";
import { actions, useStore, type AuditEntry } from "@/lib/store";
import { findMatchingMedicine, resolveExistingMedicineStorageLocation } from "@/lib/medicines-supabase";
import { parsePackInfo, parseNumericPack, calculateStock } from "@/lib/medicine-units";
import type { Medicine } from "@/data/medicines";
import * as XLSX from "xlsx";

// ── 1. Settings Types & Defaults ─────────────────────────────────────────────

export interface ShopDataEntrySettings {
  show_code: boolean;
  show_name: boolean;
  edit_name: boolean;
  require_name: boolean;
  show_manufacturer: boolean;
  edit_manufacturer: boolean;
  require_manufacturer: boolean;
  show_composition: boolean;
  edit_composition: boolean;
  require_composition: boolean;
  show_type: boolean;
  edit_type: boolean;
  require_type: boolean;
  show_dosage_form: boolean;
  edit_dosage_form: boolean;
  require_dosage_form: boolean;
  show_category: boolean;
  edit_category: boolean;
  show_hsn: boolean;
  edit_hsn: boolean;
  require_hsn: boolean;
  show_gst: boolean;
  edit_gst: boolean;
  require_gst: boolean;
  show_supplier: boolean;
  edit_supplier: boolean;
  require_supplier: boolean;
  show_invoice_no: boolean;
  edit_invoice_no: boolean;
  require_invoice_no: boolean;
  show_batch: boolean;
  edit_batch: boolean;
  require_batch: boolean;
  show_expiry: boolean;
  edit_expiry: boolean;
  require_expiry: boolean;
  show_pack: boolean;
  edit_pack: boolean;
  require_pack: boolean;
  show_pack_unit: boolean;
  edit_pack_unit: boolean;
  require_pack_unit: boolean;
  show_cost: boolean;
  edit_cost: boolean;
  require_cost: boolean;
  show_mrp: boolean;
  edit_mrp: boolean;
  require_mrp: boolean;
  show_quantity: boolean;
  edit_quantity: boolean;
  require_quantity: boolean;
  show_strength: boolean;
  edit_strength: boolean;
  require_strength: boolean;
  show_extra_qty: boolean;
  edit_extra_qty: boolean;
  require_extra_qty: boolean;
  show_image: boolean;
  edit_image: boolean;
  require_image: boolean;
}

export const DEFAULT_DATA_ENTRY_SETTINGS: ShopDataEntrySettings = {
  show_code: true,
  show_name: true,
  edit_name: false,
  require_name: true,
  show_manufacturer: true,
  edit_manufacturer: true,
  require_manufacturer: false,
  show_composition: true,
  edit_composition: false,
  require_composition: false,
  show_type: true,
  edit_type: false,
  require_type: false,
  show_dosage_form: true,
  edit_dosage_form: false,
  require_dosage_form: false,
  show_category: true,
  edit_category: true,
  show_hsn: true,
  edit_hsn: true,
  require_hsn: false,
  show_gst: true,
  edit_gst: true,
  require_gst: false,
  show_supplier: true,
  edit_supplier: true,
  require_supplier: false,
  show_invoice_no: true,
  edit_invoice_no: true,
  require_invoice_no: false,
  show_batch: true,
  edit_batch: true,
  require_batch: true,
  show_expiry: true,
  edit_expiry: true,
  require_expiry: true,
  show_pack: true,
  edit_pack: false,
  require_pack: false,
  show_pack_unit: true,
  edit_pack_unit: false,
  require_pack_unit: false,
  show_cost: true,
  edit_cost: true,
  require_cost: true,
  show_mrp: true,
  edit_mrp: true,
  require_mrp: true,
  show_quantity: true,
  edit_quantity: true,
  require_quantity: true,
  show_strength: true,
  edit_strength: false,
  require_strength: false,
  show_extra_qty: true,
  edit_extra_qty: true,
  require_extra_qty: false,
  show_image: true,
  edit_image: true,
  require_image: false,
};

// ── 2. Settings API ──────────────────────────────────────────────────────────

const LOCAL_SETTINGS_PREFIX = "rsp_data_entry_settings_";

export async function fetchShopDataEntrySettings(tenantId: string): Promise<ShopDataEntrySettings> {
  const cleanId = tenantId?.trim();
  if (!cleanId) return DEFAULT_DATA_ENTRY_SETTINGS;

  try {
    const { data, error } = await supabase
      .from("shop_data_entry_settings")
      .select("settings")
      .eq("tenant_id", cleanId)
      .maybeSingle();

    if (!error && data?.settings && typeof data.settings === "object") {
      const merged: ShopDataEntrySettings = { ...DEFAULT_DATA_ENTRY_SETTINGS, ...data.settings };
      if (typeof window !== "undefined") {
        localStorage.setItem(LOCAL_SETTINGS_PREFIX + cleanId, JSON.stringify(merged));
      }
      return merged;
    }
  } catch (err) {
    console.warn("[data-entry] fetchShopDataEntrySettings remote failed, checking local:", err);
  }

  if (typeof window !== "undefined") {
    try {
      const cached = localStorage.getItem(LOCAL_SETTINGS_PREFIX + cleanId);
      if (cached) return { ...DEFAULT_DATA_ENTRY_SETTINGS, ...JSON.parse(cached) };
    } catch {
      // ignore
    }
  }
  return DEFAULT_DATA_ENTRY_SETTINGS;
}

export async function saveShopDataEntrySettings(
  tenantId: string,
  settings: ShopDataEntrySettings
): Promise<{ success: boolean; error: string | null; isLocalFallback?: boolean }> {
  const cleanId = tenantId?.trim();
  if (!cleanId) return { success: false, error: "Tenant ID required." };

  // Always update local storage first as resilient cache
  if (typeof window !== "undefined") {
    localStorage.setItem(LOCAL_SETTINGS_PREFIX + cleanId, JSON.stringify(settings));
  }

  try {
    const sessionCheck = await ensureShopSupabaseSession(cleanId);
    if (!sessionCheck.ok) {
      return { success: false, error: sessionCheck.error || "Authentication session required." };
    }

    const sessionUid = sessionCheck.uid;

    // Safe JSONB merge: try RPC fn_update_shop_data_entry_settings first,
    // fallback to fetching existing remote JSONB and merging unrelated keys.
    let error: any = null;
    try {
      const rpcRes = await supabase.rpc("fn_update_shop_data_entry_settings", {
        p_tenant_id: cleanId,
        p_patch: settings,
      });
      if (rpcRes.error) {
        throw rpcRes.error;
      }
    } catch {
      const { data: existingRow } = await supabase
        .from("shop_data_entry_settings")
        .select("settings")
        .eq("tenant_id", cleanId)
        .maybeSingle();

      const mergedSettings =
        existingRow?.settings && typeof existingRow.settings === "object"
          ? { ...existingRow.settings, ...settings }
          : settings;

      const upsertRes = await supabase.from("shop_data_entry_settings").upsert(
        {
          tenant_id: cleanId,
          settings: mergedSettings,
          updated_by: sessionUid || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "tenant_id" }
      );
      error = upsertRes.error;
    }

    if (error) {
      // Check if table missing in Supabase schema cache or permission denied
      if (
        error.code === "PGRST205" ||
        error.code === "42501" ||
        error.message?.includes("schema cache") ||
        error.message?.includes("does not exist") ||
        error.message?.includes("permission denied")
      ) {
        return {
          success: false,
          error: "Settings preserved in shop browser storage. (Note: Database table permissions/migration pending on Supabase).",
          isLocalFallback: true,
        };
      }
      return { success: false, error: error.message };
    }
    return { success: true, error: null };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to reach Supabase. Settings preserved locally.",
      isLocalFallback: true,
    };
  }
}

// ── 3. Missing Medicine Requests Types & API ─────────────────────────────────

export interface MedicineCatalogueRequest {
  id: string;
  tenant_id: string;
  requested_by: string;
  requested_by_name?: string | null;
  medicine_name: string;
  manufacturer: string;
  drug_composition: string;
  strength?: string | null;
  dosage_form?: string | null;
  types?: string | null;
  ethical_generic_classification?: string | null;
  pack_size?: string | null;
  pack_unit?: string | null;
  hsn_code?: string | null;
  mrp_inr?: number | null;
  additional_information?: string | null;
  request_status: "Pending" | "Under Review" | "Approved" | "Rejected";
  admin_notes?: string | null;
  reviewed_by?: string | null;
  reviewed_by_name?: string | null;
  reviewed_at?: string | null;
  approved_medicine_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateMedicineRequestInput {
  tenant_id: string;
  requested_by: string;
  requested_by_name?: string;
  medicine_name: string;
  manufacturer: string;
  drug_composition: string;
  strength?: string;
  dosage_form?: string;
  types?: string;
  ethical_generic_classification?: string;
  pack_size?: string;
  pack_unit?: string;
  hsn_code?: string;
  mrp_inr?: number | null;
  additional_information?: string;
}

const LOCAL_REQUESTS_KEY = "rsp_medicine_catalogue_requests_v1";

function getLocalRequests(): MedicineCatalogueRequest[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(LOCAL_REQUESTS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveLocalRequests(list: MedicineCatalogueRequest[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(LOCAL_REQUESTS_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}

export async function submitMedicineCatalogueRequest(
  input: CreateMedicineRequestInput
): Promise<{ success: boolean; request_id?: string; error: string | null }> {
  const cleanTenant = input.tenant_id?.trim();
  if (!cleanTenant) return { success: false, error: "Tenant ID required." };
  if (!input.medicine_name?.trim()) return { success: false, error: "Medicine name is required." };
  if (!input.manufacturer?.trim()) return { success: false, error: "Manufacturer is required." };
  if (!input.drug_composition?.trim()) return { success: false, error: "Drug composition is required." };

  const id = "MREQ-" + Date.now().toString(36).toUpperCase() + "-" + Math.random().toString(36).substring(2, 6).toUpperCase();
  const now = new Date().toISOString();

  const reqObj: MedicineCatalogueRequest = {
    id,
    tenant_id: cleanTenant,
    requested_by: input.requested_by,
    requested_by_name: input.requested_by_name || "Shop User",
    medicine_name: input.medicine_name.trim(),
    manufacturer: input.manufacturer.trim(),
    drug_composition: input.drug_composition.trim(),
    strength: input.strength?.trim() || null,
    dosage_form: input.dosage_form?.trim() || null,
    types: input.types?.trim() || null,
    ethical_generic_classification: input.ethical_generic_classification?.trim() || "Ethical",
    pack_size: input.pack_size?.trim() || null,
    pack_unit: input.pack_unit?.trim() || null,
    hsn_code: input.hsn_code?.trim() || null,
    mrp_inr: input.mrp_inr !== undefined && input.mrp_inr !== null ? Math.max(0, Number(input.mrp_inr)) : null,
    additional_information: input.additional_information?.trim() || null,
    request_status: "Pending",
    created_at: now,
    updated_at: now,
  };

  try {
    const sessionCheck = await ensureShopSupabaseSession(cleanTenant);
    if (sessionCheck.ok) {
      const { error } = await supabase.from("medicine_catalogue_requests").insert(reqObj);
      if (!error) {
        // Also cache locally
        const local = getLocalRequests();
        saveLocalRequests([reqObj, ...local]);
        return { success: true, request_id: id, error: null };
      }
    }
  } catch (err: any) {
    console.warn("[data-entry] submitMedicineCatalogueRequest remote failed:", err);
  }

  // Local fallback
  const local = getLocalRequests();
  saveLocalRequests([reqObj, ...local]);
  return { success: true, request_id: id, error: null };
}

export async function fetchMedicineCatalogueRequests(filters?: {
  tenantId?: string;
  status?: string;
  query?: string;
}): Promise<MedicineCatalogueRequest[]> {
  try {
    let q = supabase
      .from("medicine_catalogue_requests")
      .select("*")
      .order("created_at", { ascending: false });

    if (filters?.tenantId) {
      q = q.eq("tenant_id", filters.tenantId);
    }
    if (filters?.status && filters.status !== "all") {
      q = q.eq("request_status", filters.status);
    }
    if (filters?.query?.trim()) {
      q = q.ilike("medicine_name", `%${filters.query.trim()}%`);
    }

    const { data, error } = await q;
    if (!error && data) {
      return data as MedicineCatalogueRequest[];
    }
  } catch (err) {
    console.warn("[data-entry] fetchMedicineCatalogueRequests remote failed, checking local:", err);
  }

  // Local fallback
  let local = getLocalRequests();
  if (filters?.tenantId) {
    local = local.filter((r) => r.tenant_id === filters.tenantId);
  }
  if (filters?.status && filters.status !== "all") {
    local = local.filter((r) => r.request_status === filters.status);
  }
  if (filters?.query?.trim()) {
    const lq = filters.query.trim().toLowerCase();
    local = local.filter(
      (r) =>
        r.medicine_name.toLowerCase().includes(lq) ||
        r.drug_composition.toLowerCase().includes(lq) ||
        r.manufacturer.toLowerCase().includes(lq)
    );
  }
  return local;
}

export async function approveMedicineCatalogueRequest(
  requestId: string,
  adminNotes?: string,
  cataloguePatch?: Partial<CatalogueMedicine>
): Promise<{ success: boolean; medicine_id?: string; error: string | null }> {
  try {
    const { data, error } = await supabase.rpc("fn_approve_medicine_request", {
      p_request_id: requestId,
      p_admin_notes: adminNotes || null,
      p_catalogue_patch: cataloguePatch || null,
    });

    if (error) {
      return { success: false, error: error.message };
    }
    if (data && !data.success) {
      return { success: false, error: data.error || "Approval failed." };
    }

    // Update local cache
    const local = getLocalRequests();
    const req = local.find((r) => r.id === requestId);
    if (req) {
      req.request_status = "Approved";
      req.admin_notes = adminNotes || req.admin_notes;
      req.approved_medicine_id = data?.medicine_id;
      req.reviewed_at = new Date().toISOString();
      saveLocalRequests(local);
    }

    return {
      success: true,
      medicine_id: data?.medicine_id,
      error: null,
    };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
}

export async function rejectMedicineCatalogueRequest(
  requestId: string,
  adminNotes: string
): Promise<{ success: boolean; error: string | null }> {
  if (!adminNotes?.trim()) {
    return { success: false, error: "Rejection reason is required." };
  }

  try {
    const { data, error } = await supabase.rpc("fn_reject_medicine_request", {
      p_request_id: requestId,
      p_admin_notes: adminNotes.trim(),
    });

    if (error) {
      return { success: false, error: error.message };
    }
    if (data && !data.success) {
      return { success: false, error: data.error || "Rejection failed." };
    }

    const local = getLocalRequests();
    const req = local.find((r) => r.id === requestId);
    if (req) {
      req.request_status = "Rejected";
      req.admin_notes = adminNotes.trim();
      req.reviewed_at = new Date().toISOString();
      saveLocalRequests(local);
    }

    return { success: true, error: null };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
}

// ── 4. Intelligent Typo-Tolerant DSA Search Algorithm ────────────────────────

export function calculateLevenshteinDistance(a: string, b: string): number {
  const an = a.length;
  const bn = b.length;
  if (an === 0) return bn;
  if (bn === 0) return an;

  const matrix: number[][] = [];
  for (let i = 0; i <= an; i++) {
    matrix[i] = [i];
  }
  for (let j = 0; j <= bn; j++) {
    matrix[0][j] = j;
  }

  for (let i = 1; i <= an; i++) {
    for (let j = 1; j <= bn; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1, // deletion
        matrix[i][j - 1] + 1, // insertion
        matrix[i - 1][j - 1] + cost // substitution
      );
    }
  }
  return matrix[an][bn];
}

/**
 * Strict Brand-Name-Only DSA Matcher (Medicine Data Entry Requirement):
 * Searches ONLY the brand_name field from public.medicine_catalogue.
 * Does NOT search drug_composition, strength, manufacturer, marketing_company, therapeutic_class, or medicine_id.
 *
 * Prioritizes:
 *   1. Exact match on brand_name (Score 1000)
 *   2. Prefix match on brand_name (Score 800)
 *   3. Substring / Middle / Word-boundary / Last-character match on brand_name (Score 500)
 *   4. Typo-tolerant fuzzy matching on brand_name via Levenshtein distance (Score 200 - distance*40)
 */
export function rankBrandNameOnlyDSA(
  candidates: CatalogueMedicine[],
  rawQuery: string,
  limit = 15
): CatalogueMedicine[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return [];

  const queryTokens = query.split(/\s+/).filter(Boolean);
  const scored: Array<{ item: CatalogueMedicine; score: number }> = [];

  for (const item of candidates) {
    const brand = (item.brand_name || "").toLowerCase().trim();
    if (!brand) continue;

    let score = 0;

    // 1. Exact Match on Brand Name (Priority 1)
    if (brand === query) {
      score = 1000;
    }
    // 2. Prefix Match on Brand Name (Priority 2)
    else if (brand.startsWith(query)) {
      score = 800 + (query.length / brand.length) * 50;
    }
    // 3. Word boundary match in brand (e.g. "DT 125" in "Almox DT 125", "650" in "Dolo 650")
    else if (brand.includes(" " + query) || brand.includes("-" + query)) {
      score = 700;
    }
    // 4. Substring / Middle-character / Last-character match in brand (Priority 3)
    else if (brand.includes(query)) {
      score = 500 + (brand.indexOf(query) === 0 ? 50 : 0);
    }
    // 5. Multi-token coverage strictly within brand (e.g. "dolo 650")
    else if (queryTokens.length > 1 && queryTokens.every((t) => brand.includes(t))) {
      score = 600;
    }
    // 6. Typo-tolerant fuzzy matching (Priority 4) - strictly against brand_name
    else if (query.length >= 3) {
      const brandWords = brand.split(/[\s\-+.]+/);
      let minDistance = 999;
      for (const bw of brandWords) {
        if (Math.abs(bw.length - query.length) <= 2) {
          const d = calculateLevenshteinDistance(bw, query);
          if (d < minDistance) minDistance = d;
        }
      }
      if (Math.abs(brand.length - query.length) <= 2) {
        const fullDist = calculateLevenshteinDistance(brand, query);
        if (fullDist < minDistance) minDistance = fullDist;
      }
      const allowedDistance = query.length <= 4 ? 1 : 2;
      if (minDistance <= allowedDistance) {
        score = 200 - minDistance * 40;
      }
    }

    if (score > 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.item.brand_name.localeCompare(b.item.brand_name));
  return scored.slice(0, limit).map((s) => s.item);
}

/**
 * Intelligent Medicine Data Entry Search:
 * Queries ONLY brand_name field from public.medicine_catalogue table.
 */
export async function searchCatalogueByBrandName(
  query: string,
  limit = 20,
  signal?: AbortSignal
): Promise<CatalogueMedicine[]> {
  const clean = query?.trim();
  if (!clean) return [];

  const safeLimit = Math.min(50, Math.max(1, limit));
  const escaped = clean.replace(/[\\%_]/g, "\\$&");

  try {
    // 1. Slim prefix-first indexed lookup on brand_name (B-tree O(log N))
    let prefixQuery = supabase
      .from("medicine_catalogue")
      .select(CATALOGUE_SEARCH_SELECT)
      .eq("is_deleted", false)
      .eq("is_active", true)
      .ilike("brand_name", `${escaped}%`)
      .limit(safeLimit);

    if (signal && typeof (prefixQuery as any).abortSignal === "function") {
      prefixQuery = (prefixQuery as any).abortSignal(signal);
    }

    const { data: prefixRows, error: prefixErr } = await prefixQuery;
    if (signal?.aborted) return [];

    if (!prefixErr && Array.isArray(prefixRows) && prefixRows.length >= safeLimit) {
      return rankBrandNameOnlyDSA(prefixRows as unknown as CatalogueMedicine[], clean, safeLimit);
    }

    // 2. Partial pg_trgm lookup only when prefix hits < safeLimit
    let partialQuery = supabase
      .from("medicine_catalogue")
      .select(CATALOGUE_SEARCH_SELECT)
      .eq("is_deleted", false)
      .eq("is_active", true)
      .ilike("brand_name", `%${escaped}%`)
      .limit(Math.max(safeLimit * 2, 30));

    if (signal && typeof (partialQuery as any).abortSignal === "function") {
      partialQuery = (partialQuery as any).abortSignal(signal);
    }

    const { data, error } = await partialQuery;
    if (signal?.aborted) return [];

    if (!error && data && data.length > 0) {
      return rankBrandNameOnlyDSA(data as unknown as CatalogueMedicine[], clean, safeLimit);
    }
  } catch (err: any) {
    if (err?.name === "AbortError") throw err;
    console.warn("[data-entry] searchCatalogueByBrandName remote query error:", err);
  }

  // 3. Fuzzy / Typo fallback when query is >= 3 chars
  if (clean.length >= 3) {
    try {
      const prefix = escaped.slice(0, 2);
      let fuzzQuery = supabase
        .from("medicine_catalogue")
        .select(CATALOGUE_SEARCH_SELECT)
        .eq("is_deleted", false)
        .eq("is_active", true)
        .ilike("brand_name", `${prefix}%`)
        .limit(60);

      if (signal && typeof (fuzzQuery as any).abortSignal === "function") {
        fuzzQuery = (fuzzQuery as any).abortSignal(signal);
      }

      const { data: prefixData } = await fuzzQuery;
      if (signal?.aborted) return [];

      if (prefixData && prefixData.length > 0) {
        const fuzzyResults = rankBrandNameOnlyDSA(prefixData as unknown as CatalogueMedicine[], clean, safeLimit);
        if (fuzzyResults.length > 0) return fuzzyResults;
      }
    } catch (err: any) {
      if (err?.name === "AbortError") throw err;
    }
  }

  // 4. Local offline fallback ONLY
  return rankBrandNameOnlyDSA(getLocalCatalogueCache(), clean, safeLimit);
}

// Alias for existing callers
export const intelligentSearchCatalogue = searchCatalogueByBrandName;

// ── 4B. Multi-Field Smart Catalogue Search (Medicine Master Redesign) ────────

export interface SmartCatalogueSearchResult {
  results: CatalogueMedicine[];
  suggestion: string | null;
  bestMatchType: "exact" | "prefix" | "partial" | "fuzzy" | null;
  bestMatchReason: "Exact Match" | "Best Match" | "Did you mean?" | null;
  hasMore?: boolean;
}

const SMART_SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const SMART_SEARCH_CACHE_MAX_ENTRIES = 250;
const smartSearchCache = new Map<
  string,
  { expiresAt: number; payload: SmartCatalogueSearchResult }
>();

export function clearSmartSearchCache() {
  smartSearchCache.clear();
  clearCatalogueSearchCache();
}

onCatalogueSearchCacheClear(() => {
  smartSearchCache.clear();
});

/**
 * Resolves actual Catalogue MRP from public.medicine_catalogue.mrp_inr.
 * Handles numeric values and string-serialized numbers safely.
 * Returns null if unavailable, zero, or invalid. Never fabricates a fallback MRP.
 */
export function resolveCatalogueMrp(
  med: { mrp_inr?: number | string | null; mrp?: number | string | null } | null | undefined
): number | null {
  if (!med) return null;
  const raw =
    med.mrp_inr !== undefined && med.mrp_inr !== null && med.mrp_inr !== ""
      ? med.mrp_inr
      : med.mrp;
  if (raw === undefined || raw === null || raw === "") {
    return null;
  }
  const numericVal =
    typeof raw === "number"
      ? raw
      : Number(String(raw).replace(/[₹,\sINR]/gi, "").trim());
  if (!Number.isFinite(numericVal) || numericVal <= 0) return null;
  return Number(numericVal.toFixed(2));
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Formats canonical YYYY-MM expiry string (e.g. "2027-11") to display label ("Nov 2027").
 */
export function formatMonthYearLabel(yearMonth: string | null | undefined): string {
  const clean = String(yearMonth || "").trim();
  const match = clean.match(/^(\d{4})-(0[1-9]|1[0-2])(?:-\d{2})?$/);
  if (!match) return "";
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  return `${SHORT_MONTHS[monthIdx]} ${year}`;
}

/**
 * Normalizes a 2-digit or 4-digit year string (e.g. "27" -> 2027) using 20xx rule.
 */
export function normalizeTwoDigitYear(yearInput: string): {
  year: number | null;
  error: string | null;
} {
  const clean = String(yearInput || "").trim();
  if (!clean) return { year: null, error: "Expiry year is required." };
  if (!/^\d{2,4}$/.test(clean) || clean.length === 3) {
    return { year: null, error: "Enter a 2-digit (e.g. 27) or 4-digit year (e.g. 2027)." };
  }
  let fullYear = Number(clean);
  if (clean.length === 2) {
    fullYear = 2000 + fullYear;
  }
  if (!Number.isInteger(fullYear) || fullYear < 2000 || fullYear > 2099) {
    return { year: null, error: "Expiry year must be between 2000 and 2099." };
  }
  return { year: fullYear, error: null };
}

/**
 * Builds canonical YYYY-MM expiry string from separate month + year inputs.
 */
export function buildExpiryYearMonth(
  monthInput: string | number,
  yearInput: string
): { value: string | null; resolvedYear: number | null; error: string | null } {
  const monthNum = Number(String(monthInput || "").trim());
  if (!Number.isInteger(monthNum) || monthNum < 1 || monthNum > 12) {
    return { value: null, resolvedYear: null, error: "Select a valid expiry month (01–12)." };
  }
  const yr = normalizeTwoDigitYear(yearInput);
  if (yr.error || yr.year === null) {
    return { value: null, resolvedYear: null, error: yr.error };
  }
  const mm = String(monthNum).padStart(2, "0");
  return { value: `${yr.year}-${mm}`, resolvedYear: yr.year, error: null };
}

/**
 * Multi-field smart DSA ranking across public.medicine_catalogue:
 * 1. Exact match (case-insensitive)
 * 2. Prefix match
 * 3. Word-based match
 * 4. Partial match across name, generic/composition, strength, dosage form,
 *    manufacturer, marketing company, company_name, medicine_id, pack size/unit
 * 5. Typo-tolerant Levenshtein matching with spelling suggestion (e.g. Paracetmol -> Paracetamol)
 */
export function rankCatalogueSmartDSA(
  candidates: CatalogueMedicine[],
  rawQuery: string,
  limit = 20
): SmartCatalogueSearchResult {
  const cleanRaw = rawQuery.trim().slice(0, 100);
  const query = cleanRaw.toLowerCase();
  if (!query) {
    return { results: [], suggestion: null, bestMatchType: null, bestMatchReason: null };
  }

  const safeLimit = Math.min(25, Math.max(1, Number(limit) || 20));
  const queryTokens = query.split(/\s+/).filter(Boolean);
  const scored: Array<{
    item: CatalogueMedicine;
    score: number;
    matchType: "exact" | "prefix" | "partial" | "fuzzy";
    matchedTypoSuggestion?: string;
  }> = [];
  const seenIds = new Set<string>();

  for (const item of candidates) {
    if (!item || item.is_deleted || item.is_active === false) continue;
    const dedupeKey = item.medicine_id || `${item.brand_name}-${item.strength}-${item.pack_size}`;
    if (seenIds.has(dedupeKey)) continue;
    seenIds.add(dedupeKey);

    const brand = (item.brand_name || "").toLowerCase().trim();
    const medId = (item.medicine_id || "").toLowerCase().trim();
    const comp = (item.drug_composition || "").toLowerCase().trim();
    const strength = (item.strength || "").toLowerCase().trim();
    const dosage = (item.dosage_form || item.types || "").toLowerCase().trim();
    const mfr = (item.manufacturer || "").toLowerCase().trim();
    const mkt = (item.marketing_company || "").toLowerCase().trim();
    const compName = (item.company_name || "").toLowerCase().trim();
    const packSz = (item.pack_size || "").toLowerCase().trim();
    const packUt = (item.pack_unit || "").toLowerCase().trim();
    const tclass = (item.therapeutic_class || "").toLowerCase().trim();
    const combined = `${brand} ${comp} ${strength} ${dosage} ${mfr} ${mkt} ${compName} ${medId} ${packSz} ${packUt} ${tclass}`.trim();

    let score = 0;
    let matchType: "exact" | "prefix" | "partial" | "fuzzy" = "partial";
    let typoSuggestion: string | undefined;

    if (medId && medId === query) {
      score = 1200;
      matchType = "exact";
    } else if (brand && brand === query) {
      score = 1100;
      matchType = "exact";
    } else if (comp && comp === query) {
      score = 1020;
      matchType = "exact";
    } else if (brand && brand.startsWith(query)) {
      score = 900 + (query.length / Math.max(1, brand.length)) * 50;
      matchType = "prefix";
    } else if (medId && medId.startsWith(query)) {
      score = 860;
      matchType = "prefix";
    } else if (brand && (brand.includes(" " + query) || brand.includes("-" + query))) {
      score = 820;
      matchType = "partial";
    } else if (brand && brand.includes(query)) {
      score = 720;
      matchType = "partial";
    } else if (comp && comp.startsWith(query)) {
      score = 680;
      matchType = "prefix";
    } else if (comp && comp.includes(query)) {
      score = 600;
      matchType = "partial";
    } else if (strength && strength.includes(query)) {
      score = 540;
      matchType = "partial";
    } else if (dosage && dosage.includes(query)) {
      score = 520;
      matchType = "partial";
    } else if (
      (mfr && mfr.includes(query)) ||
      (mkt && mkt.includes(query)) ||
      (compName && compName.includes(query))
    ) {
      score = 500;
      matchType = "partial";
    } else if ((packSz && packSz.includes(query)) || (packUt && packUt.includes(query))) {
      score = 490;
      matchType = "partial";
    } else if (medId && medId.includes(query)) {
      score = 480;
      matchType = "partial";
    } else if (queryTokens.length > 1 && queryTokens.every((t) => combined.includes(t))) {
      score = 640;
      matchType = "partial";
    } else if (query.length >= 3) {
      const wordPool: Array<{ lower: string; display: string; weight: number }> = [];
      for (const w of (item.brand_name || "").split(/[\s\-+.\/]+/)) {
        if (w.trim().length >= 3) wordPool.push({ lower: w.trim().toLowerCase(), display: w.trim(), weight: 20 });
      }
      for (const w of (item.drug_composition || "").split(/[\s\-+.,()\/]+/)) {
        const cleanW = w.trim();
        if (cleanW.length >= 3) {
          const isSingleComp = cleanW.toLowerCase() === comp;
          wordPool.push({ lower: cleanW.toLowerCase(), display: cleanW, weight: isSingleComp ? 15 : 10 });
        }
      }
      for (const w of (item.manufacturer || item.marketing_company || "").split(/[\s\-+.\/]+/)) {
        if (w.trim().length >= 3) wordPool.push({ lower: w.trim().toLowerCase(), display: w.trim(), weight: 0 });
      }

      let bestDist = 999;
      let bestWeight = 0;
      let bestDisplay: string | undefined;

      for (const entry of wordPool) {
        if (Math.abs(entry.lower.length - query.length) > 3) continue;
        const d = calculateLevenshteinDistance(entry.lower, query);
        if (d < bestDist || (d === bestDist && entry.weight > bestWeight)) {
          bestDist = d;
          bestWeight = entry.weight;
          bestDisplay = entry.display;
        }
      }

      if (brand && Math.abs(brand.length - query.length) <= 3) {
        const dFull = calculateLevenshteinDistance(brand, query);
        if (dFull < bestDist) {
          bestDist = dFull;
          bestWeight = 25;
          bestDisplay = item.brand_name;
        }
      }

      const maxAllowed = query.length <= 4 ? 1 : query.length <= 7 ? 2 : 3;
      if (bestDist <= maxAllowed) {
        score = 260 + bestWeight - bestDist * 45;
        matchType = "fuzzy";
        if (bestDist > 0 && bestDisplay) {
          typoSuggestion = bestDisplay;
        }
      }
    }

    if (score > 0) {
      scored.push({ item, score, matchType, matchedTypoSuggestion: typoSuggestion });
    }
  }

  scored.sort(
    (a, b) =>
      b.score - a.score || (a.item.brand_name || "").localeCompare(b.item.brand_name || "")
  );

  const topItems = scored.slice(0, safeLimit);
  if (topItems.length === 0) {
    return { results: [], suggestion: null, bestMatchType: null, bestMatchReason: null };
  }

  const topMatchType = topItems[0].matchType;
  const hasDirectMatch = scored.some((s) => s.score >= 480);
  const suggestion = !hasDirectMatch
    ? (topItems.find((s) => s.matchedTypoSuggestion)?.matchedTypoSuggestion ?? null)
    : null;

  const bestMatchReason: SmartCatalogueSearchResult["bestMatchReason"] =
    topMatchType === "exact"
      ? "Exact Match"
      : topMatchType === "fuzzy"
        ? "Did you mean?"
        : "Best Match";

  return {
    results: topItems.map((s) => s.item),
    suggestion,
    bestMatchType: topMatchType,
    bestMatchReason,
  };
}

/**
 * Staged server-side search across public.medicine_catalogue for 10 lakh+ rows:
 * - Bounded query length & limit (1..25)
 * - In-memory TTL cache for repeated searches
 * - Never downloads full catalogue table to frontend
 */
export async function searchCatalogueSmart(
  query: string,
  limit = 20,
  offset = 0,
  signal?: AbortSignal
): Promise<SmartCatalogueSearchResult> {
  const clean = query?.trim().slice(0, 100);
  if (!clean) {
    return { results: [], suggestion: null, bestMatchType: null, bestMatchReason: null, hasMore: false };
  }

  const safeLimit = Math.min(25, Math.max(1, Number(limit) || 20));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const cacheKey = `${clean.toLowerCase()}:${safeLimit}:${safeOffset}`;
  const cached = smartSearchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.payload;
  }

  const res = await searchCataloguePaginated({
    query: clean,
    limit: safeLimit,
    offset: safeOffset,
    signal,
  });

  if (signal?.aborted) {
    const abortErr = new Error("Aborted");
    abortErr.name = "AbortError";
    throw abortErr;
  }

  const collected: CatalogueMedicine[] = [...res.items];

  // Offline seed fallback ONLY when remote DB was unreachable/unpopulated and offset is 0
  if (collected.length === 0 && safeOffset === 0 && res.source === "postgrest_slim") {
    const localCache = getLocalCatalogueCache().filter((m) => !m.is_deleted && m.is_active);
    if (localCache.length > 0) {
      collected.push(...localCache);
    }
  }

  // Hydrate missing mrp_inr only if an older server RPC omitted it
  const missingMrpIds = Array.from(
    new Set(
      collected
        .filter((item) => item.medicine_id && item.mrp_inr === undefined)
        .map((item) => item.medicine_id)
    )
  ).slice(0, 25);

  if (missingMrpIds.length > 0) {
    try {
      const { data: rpcMrps, error: rpcMrpErr } = await supabase.rpc(
        "fn_get_catalogue_medicine_mrps",
        { p_medicine_ids: missingMrpIds }
      );
      if (!rpcMrpErr && Array.isArray(rpcMrps)) {
        const mrpMap = new Map<string, number | null>();
        for (const r of rpcMrps as Array<{ medicine_id?: string; mrp_inr?: number | string | null }>) {
          if (r?.medicine_id) mrpMap.set(r.medicine_id, resolveCatalogueMrp(r));
        }
        for (const item of collected) {
          if (item.medicine_id && mrpMap.has(item.medicine_id)) {
            item.mrp_inr = mrpMap.get(item.medicine_id) ?? null;
          }
        }
      }
    } catch {
      // non-fatal
    }
  }

  for (const item of collected) {
    if (item.mrp_inr !== undefined && item.mrp_inr !== null) {
      item.mrp_inr = resolveCatalogueMrp(item);
    }
  }

  const ranked = rankCatalogueSmartDSA(collected, clean, safeLimit);
  const payload: SmartCatalogueSearchResult = {
    ...ranked,
    hasMore: res.hasMore,
  };

  if (smartSearchCache.size >= SMART_SEARCH_CACHE_MAX_ENTRIES) {
    const oldestKey = smartSearchCache.keys().next().value;
    if (oldestKey) smartSearchCache.delete(oldestKey);
  }
  smartSearchCache.set(cacheKey, {
    expiresAt: Date.now() + SMART_SEARCH_CACHE_TTL_MS,
    payload,
  });

  return payload;
}

// ── 4C. Pure Medicine Master Calculation, Validation & Location Helpers ───────

export function computeMedicineEntryStock(
  qtyPacks: number,
  pack?: string | null,
  extraUnits = 0,
  dosageForm?: string | null
): { packSize: number; qtyPacks: number; extraUnits: number; totalUnits: number; unitLabel: string } {
  const safeQty = Number.isFinite(qtyPacks) && qtyPacks > 0 ? Math.floor(qtyPacks) : 0;
  const safeExtra = Number.isFinite(extraUnits) && extraUnits > 0 ? Math.floor(extraUnits) : 0;
  const info = parsePackInfo({ pack: pack || undefined, type: dosageForm || undefined });
  const totalUnits = calculateStock(safeQty, safeExtra, info.packSize);
  return {
    packSize: info.packSize,
    qtyPacks: safeQty,
    extraUnits: safeExtra,
    totalUnits,
    unitLabel: info.unitLabel || "Unit",
  };
}

export function resolveExistingRackLocation(
  existingMedicines: Medicine[],
  input: { medicineId?: string; code?: string; name: string; strength?: string; generic?: string; company?: string }
): { rack: string; box_no: string; code?: string; isLocked?: boolean } | null {
  return resolveExistingMedicineStorageLocation(existingMedicines, {
    medicineId: input.medicineId,
    code: input.code,
    name: input.name,
    generic: input.generic,
    company: input.company,
  });
}

export function checkDuplicateBatch(
  existingMedicines: Medicine[],
  medicineName: string,
  batchNumber: string
): boolean {
  const cleanName = (medicineName || "").trim().toLowerCase();
  const cleanBatch = (batchNumber || "").trim().toLowerCase();
  if (!cleanName || !cleanBatch) return false;
  return existingMedicines.some(
    (m) =>
      (m.name || "").trim().toLowerCase() === cleanName &&
      (m.batch || "").trim().toLowerCase() === cleanBatch
  );
}

export interface MedicineEntryFieldValues {
  name?: string;
  manufacturer?: string;
  composition?: string;
  strength?: string;
  dosageForm?: string;
  medicineType?: string;
  packSize?: string;
  packUnit?: string;
  hsn?: string;
  gst?: string | number;
  supplier?: string;
  invoiceNo?: string;
  batch?: string;
  expiry?: string;
  purchaseRate?: string | number;
  mrp?: string | number;
  quantity?: string | number;
  extraQty?: string | number;
  imageLink?: string;
}

export function validateMedicineEntrySettings(
  settings: ShopDataEntrySettings,
  values: MedicineEntryFieldValues
): string | null {
  const nameStr = String(values.name || "").trim();
  if (settings.show_name && settings.require_name && !nameStr) {
    return "Medicine Name is required.";
  }
  if (nameStr.length > 200) {
    return "Medicine Name cannot exceed 200 characters.";
  }

  if (settings.show_manufacturer && settings.require_manufacturer && !String(values.manufacturer || "").trim()) {
    return "Manufacturer is required.";
  }
  if (settings.show_composition && settings.require_composition && !String(values.composition || "").trim()) {
    return "Composition is required.";
  }
  if (settings.show_strength && settings.require_strength && !String(values.strength || "").trim()) {
    return "Strength is required.";
  }
  if (settings.show_dosage_form && settings.require_dosage_form && !String(values.dosageForm || "").trim()) {
    return "Dosage Form is required.";
  }
  if (settings.show_type && settings.require_type && !String(values.medicineType || "").trim()) {
    return "Medicine Type is required.";
  }
  if (settings.show_pack && settings.require_pack && !String(values.packSize || "").trim()) {
    return "Pack Size is required.";
  }
  if (settings.show_pack_unit && settings.require_pack_unit && !String(values.packUnit || "").trim()) {
    return "Pack Unit is required.";
  }

  const hsnStr = String(values.hsn || "").trim();
  if (settings.show_hsn && settings.require_hsn && !hsnStr) {
    return "HSN Code is required.";
  }
  if (hsnStr && !/^[A-Za-z0-9]{2,12}$/.test(hsnStr)) {
    return "HSN Code must be 2–12 alphanumeric characters.";
  }

  const gstVal = Number(values.gst);
  if (settings.show_gst && settings.edit_gst) {
    if (settings.require_gst && (values.gst === undefined || values.gst === "" || isNaN(gstVal))) {
      return "GST (%) is required.";
    }
    if (values.gst !== undefined && values.gst !== "" && (!Number.isFinite(gstVal) || gstVal < 0 || gstVal > 28)) {
      return "GST (%) must be between 0 and 28.";
    }
  }

  if (settings.show_supplier && settings.require_supplier && !String(values.supplier || "").trim()) {
    return "Supplier is required.";
  }

  const invStr = String(values.invoiceNo || "").trim();
  if (settings.show_invoice_no && settings.edit_invoice_no && settings.require_invoice_no && !invStr) {
    return "Invoice Number is required.";
  }
  if (invStr.length > 60) {
    return "Invoice Number cannot exceed 60 characters.";
  }

  const batchStr = String(values.batch || "").trim();
  if (settings.show_batch && settings.require_batch && !batchStr) {
    return "Batch Number is required.";
  }
  if (batchStr.length > 50) {
    return "Batch Number cannot exceed 50 characters.";
  }

  const expiryStr = String(values.expiry || "").trim();
  if (settings.show_expiry && settings.edit_expiry) {
    if (settings.require_expiry && !expiryStr) {
      return "Expiry Date is required.";
    }
    if (expiryStr && !/^\d{4}-(0[1-9]|1[0-2])(-\d{2})?$/.test(expiryStr)) {
      return "Expiry Date must use a valid month (01–12) and year (YYYY-MM).";
    }
  }

  const pRate = Number(values.purchaseRate);
  if (settings.show_cost && settings.edit_cost) {
    if (settings.require_cost && (values.purchaseRate === "" || isNaN(pRate) || pRate <= 0)) {
      return "Purchase Rate must be greater than 0.";
    }
    if (values.purchaseRate !== "" && values.purchaseRate !== undefined && (!Number.isFinite(pRate) || pRate < 0 || pRate > 1_000_000)) {
      return "Purchase Rate must be between 0 and 1,000,000.";
    }
  }

  const mrpVal = Number(values.mrp);
  if (settings.show_mrp && settings.edit_mrp) {
    if (settings.require_mrp && (values.mrp === "" || isNaN(mrpVal) || mrpVal <= 0)) {
      return "MRP must be greater than 0.";
    }
    if (values.mrp !== "" && values.mrp !== undefined && (!Number.isFinite(mrpVal) || mrpVal < 0 || mrpVal > 1_000_000)) {
      return "MRP must be between 0 and 1,000,000.";
    }
  }

  const qty = Number(values.quantity);
  if (settings.show_quantity && settings.edit_quantity) {
    if (settings.require_quantity && (isNaN(qty) || qty <= 0 || !Number.isInteger(qty))) {
      return "Quantity (Packs) must be a positive whole number.";
    }
    if (values.quantity !== "" && values.quantity !== undefined && (!Number.isInteger(qty) || qty < 0 || qty > 100_000)) {
      return "Quantity (Packs) must be a whole number up to 100,000.";
    }
  }

  const extra = Number(values.extraQty ?? 0);
  if (settings.show_extra_qty && settings.edit_extra_qty) {
    if (settings.require_extra_qty && (values.extraQty === undefined || values.extraQty === "" || isNaN(extra))) {
      return "Extra Quantity is required.";
    }
    if (!Number.isInteger(extra) || extra < 0 || extra > 100_000) {
      return "Extra Quantity must be a non-negative whole number.";
    }
  }

  if (settings.show_image && settings.edit_image && settings.require_image && !String(values.imageLink || "").trim()) {
    return "Medicine Image is required.";
  }

  return null;
}

// ── 5. Opening Stock Submission Service ───────────────────────────────────────

export interface OpeningStockItemInput {
  catalogue_id?: string;
  code?: string;
  name: string;
  manufacturer?: string;
  drug_composition?: string;
  strength?: string;
  type?: string;
  category?: string;
  hsn?: string;
  pack?: number | string;
  pack_unit?: string;
  supplier?: string;
  supplierId?: string;
  invoiceNo?: string;
  batch: string;
  expiry: string;
  cost: number; // Purchase Rate
  mrp: number;
  stock: number; // Quantity (or totalUnits if totalUnits omitted & raw stock passed)
  totalUnits?: number; // Explicit computed (Qty * PackSize) + ExtraUnits
  extra_qty?: number;
  gst?: number;
  rack?: string;
  box_no?: string;
  skipAutoStorage?: boolean;
}

export async function addOpeningStockMedicine(
  tenantId: string,
  input: OpeningStockItemInput,
  actor?: { id: string; name: string }
): Promise<{ success: boolean; medicine?: Medicine; error: string | null }> {
  const cleanTenant = tenantId?.trim();
  if (!cleanTenant) return { success: false, error: "Tenant ID is required." };
  if (!input.name?.trim()) return { success: false, error: "Medicine name is required." };
  if (!input.batch?.trim()) return { success: false, error: "Batch number is required." };
  if (!input.expiry?.trim()) return { success: false, error: "Expiry date is required." };

  const totalStock = input.totalUnits !== undefined ? Number(input.totalUnits) : Number(input.stock);
  if (!Number.isFinite(totalStock) || totalStock <= 0 || totalStock > 10_000_000) {
    return { success: false, error: "Total stock units must be greater than 0." };
  }

  const purchaseRate = Number(input.cost);
  const mrpVal = Number(input.mrp);
  if (!Number.isFinite(purchaseRate) || purchaseRate < 0 || !Number.isFinite(mrpVal) || mrpVal < 0) {
    return { success: false, error: "Purchase Rate and MRP must be valid non-negative numbers." };
  }
  const gstVal = input.gst !== undefined ? Number(input.gst) : 5;
  if (!Number.isFinite(gstVal) || gstVal < 0 || gstVal > 28) {
    return { success: false, error: "GST (%) must be between 0 and 28." };
  }

  const profit = Math.max(0, mrpVal - purchaseRate);
  const currentMeds = useStore.getState().medicines;

  // Check if same medicine with exact same batch already exists for this tenant
  if (checkDuplicateBatch(currentMeds, input.name, input.batch)) {
    return {
      success: false,
      error: `Batch "${input.batch}" for "${input.name}" already exists in shop inventory. Please use Stock Adjustments or enter a unique batch number.`,
    };
  }

  // Reuse existing Rack / Box only when an existing matching medicine already has a valid location.
  // For new medicines during Medicine Master onboarding (skipAutoStorage: true), keep Rack/Box Unassigned ("").
  const existingRack = resolveExistingRackLocation(currentMeds, {
    code: input.code || input.catalogue_id,
    name: input.name,
    strength: input.strength,
    generic: input.drug_composition,
    company: input.manufacturer,
  });

  const resolvedRack = existingRack?.rack || (input.rack || "").trim();
  const resolvedBox = existingRack?.box_no || (input.box_no || "").trim();

  const rawCatLower = (input.category || "").trim().toLowerCase();
  const normalizedCategory =
    rawCatLower === "generic" ? "Generic" : rawCatLower === "local" ? "Local" : "Branded";

  const medForStorage: Omit<Medicine, "id"> = {
    code: input.code || existingRack?.code,
    name: input.name.trim(),
    generic: input.drug_composition?.trim() || undefined,
    company: input.manufacturer?.trim() || "",
    supplier: input.supplier?.trim() || "Opening Stock",
    supplierId: input.supplierId || undefined,
    invoiceNo: input.invoiceNo?.trim() || undefined,
    extraQty: input.extra_qty ? Number(input.extra_qty) : undefined,
    type: input.type?.trim() || undefined,
    hsn: input.hsn?.trim() || undefined,
    pack: parseNumericPack(input.pack, { allowLegacyCompound: true }),
    batch: input.batch.trim(),
    expiry: input.expiry.trim(),
    mrp: mrpVal,
    cost: purchaseRate,
    new_rate: purchaseRate,
    profit,
    gst: gstVal,
    stock: totalStock,
    units: input.pack_unit?.trim() || input.strength?.trim() || undefined,
    category: normalizedCategory,
    rack: resolvedRack,
    box_no: resolvedBox,
    created_at: new Date().toISOString(),
  };

  // Add medicine to store and database (auto Medicine ID is generated by store.addMedicine)
  try {
    const res = await actions.addMedicine(medForStorage, actor, {
      skipAutoStorage: input.skipAutoStorage ?? true,
    });
    if (res.error) {
      return { success: false, error: res.error };
    }

    const createdMed = res.medicine;

    // Background barcode record provisioning (non-fatal; Barcode ID is never shown in entry UI)
    try {
      await supabase.rpc("fn_get_or_create_batch_barcode", {
        p_tenant_id: cleanTenant,
        p_medicine_id: createdMed.code || createdMed.id,
        p_batch_number: createdMed.batch,
      });
    } catch {
      // non-fatal if RPC is not deployed
    }

    // Log explicit opening stock audit entry
    const auditRow: AuditEntry = {
      id: "AUD-OS-" + Date.now().toString().slice(-6),
      tenantId: cleanTenant,
      at: new Date().toISOString(),
      actor: actor?.name || "Shop Admin",
      action: "stock.opening_entry",
      module: "Inventory",
      target: createdMed.name,
      detail: JSON.stringify({
        batch: createdMed.batch,
        qty: input.stock,
        total_units: createdMed.stock,
        extra_qty: input.extra_qty || 0,
        cost: purchaseRate,
        mrp: mrpVal,
        invoice_no: input.invoiceNo?.trim() || undefined,
        code: createdMed.code,
      }),
    };

    try {
      await supabase.from("audit_logs").insert({
        id: auditRow.id,
        tenant_id: cleanTenant,
        actor: auditRow.actor,
        action: auditRow.action,
        module: auditRow.module,
        target: auditRow.target,
        detail: auditRow.detail,
        created_at: auditRow.at,
      });
    } catch {
      // non-fatal
    }

    return { success: true, medicine: createdMed, error: null };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
}

// ── 6. Opening Stock Excel Export ─────────────────────────────────────────────

export interface OpeningStockExportRow {
  code?: string;
  name: string;
  manufacturer?: string;
  drug_composition?: string;
  type?: string;
  hsn?: string;
  pack?: number | string;
  batch: string;
  expiry: string;
  mrp: number;
  cost: number;
  gst?: number;
  stock: number;
  extra_qty?: number;
  pack_unit?: string;
}

export function exportOpeningStockToExcel(
  records: OpeningStockExportRow[],
  customFilename?: string
): void {
  // Exact 14-Column Specification:
  // Medicine Name | MFR | Drug Name / Composition | Type | HSN | Pack | Batch | Expiry | MRP | P. Rate | GST | Qty | Extra Qty | Unit(Pack Unit)
  const rows = records.map((m) => ({
    "Medicine Name": m.name,
    "MFR": m.manufacturer || "",
    "Drug Name / Composition": m.drug_composition || "",
    "Type": m.type || "",
    "HSN": m.hsn ? String(m.hsn) : "",
    "Pack": m.pack !== undefined && m.pack !== null ? m.pack : "",
    "Batch": String(m.batch),
    "Expiry": String(m.expiry),
    "MRP": Number(m.mrp || 0),
    "P. Rate": Number(m.cost || 0),
    "GST": m.gst !== undefined ? `${Number(m.gst)}%` : "5%",
    "Qty": Number(m.stock || 0),
    "Extra Qty": Number(m.extra_qty || 0),
    "Unit(Pack Unit)": m.pack_unit || "",
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);

  // Set column widths for readability
  worksheet["!cols"] = [
    { wch: 28 }, // Medicine Name
    { wch: 24 }, // MFR
    { wch: 32 }, // Drug Name / Composition
    { wch: 12 }, // Type
    { wch: 12 }, // HSN
    { wch: 14 }, // Pack
    { wch: 14 }, // Batch
    { wch: 12 }, // Expiry
    { wch: 12 }, // MRP
    { wch: 12 }, // P. Rate
    { wch: 10 }, // GST
    { wch: 10 }, // Qty
    { wch: 12 }, // Extra Qty
    { wch: 16 }, // Unit(Pack Unit)
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Opening Stock");

  const todayStr = new Date().toISOString().split("T")[0];
  const filename = customFilename || `RSP_MediBill_Opening_Stock_${todayStr}.xlsx`;
  XLSX.writeFile(workbook, filename);
}
