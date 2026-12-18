// ── Global Medicine Catalogue Supabase Service ──────────────────────────────
//
// Interacts with `public.medicine_catalogue` master reference catalogue.
// Supports the 18-column business specification.
// Strictly guarded for Super Admin (public.is_admin()) operations.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from "@/lib/supabase";
import {
  CATALOGUE_SEARCH_SELECT,
  clearCatalogueSearchCache,
  DEFAULT_SEARCH_LIMIT,
  getLocalCatalogueProvider,
  searchCataloguePaginated,
} from "@/lib/catalogue-search-engine";

export interface CatalogueMedicine {
  // ── Exact 18 Business Columns ──────────────────────────────────────────────
  medicine_id: string;
  brand_name: string;
  types?: string | null;
  drug_composition?: string | null;
  strength?: string | null;
  component_in_pack?: string | null;
  dosage_form?: string | null;
  ethical_generic_classification?: "Ethical" | "Generic" | string | null;
  prescription_requirement?: string | null; // e.g. "Rx", "OTC", "Schedule H"
  pack_size?: string | null;
  pack_unit?: string | null;
  mrp_inr?: number | null; // Numeric(12,2), Non-negative
  manufacturer?: string | null;
  marketing_company?: string | null;
  therapeutic_class?: string | null;
  listing_status?: string | null; // e.g. "Active", "Discontinued"
  source_url?: string | null;
  image_link?: string | null;

  // ── Legacy Database Column (Preserved in DB, hidden from active UI) ────────
  company_name?: string | null;

  // ── System Columns ─────────────────────────────────────────────────────────
  is_active?: boolean;
  is_imported?: boolean;
  is_edited?: boolean;
  is_deleted?: boolean;
  import_batch_id?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface CatalogueFilterParams {
  search?: string;
  types?: string;
  dosage_form?: string;
  ethical_generic_classification?: string;
  prescription_requirement?: string;
  manufacturer?: string;
  strength?: string;
  component_in_pack?: string;
  pack_size?: string;
  pack_unit?: string;
  mrp_min?: number;
  mrp_max?: number;
  therapeutic_class?: string;
  listing_status?: string;
  marketing_company?: string;
  page?: number;
  pageSize?: number;
  showDeleted?: boolean;
  signal?: AbortSignal;
}

export interface CatalogueMetrics {
  total: number;
  active: number;
  imported: number;
  edited: number;
  deleted: number;
}

// ── Sample Seed Catalog Data (18-Column Specifications) ──────────────────────
export const INITIAL_CATALOGUE_SEEDS: CatalogueMedicine[] = [
  {
    medicine_id: "B10-MED-05627",
    brand_name: "AB Phylline Capsule",
    types: "Capsule",
    drug_composition: "Acebrophylline (100 mg)",
    strength: "100 mg",
    component_in_pack: "Single Active Ingredient",
    dosage_form: "Hard Gelatin Oral Capsule",
    ethical_generic_classification: "Ethical / Branded",
    prescription_requirement: "Rx",
    pack_size: "15 capsules",
    pack_unit: "1 strip",
    mrp_inr: 215.5,
    manufacturer: "Sun Pharmaceutical Industries Ltd",
    marketing_company: "Sun Pharmaceutical Industries Ltd",
    therapeutic_class: "Respiratory / Bronchodilator",
    listing_status: "Active",
    source_url: "https://www.1mg.com/drugs/ab-phylline-capsule-938551",
    image_link: "https://onemg.gumlet.io/image/upload/b10_05627.jpg",
    company_name: "Sun Pharmaceutical Industries Ltd",
    is_active: true,
    is_imported: true,
    is_edited: false,
    is_deleted: false,
  },
  {
    medicine_id: "B10-MED-05628",
    brand_name: "Azithro 500 Tablet",
    types: "Tablet",
    drug_composition: "Azithromycin (500 mg)",
    strength: "500 mg",
    component_in_pack: "Single Active Ingredient",
    dosage_form: "Film Coated Tablet",
    ethical_generic_classification: "Generic",
    prescription_requirement: "Schedule H",
    pack_size: "3 tablets",
    pack_unit: "1 strip",
    mrp_inr: 71.0,
    manufacturer: "Cipla Ltd",
    marketing_company: "Cipla Ltd",
    therapeutic_class: "Anti-Infectives / Macrolides",
    listing_status: "Active",
    source_url: "https://www.1mg.com/drugs/azithro-500-tablet",
    image_link: "https://onemg.gumlet.io/image/upload/b10_05628.jpg",
    company_name: "Cipla Ltd",
    is_active: true,
    is_imported: true,
    is_edited: false,
    is_deleted: false,
  },
  {
    medicine_id: "B10-MED-05629",
    brand_name: "Cilacar 10 Tablet",
    types: "Tablet",
    drug_composition: "Cilnidipine (10 mg)",
    strength: "10 mg",
    component_in_pack: "Single Active Ingredient",
    dosage_form: "Tablet",
    ethical_generic_classification: "Ethical / Branded",
    prescription_requirement: "Rx",
    pack_size: "10 tablets",
    pack_unit: "1 strip",
    mrp_inr: 102.3,
    manufacturer: "Torrent Pharmaceuticals Ltd",
    marketing_company: "Torrent Pharmaceuticals Ltd",
    therapeutic_class: "Cardiovascular / Antihypertensive",
    listing_status: "Active",
    source_url: "https://www.1mg.com/drugs/cilacar-10-tablet",
    image_link: "https://onemg.gumlet.io/image/upload/b10_05629.jpg",
    company_name: "Torrent Pharmaceuticals Ltd",
    is_active: true,
    is_imported: true,
    is_edited: false,
    is_deleted: false,
  },
  {
    medicine_id: "B10-MED-05630",
    brand_name: "Omepraz 20 Capsule",
    types: "Capsule",
    drug_composition: "Omeprazole (20 mg)",
    strength: "20 mg",
    component_in_pack: "Single Active Ingredient",
    dosage_form: "Hard Gelatin Capsule",
    ethical_generic_classification: "Generic",
    prescription_requirement: "OTC",
    pack_size: "10 capsules",
    pack_unit: "1 strip",
    mrp_inr: 45.0,
    manufacturer: "Dr. Reddy's Laboratories Ltd",
    marketing_company: "Dr. Reddy's Laboratories Ltd",
    therapeutic_class: "Gastrointestinal / PPI",
    listing_status: "Active",
    source_url: "https://www.1mg.com/drugs/omepraz-20-capsule",
    image_link: null,
    company_name: "Dr. Reddy's Laboratories Ltd",
    is_active: true,
    is_imported: true,
    is_edited: false,
    is_deleted: false,
  },
  {
    medicine_id: "B10-MED-05631",
    brand_name: "Pantosec 40 Tablet",
    types: "Tablet",
    drug_composition: "Pantoprazole (40 mg)",
    strength: "40 mg",
    component_in_pack: "Single Active Ingredient",
    dosage_form: "Film Coated Tablet",
    ethical_generic_classification: "Ethical / Branded",
    prescription_requirement: "Rx",
    pack_size: "10 tablets",
    pack_unit: "1 strip",
    mrp_inr: 148.0,
    manufacturer: "Mankind Pharma Ltd",
    marketing_company: "Mankind Pharma Ltd",
    therapeutic_class: "Gastrointestinal / Antacid",
    listing_status: "Active",
    source_url: "https://www.1mg.com/drugs/pantosec-40-tablet",
    image_link: "https://onemg.gumlet.io/image/upload/b10_05631.jpg",
    company_name: "Mankind Pharma Ltd",
    is_active: true,
    is_imported: true,
    is_edited: false,
    is_deleted: false,
  },
];

const LOCAL_STORAGE_KEY = "rsp_global_medicine_catalogue_v2";

export function getLocalCatalogueCache(): CatalogueMedicine[] {
  if (typeof window === "undefined") return INITIAL_CATALOGUE_SEEDS;
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) {
      // Do NOT preload or write to localStorage on normal startup
      return INITIAL_CATALOGUE_SEEDS;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : INITIAL_CATALOGUE_SEEDS;
  } catch (err) {
    console.warn("[catalogue] LocalStorage read failed, using seeds:", err);
    return INITIAL_CATALOGUE_SEEDS;
  }
}

export function setLocalCatalogueCache(medicines: CatalogueMedicine[]): void {
  if (typeof window === "undefined") return;
  try {
    if (medicines.length > 500) {
      console.warn("[catalogue] Skipping localStorage write for large catalogue payload");
      return;
    }
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(medicines));
  } catch (err) {
    console.warn("[catalogue] LocalStorage write failed:", err);
  }
}

// ── 1. Fetch Metrics ─────────────────────────────────────────────────────────

export async function fetchCatalogueMetrics(): Promise<CatalogueMetrics> {
  try {
    // Prefer single-pass SQL aggregate RPC (1 pass vs 5 parallel count scans at 1M+ rows)
    const { data: rpcData, error: rpcErr } = await supabase.rpc("fn_get_catalogue_metrics");
    if (!rpcErr && rpcData && (rpcData as any).success) {
      return {
        total: Number((rpcData as any).total) || 0,
        active: Number((rpcData as any).active) || 0,
        imported: Number((rpcData as any).imported) || 0,
        edited: Number((rpcData as any).edited) || 0,
        deleted: Number((rpcData as any).deleted) || 0,
      };
    }

    const { count: totalCount, error: totalErr } = await supabase
      .from("medicine_catalogue")
      .select("medicine_id", { count: "planned", head: true });

    if (!totalErr && totalCount !== null) {
      return {
        total: totalCount || 0,
        active: totalCount || 0,
        imported: 0,
        edited: 0,
        deleted: 0,
      };
    }
  } catch (err) {
    console.warn("[catalogue] fetchCatalogueMetrics DB query failed, using local cache:", err);
  }

  // Local fallback metrics
  const local = getLocalCatalogueCache();
  return {
    total: local.length,
    active: local.filter((m) => m.is_active && !m.is_deleted).length,
    imported: local.filter((m) => m.is_imported).length,
    edited: local.filter((m) => m.is_edited).length,
    deleted: local.filter((m) => m.is_deleted).length,
  };
}

// ── 2. Query Catalogue with Search, Filters, and Pagination ───────────────────

const CATALOGUE_ADMIN_LIST_SELECT = `${CATALOGUE_SEARCH_SELECT},source_url,is_active,is_deleted`;

export async function fetchCatalogueMedicines(
  params: CatalogueFilterParams
): Promise<{ medicines: CatalogueMedicine[]; totalCount: number; error: string | null }> {
  const page = Math.max(1, params.page || 1);
  const pageSize = Math.max(10, Math.min(200, params.pageSize || 50));
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  try {
    let query = supabase
      .from("medicine_catalogue")
      .select(CATALOGUE_ADMIN_LIST_SELECT, { count: "planned" });

    // Filter deleted records by default unless requested
    if (!params.showDeleted) {
      query = query.eq("is_deleted", false);
    }

    // Full search filter across 18-column fields (Company Name removed from search)
    if (params.search && params.search.trim()) {
      const s = params.search.trim();
      query = query.or(
        `medicine_id.ilike.%${s}%,brand_name.ilike.%${s}%,drug_composition.ilike.%${s}%,strength.ilike.%${s}%,dosage_form.ilike.%${s}%,manufacturer.ilike.%${s}%,marketing_company.ilike.%${s}%,therapeutic_class.ilike.%${s}%`
      );
    }

    // Granular Dropdown Filters
    if (params.types && params.types !== "all") {
      query = query.ilike("types", `%${params.types}%`);
    }
    if (params.dosage_form && params.dosage_form !== "all") {
      query = query.ilike("dosage_form", `%${params.dosage_form}%`);
    }
    if (params.ethical_generic_classification && params.ethical_generic_classification !== "all") {
      query = query.ilike("ethical_generic_classification", `%${params.ethical_generic_classification}%`);
    }
    if (params.prescription_requirement && params.prescription_requirement !== "all") {
      query = query.ilike("prescription_requirement", `%${params.prescription_requirement}%`);
    }
    if (params.manufacturer && params.manufacturer !== "all") {
      query = query.ilike("manufacturer", `%${params.manufacturer}%`);
    }
    if (params.strength && params.strength !== "all") {
      query = query.ilike("strength", `%${params.strength}%`);
    }
    if (params.component_in_pack && params.component_in_pack !== "all") {
      query = query.ilike("component_in_pack", `%${params.component_in_pack}%`);
    }
    if (params.pack_size && params.pack_size !== "all") {
      query = query.ilike("pack_size", `%${params.pack_size}%`);
    }
    if (params.pack_unit && params.pack_unit !== "all") {
      query = query.ilike("pack_unit", `%${params.pack_unit}%`);
    }
    if (params.mrp_min !== undefined) {
      query = query.gte("mrp_inr", params.mrp_min);
    }
    if (params.mrp_max !== undefined) {
      query = query.lte("mrp_inr", params.mrp_max);
    }
    if (params.therapeutic_class && params.therapeutic_class !== "all") {
      query = query.ilike("therapeutic_class", `%${params.therapeutic_class}%`);
    }
    if (params.listing_status && params.listing_status !== "all") {
      query = query.ilike("listing_status", `%${params.listing_status}%`);
    }
    if (params.marketing_company && params.marketing_company !== "all") {
      query = query.ilike("marketing_company", `%${params.marketing_company}%`);
    }

    // Order and Range with optional AbortSignal cancellation
    query = query.order("created_at", { ascending: false }).range(from, to);
    if (params.signal && typeof (query as any).abortSignal === "function") {
      query = (query as any).abortSignal(params.signal);
    }

    const { data, count, error } = await query;

    if (!error && data) {
      return {
        medicines: data as unknown as CatalogueMedicine[],
        totalCount: count ?? data.length,
        error: null,
      };
    }
  } catch (err: any) {
    console.warn("[catalogue] fetchCatalogueMedicines remote query failed, fallback to local:", err);
  }

  // Local fallback filter implementation
  let local = getLocalCatalogueCache();
  if (!params.showDeleted) {
    local = local.filter((m) => !m.is_deleted);
  }

  if (params.search && params.search.trim()) {
    const s = params.search.toLowerCase().trim();
    local = local.filter(
      (m) =>
        m.medicine_id.toLowerCase().includes(s) ||
        m.brand_name.toLowerCase().includes(s) ||
        (m.drug_composition && m.drug_composition.toLowerCase().includes(s)) ||
        (m.strength && m.strength.toLowerCase().includes(s)) ||
        (m.dosage_form && m.dosage_form.toLowerCase().includes(s)) ||
        (m.manufacturer && m.manufacturer.toLowerCase().includes(s)) ||
        (m.marketing_company && m.marketing_company.toLowerCase().includes(s)) ||
        (m.therapeutic_class && m.therapeutic_class.toLowerCase().includes(s))
    );
  }

  if (params.types && params.types !== "all") {
    local = local.filter((m) => m.types?.toLowerCase().includes(params.types!.toLowerCase()));
  }
  if (params.dosage_form && params.dosage_form !== "all") {
    local = local.filter((m) => m.dosage_form?.toLowerCase().includes(params.dosage_form!.toLowerCase()));
  }
  if (params.ethical_generic_classification && params.ethical_generic_classification !== "all") {
    local = local.filter((m) =>
      m.ethical_generic_classification?.toLowerCase().includes(params.ethical_generic_classification!.toLowerCase())
    );
  }
  if (params.prescription_requirement && params.prescription_requirement !== "all") {
    local = local.filter((m) =>
      m.prescription_requirement?.toLowerCase().includes(params.prescription_requirement!.toLowerCase())
    );
  }
  if (params.manufacturer && params.manufacturer !== "all") {
    local = local.filter((m) => m.manufacturer?.toLowerCase().includes(params.manufacturer!.toLowerCase()));
  }
  if (params.strength && params.strength !== "all") {
    local = local.filter((m) => m.strength?.toLowerCase().includes(params.strength!.toLowerCase()));
  }
  if (params.component_in_pack && params.component_in_pack !== "all") {
    local = local.filter((m) => m.component_in_pack?.toLowerCase().includes(params.component_in_pack!.toLowerCase()));
  }
  if (params.pack_size && params.pack_size !== "all") {
    local = local.filter((m) => m.pack_size?.toLowerCase().includes(params.pack_size!.toLowerCase()));
  }
  if (params.pack_unit && params.pack_unit !== "all") {
    local = local.filter((m) => m.pack_unit?.toLowerCase().includes(params.pack_unit!.toLowerCase()));
  }
  if (params.mrp_min !== undefined) {
    local = local.filter((m) => (m.mrp_inr || 0) >= params.mrp_min!);
  }
  if (params.mrp_max !== undefined) {
    local = local.filter((m) => (m.mrp_inr || 0) <= params.mrp_max!);
  }
  if (params.therapeutic_class && params.therapeutic_class !== "all") {
    local = local.filter((m) => m.therapeutic_class?.toLowerCase().includes(params.therapeutic_class!.toLowerCase()));
  }
  if (params.listing_status && params.listing_status !== "all") {
    local = local.filter((m) => m.listing_status?.toLowerCase().includes(params.listing_status!.toLowerCase()));
  }
  if (params.marketing_company && params.marketing_company !== "all") {
    local = local.filter((m) => m.marketing_company?.toLowerCase().includes(params.marketing_company!.toLowerCase()));
  }

  const totalCount = local.length;
  const paginated = local.slice(from, to + 1);

  return { medicines: paginated, totalCount, error: null };
}

// ── 3. Add, Edit, Delete Record APIs ──────────────────────────────────────────

export async function createCatalogueMedicine(
  entry: Omit<CatalogueMedicine, "created_at" | "updated_at">
): Promise<{ success: boolean; data?: CatalogueMedicine; error: string | null }> {
  const cleanId = entry.medicine_id?.trim();
  if (!cleanId) return { success: false, error: "Medicine ID is required." };
  if (!entry.brand_name?.trim()) return { success: false, error: "Brand Name is required." };

  const now = new Date().toISOString();
  const legacyCompany = entry.marketing_company?.trim() || entry.manufacturer?.trim() || entry.brand_name.trim();

  const payload: CatalogueMedicine = {
    medicine_id: cleanId,
    brand_name: entry.brand_name.trim(),
    types: entry.types?.trim() || null,
    drug_composition: entry.drug_composition?.trim() || null,
    strength: entry.strength?.trim() || null,
    component_in_pack: entry.component_in_pack?.trim() || null,
    dosage_form: entry.dosage_form?.trim() || null,
    ethical_generic_classification: entry.ethical_generic_classification?.trim() || "Ethical",
    prescription_requirement: entry.prescription_requirement?.trim() || null,
    pack_size: entry.pack_size?.trim() || null,
    pack_unit: entry.pack_unit?.trim() || null,
    mrp_inr: entry.mrp_inr !== undefined && entry.mrp_inr !== null ? Math.max(0, Number(entry.mrp_inr)) : null,
    manufacturer: entry.manufacturer?.trim() || null,
    marketing_company: entry.marketing_company?.trim() || null,
    therapeutic_class: entry.therapeutic_class?.trim() || null,
    listing_status: entry.listing_status?.trim() || "Active",
    source_url: entry.source_url?.trim() || null,
    image_link: entry.image_link?.trim() || null,
    company_name: legacyCompany,
    is_active: entry.is_active ?? true,
    is_imported: entry.is_imported ?? false,
    is_edited: false,
    is_deleted: false,
    created_at: now,
    updated_at: now,
  };

  try {
    const { data, error } = await supabase
      .from("medicine_catalogue")
      .insert(payload)
      .select()
      .single();

    if (!error && data) {
      clearCatalogueSearchCache();
      return { success: true, data: data as CatalogueMedicine, error: null };
    }
    if (error) {
      return { success: false, error: error.message };
    }
  } catch (err: any) {
    console.warn("[catalogue] createCatalogueMedicine remote failed, saving to local cache:", err);
  }

  // Local fallback
  const local = getLocalCatalogueCache();
  if (local.some((m) => m.medicine_id.toLowerCase() === cleanId.toLowerCase())) {
    return { success: false, error: `Medicine ID "${cleanId}" already exists.` };
  }
  const updated = [payload, ...local];
  setLocalCatalogueCache(updated);
  return { success: true, data: payload, error: null };
}

export async function updateCatalogueMedicine(
  medicineId: string,
  patch: Partial<CatalogueMedicine>
): Promise<{ success: boolean; data?: CatalogueMedicine; error: string | null }> {
  const cleanId = medicineId?.trim();
  if (!cleanId) return { success: false, error: "Medicine ID is required." };

  const now = new Date().toISOString();
  const updatePayload: Record<string, any> = {
    ...patch,
    is_edited: true,
    updated_at: now,
  };

  if (patch.mrp_inr !== undefined && patch.mrp_inr !== null) {
    updatePayload.mrp_inr = Math.max(0, Number(patch.mrp_inr));
  }
  if (!updatePayload.company_name) {
    updatePayload.company_name = patch.marketing_company || patch.manufacturer || patch.brand_name || undefined;
  }

  try {
    const { data, error } = await supabase
      .from("medicine_catalogue")
      .update(updatePayload)
      .eq("medicine_id", cleanId)
      .select()
      .single();

    if (!error && data) {
      clearCatalogueSearchCache();
      return { success: true, data: data as CatalogueMedicine, error: null };
    }
    if (error) {
      return { success: false, error: error.message };
    }
  } catch (err: any) {
    console.warn("[catalogue] updateCatalogueMedicine remote failed, updating local:", err);
  }

  // Local fallback
  const local = getLocalCatalogueCache();
  const idx = local.findIndex((m) => m.medicine_id.toLowerCase() === cleanId.toLowerCase());
  if (idx < 0) {
    return { success: false, error: "Medicine record not found in catalogue." };
  }
  const updatedRecord = { ...local[idx], ...updatePayload };
  local[idx] = updatedRecord;
  setLocalCatalogueCache(local);
  return { success: true, data: updatedRecord, error: null };
}

export async function deleteCatalogueMedicine(
  medicineId: string,
  options?: { permanent?: boolean }
): Promise<{ success: boolean; error: string | null }> {
  const cleanId = medicineId?.trim();
  if (!cleanId) return { success: false, error: "Medicine ID is required." };

  try {
    if (options?.permanent) {
      const { error } = await supabase.from("medicine_catalogue").delete().eq("medicine_id", cleanId);
      if (error) return { success: false, error: error.message };
    } else {
      const { error } = await supabase
        .from("medicine_catalogue")
        .update({ is_deleted: true, is_active: false, updated_at: new Date().toISOString() })
        .eq("medicine_id", cleanId);
      if (error) return { success: false, error: error.message };
    }
    clearCatalogueSearchCache();
    return { success: true, error: null };
  } catch (err: any) {
    console.warn("[catalogue] deleteCatalogueMedicine remote failed, updating local:", err);
  }

  // Local fallback
  const local = getLocalCatalogueCache();
  let updated: CatalogueMedicine[];
  if (options?.permanent) {
    updated = local.filter((m) => m.medicine_id.toLowerCase() !== cleanId.toLowerCase());
  } else {
    updated = local.map((m) =>
      m.medicine_id.toLowerCase() === cleanId.toLowerCase()
        ? { ...m, is_deleted: true, is_active: false, updated_at: new Date().toISOString() }
        : m
    );
  }
  setLocalCatalogueCache(updated);
  return { success: true, error: null };
}

// ── 4. Batch Import with Chunking (1 Lakh+ Scale) ──────────────────────────────

export interface BulkImportProgress {
  processed: number;
  total: number;
  imported: number;
  updated: number;
  failed: number;
  currentBatch: number;
  totalBatches: number;
}

export async function bulkUpsertCatalogueMedicines(
  records: CatalogueMedicine[],
  options: {
    batchSize?: number;
    concurrency?: number;
    onConflict?: "skip" | "update";
    onProgress?: (p: BulkImportProgress) => void;
  } = {}
): Promise<{ success: boolean; imported: number; updated: number; failed: number; errors: string[] }> {
  const batchSize = Math.max(50, Math.min(1000, options.batchSize || 500));
  const concurrency = Math.max(1, Math.min(4, options.concurrency || 2));
  const total = records.length;
  const totalBatches = Math.ceil(total / batchSize);

  let imported = 0;
  let updated = 0;
  let failed = 0;
  let processed = 0;
  const errors: string[] = [];

  const now = new Date().toISOString();
  const batchId = "BATCH-" + Date.now();
  let nextBatchIdx = 0;
  let rpcUpsertUnavailable = false;

  async function processOneBatch(b: number) {
    const chunk = records.slice(b * batchSize, (b + 1) * batchSize).map((r) => ({
      ...r,
      company_name: r.company_name || r.marketing_company || r.manufacturer || r.brand_name || "N/A",
      is_imported: true,
      import_batch_id: batchId,
      created_at: r.created_at || now,
      updated_at: now,
    }));

    try {
      let ok = false;

      if (!rpcUpsertUnavailable) {
        const { data: rpcData, error: rpcErr } = await supabase.rpc(
          "fn_bulk_upsert_medicine_catalogue",
          {
            p_records: chunk,
            p_on_conflict: options.onConflict === "skip" ? "skip" : "update",
            p_batch_id: batchId,
          }
        );

        if (!rpcErr && (rpcData as any)?.success) {
          imported += Number((rpcData as any).processed) || chunk.length;
          ok = true;
        } else if (rpcErr && (rpcErr.code === "PGRST202" || rpcErr.message?.includes("does not exist"))) {
          rpcUpsertUnavailable = true;
        } else if (rpcErr) {
          failed += chunk.length;
          errors.push(`Batch ${b + 1}/${totalBatches}: ${rpcErr.message}`);
          ok = true; // handled error without re-trying same SQL failure
        }
      }

      if (!ok) {
        const { error } = await supabase
          .from("medicine_catalogue")
          .upsert(chunk, {
            onConflict: "medicine_id",
            ignoreDuplicates: options.onConflict === "skip",
          });

        if (error) {
          failed += chunk.length;
          errors.push(`Batch ${b + 1}/${totalBatches}: ${error.message}`);
        } else {
          imported += chunk.length;
        }
      }
    } catch (err: any) {
      failed += chunk.length;
      errors.push(`Batch ${b + 1}/${totalBatches}: ${err?.message || String(err)}`);
    }

    processed = Math.min(total, processed + chunk.length);
    if (options.onProgress) {
      options.onProgress({
        processed,
        total,
        imported,
        updated,
        failed,
        currentBatch: Math.min(totalBatches, nextBatchIdx),
        totalBatches,
      });
    }
  }

  async function worker() {
    while (nextBatchIdx < totalBatches) {
      const idx = nextBatchIdx++;
      await processOneBatch(idx);
      // Cooperative yield so concurrent live searches stay snappy
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, totalBatches)) }, () => worker()));

  clearCatalogueSearchCache();

  // Preserve small offline test/sandbox cache ONLY (never write >250 row Excel batches to localStorage)
  if (records.length <= 250) {
    const local = getLocalCatalogueCache();
    if (local.length + records.length <= 500) {
      const map = new Map<string, CatalogueMedicine>();
      local.forEach((m) => map.set(m.medicine_id.toLowerCase(), m));
      records.forEach((r) => map.set(r.medicine_id.toLowerCase(), r));
      setLocalCatalogueCache(Array.from(map.values()));
    }
  }

  return {
    success: failed === 0,
    imported,
    updated,
    failed,
    errors,
  };
}

// ── 5. Reset Catalogue RPC ───────────────────────────────────────────────────

export async function resetMedicineCatalogue(
  confirmationPhrase: string
): Promise<{ success: boolean; deleted_count: number; error?: string }> {
  try {
    const { data, error } = await supabase.rpc("fn_reset_medicine_catalogue", {
      p_confirmation_phrase: confirmationPhrase,
    });
    if (error) {
      return { success: false, deleted_count: 0, error: error.message };
    }
    if (data && !data.success) {
      return {
        success: false,
        deleted_count: 0,
        error: data.error || "Failed to reset medicine catalogue.",
      };
    }
    if (data && data.success) {
      clearCatalogueSearchCache();
      setLocalCatalogueCache([]);
      return { success: true, deleted_count: Number(data.deleted_count) || 0 };
    }
    return { success: false, deleted_count: 0, error: "Unexpected response from server." };
  } catch (err: any) {
    return { success: false, deleted_count: 0, error: err?.message || String(err) };
  }
}

// ── 6. Dynamic Filter Options (18-Column Attributes) ─────────────────────────

export interface DynamicCatalogueFilterOptions {
  types: string[];
  dosage_forms: string[];
  classifications: string[];
  prescription_requirements: string[];
  manufacturers: string[];
  strengths: string[];
  components_in_pack: string[];
  pack_sizes: string[];
  pack_units: string[];
  therapeutic_classes: string[];
  listing_statuses: string[];
  marketing_companies: string[];
}

export async function fetchCatalogueFilterOptions(): Promise<DynamicCatalogueFilterOptions> {
  try {
    const { data, error } = await supabase.rpc("fn_get_catalogue_filter_options");
    if (!error && data && typeof data === "object") {
      return {
        types: Array.isArray(data.types) ? data.types : [],
        dosage_forms: Array.isArray(data.dosage_forms) ? data.dosage_forms : [],
        classifications: Array.isArray(data.classifications) ? data.classifications : [],
        prescription_requirements: Array.isArray(data.prescription_requirements) ? data.prescription_requirements : [],
        manufacturers: Array.isArray(data.manufacturers) ? data.manufacturers : [],
        strengths: Array.isArray(data.strengths) ? data.strengths : [],
        components_in_pack: Array.isArray(data.components_in_pack) ? data.components_in_pack : [],
        pack_sizes: Array.isArray(data.pack_sizes) ? data.pack_sizes : [],
        pack_units: Array.isArray(data.pack_units) ? data.pack_units : [],
        therapeutic_classes: Array.isArray(data.therapeutic_classes) ? data.therapeutic_classes : [],
        listing_statuses: Array.isArray(data.listing_statuses) ? data.listing_statuses : [],
        marketing_companies: Array.isArray(data.marketing_companies) ? data.marketing_companies : [],
      };
    }
  } catch (err) {
    console.warn("[catalogue] fetchCatalogueFilterOptions remote failed, building from local:", err);
  }

  // Local fallback aggregation
  const local = getLocalCatalogueCache();
  const getDistinct = (getter: (m: CatalogueMedicine) => string | undefined | null) => {
    const s = new Set<string>();
    local.forEach((m) => {
      const v = getter(m);
      if (v && v.trim()) s.add(v.trim());
    });
    return Array.from(s).sort();
  };

  return {
    types: getDistinct((m) => m.types),
    dosage_forms: getDistinct((m) => m.dosage_form),
    classifications: getDistinct((m) => m.ethical_generic_classification),
    prescription_requirements: getDistinct((m) => m.prescription_requirement),
    manufacturers: getDistinct((m) => m.manufacturer),
    strengths: getDistinct((m) => m.strength),
    components_in_pack: getDistinct((m) => m.component_in_pack),
    pack_sizes: getDistinct((m) => m.pack_size),
    pack_units: getDistinct((m) => m.pack_unit),
    therapeutic_classes: getDistinct((m) => m.therapeutic_class),
    listing_statuses: getDistinct((m) => m.listing_status),
    marketing_companies: getDistinct((m) => m.marketing_company),
  };
}

// ── 7. Medicine Search & Variants API ────────────────────────────────────────

export async function searchCatalogueMedicines(
  query: string,
  limit = DEFAULT_SEARCH_LIMIT,
  offset = 0,
  signal?: AbortSignal
): Promise<CatalogueMedicine[]> {
  const q = query?.trim();
  if (!q) return [];

  const res = await searchCataloguePaginated({
    query: q,
    limit,
    offset,
    signal,
    offlineFallbackPool: undefined,
  });

  if (res.items.length > 0 || res.source === "rpc_paginated" || res.source === "rpc_legacy") {
    return res.items;
  }

  // Only consult tiny offline fallback pool if remote database itself returned nothing cleanly
  const offlineRes = await searchCataloguePaginated({
    query: q,
    limit,
    offset,
    signal,
    offlineFallbackPool: getLocalCatalogueCache(),
  });
  return offlineRes.items;
}

export async function fetchMedicineVariants(brandName: string): Promise<CatalogueMedicine[]> {
  const b = brandName?.trim();
  if (!b) return [];

  const localProvider = getLocalCatalogueProvider();
  if (localProvider?.isReady() && typeof localProvider.getVariants === "function") {
    try {
      const localVars = await localProvider.getVariants(b, 50);
      if (localVars.length > 0) return localVars;
    } catch {}
  }

  try {
    const { data: rpcVars, error: rpcErr } = await supabase.rpc("fn_get_catalogue_variants", {
      p_brand_name: b,
      p_limit: 50,
    });
    if (!rpcErr && Array.isArray(rpcVars)) {
      return rpcVars as CatalogueMedicine[];
    }

    const { data, error } = await supabase
      .from("medicine_catalogue")
      .select(`${CATALOGUE_SEARCH_SELECT},source_url`)
      .eq("is_deleted", false)
      .ilike("brand_name", b)
      .limit(50);

    if (!error && data) {
      return data as unknown as CatalogueMedicine[];
    }
  } catch (err) {
    console.warn("[catalogue] fetchMedicineVariants remote failed, using local:", err);
  }

  const local = getLocalCatalogueCache().filter((m) => !m.is_deleted);
  const lower = b.toLowerCase();
  return local.filter((m) => m.brand_name.toLowerCase() === lower);
}
