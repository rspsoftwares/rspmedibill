import React, { useState, useEffect, useRef } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Search,
  Pill,
  ExternalLink,
  Image as ImageIcon,
  CheckCircle2,
  AlertCircle,
  Building2,
  Package,
  Layers,
  Sparkles,
  PlusCircle,
  Loader2,
  RotateCcw,
  Boxes,
} from "lucide-react";
import {
  fetchMedicineVariants,
  type CatalogueMedicine,
} from "@/lib/catalogue-supabase";
import {
  DEFAULT_SEARCH_LIMIT,
  SEARCH_DEBOUNCE_MS,
  searchCataloguePaginated,
} from "@/lib/catalogue-search-engine";
import { getUser } from "@/lib/auth";
import { CatalogueSyncStatusCard } from "@/components/catalogue/CatalogueSyncStatusCard";
import { toast } from "sonner";

interface MedicineSearchEngineProps {
  isSuperAdmin?: boolean;
  onAddToShopInventory?: (medicine: CatalogueMedicine) => void;
}

export function MedicineSearchEngine({
  isSuperAdmin = false,
  onAddToShopInventory,
}: MedicineSearchEngineProps) {
  const [searchTerm, setSearchTerm] = useState("");
  const [suggestions, setSuggestions] = useState<CatalogueMedicine[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchMeta, setSearchMeta] = useState<{ elapsedMs: number; fromCache: boolean } | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);

  // Selected Medicine & Matching Variants
  const [selectedMedicine, setSelectedMedicine] = useState<CatalogueMedicine | null>(null);
  const [variants, setVariants] = useState<CatalogueMedicine[]>([]);
  const [loadingVariants, setLoadingVariants] = useState(false);

  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const searchSeqRef = useRef(0);
  const abortCtrlRef = useRef<AbortController | null>(null);
  const suppressNextFetchRef = useRef(false);
  const currentUser = getUser();

  // Debounced Server-Side Search Suggestions (300ms + AbortController cancellation + max 20 initial hits)
  useEffect(() => {
    const clean = searchTerm.trim();
    if (!clean) {
      abortCtrlRef.current?.abort();
      setSuggestions([]);
      setHasMore(false);
      setOffset(0);
      setSearchMeta(null);
      setShowDropdown(false);
      setIsSearching(false);
      return;
    }

    if (suppressNextFetchRef.current) {
      suppressNextFetchRef.current = false;
      return;
    }

    const requestSeq = ++searchSeqRef.current;
    abortCtrlRef.current?.abort();
    const controller = new AbortController();
    abortCtrlRef.current = controller;
    setIsSearching(true);

    const timer = setTimeout(async () => {
      try {
        const res = await searchCataloguePaginated({
          query: clean,
          limit: DEFAULT_SEARCH_LIMIT,
          offset: 0,
          signal: controller.signal,
        });
        if (searchSeqRef.current !== requestSeq || controller.signal.aborted) return;
        setSuggestions(res.items);
        setHasMore(res.hasMore);
        setOffset(res.items.length);
        setSearchMeta({ elapsedMs: res.elapsedMs, fromCache: res.fromCache });
        setShowDropdown(true);
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          console.error("Search suggestions error:", err);
        }
      } finally {
        if (searchSeqRef.current === requestSeq) {
          setIsSearching(false);
        }
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchTerm]);

  const handleLoadMoreSuggestions = async () => {
    const clean = searchTerm.trim();
    if (!clean || loadingMore || !hasMore) return;

    const requestSeq = searchSeqRef.current;
    setLoadingMore(true);
    try {
      const res = await searchCataloguePaginated({
        query: clean,
        limit: DEFAULT_SEARCH_LIMIT,
        offset,
      });
      if (searchSeqRef.current !== requestSeq) return;
      setSuggestions((prev) => {
        const seen = new Set(prev.map((p) => p.medicine_id));
        const merged = [...prev];
        for (const item of res.items) {
          if (!seen.has(item.medicine_id)) {
            seen.add(item.medicine_id);
            merged.push(item);
          }
        }
        return merged;
      });
      setHasMore(res.hasMore);
      setOffset((prev) => prev + res.items.length);
    } catch (err) {
      console.error("Load more suggestions error:", err);
    } finally {
      setLoadingMore(false);
    }
  };

  // Click outside to close suggestion dropdown
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(e.target as Node)
      ) {
        setShowDropdown(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Handle selecting a medicine from suggestions
  const handleSelectMedicine = async (med: CatalogueMedicine) => {
    suppressNextFetchRef.current = true;
    abortCtrlRef.current?.abort();
    setSelectedMedicine(med);
    setShowDropdown(false);
    setSearchTerm(med.brand_name);

    // Fetch all variants sharing the same brand name
    setLoadingVariants(true);
    try {
      const vars = await fetchMedicineVariants(med.brand_name);
      setVariants(vars);
    } catch (err) {
      console.error("Error loading variants:", err);
      setVariants([med]);
    } finally {
      setLoadingVariants(false);
    }
  };

  const handleClear = () => {
    abortCtrlRef.current?.abort();
    setSearchTerm("");
    setSelectedMedicine(null);
    setVariants([]);
    setSuggestions([]);
    setHasMore(false);
    setOffset(0);
    setSearchMeta(null);
    setShowDropdown(false);
  };

  return (
    <div className="space-y-5 select-none pb-12 max-w-5xl mx-auto">
      {/* ── Page Header ────────────────────────────────────────────────────── */}
      <div className="text-center space-y-1.5 pt-2">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-50 border border-blue-200 text-blue-700 text-xs font-semibold">
          <Sparkles className="h-3.5 w-3.5" />
          Central Reference Database
        </div>
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
          Global Medicine Search Engine
        </h1>
        <p className="text-xs sm:text-sm text-muted-foreground max-w-xl mx-auto">
          Instant pharmaceutical intelligence. Look up medicines by brand name, salt composition, formulation, or manufacturer across the master repository.
        </p>
      </div>

      {/* ── Local Offline Sync Status Banner ─────────────────────────────────── */}
      <CatalogueSyncStatusCard compact className="max-w-2xl mx-auto" />

      {/* ── Large Search Input Box ──────────────────────────────────────────── */}
      <div ref={searchContainerRef} className="relative max-w-2xl mx-auto">
        <div className="relative flex items-center">
          <Search className="h-5 w-5 absolute left-4 text-slate-400 pointer-events-none" />
          <Input
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            onFocus={() => {
              if (suggestions.length > 0) setShowDropdown(true);
            }}
            placeholder="Search medicine by name, brand, composition, manufacturer..."
            className="h-12 pl-12 pr-24 text-sm bg-white border-2 border-slate-300 focus:border-[#1E60F2] rounded-xl shadow-sm transition-all"
          />

          <div className="absolute right-3 flex items-center gap-1.5">
            {isSearching && (
              <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
            )}
            {searchTerm && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleClear}
                className="h-7 px-2 text-xs text-slate-500 hover:text-slate-800"
              >
                Clear
              </Button>
            )}
          </div>
        </div>

        {/* Suggestion Dropdown */}
        {showDropdown && suggestions.length > 0 && (
          <div className="absolute top-full left-0 right-0 mt-1.5 bg-white border border-slate-200/90 rounded-xl shadow-xl z-50 overflow-hidden divide-y divide-slate-100 max-h-[360px] overflow-y-auto">
            {suggestions.map((item) => (
              <div
                key={item.medicine_id}
                onClick={() => handleSelectMedicine(item)}
                className="p-3 hover:bg-blue-50/70 cursor-pointer transition-colors flex items-start justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-slate-900 text-xs sm:text-sm">
                      {item.brand_name}
                    </span>
                    {item.strength && (
                      <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-blue-100 text-blue-700">
                        {item.strength}
                      </span>
                    )}
                    {item.dosage_form && (
                      <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                        {item.dosage_form}
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-slate-600 mt-0.5 truncate">
                    <strong className="font-semibold text-slate-700">Salt:</strong>{" "}
                    {item.drug_composition || "Not specified"}
                  </p>

                  <p className="text-[11px] text-muted-foreground truncate">
                    {item.marketing_company || item.manufacturer || "Catalogue Reference"} {item.mrp_inr != null && `· ₹${item.mrp_inr.toFixed(2)}`}
                  </p>
                </div>

                <Badge
                  variant="outline"
                  className="shrink-0 text-[10px] font-mono border-blue-200 text-blue-700 bg-blue-50/50"
                >
                  {item.medicine_id}
                </Badge>
              </div>
            ))}
            {(hasMore || searchMeta) && (
              <div className="px-3 py-2 bg-slate-50 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span>
                  Showing {suggestions.length} result{suggestions.length === 1 ? "" : "s"}
                  {searchMeta ? ` · ${searchMeta.fromCache ? "Cached" : `${searchMeta.elapsedMs}ms`}` : ""}
                </span>
                {hasMore && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={loadingMore}
                    onClick={handleLoadMoreSuggestions}
                    className="h-7 px-2.5 text-[11px]"
                  >
                    {loadingMore ? "Loading..." : `Load Next ${DEFAULT_SEARCH_LIMIT}`}
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        {showDropdown && searchTerm.trim() && !isSearching && suggestions.length === 0 && (
          <div className="absolute top-full left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-xl z-50 p-6 text-center text-xs text-muted-foreground">
            No catalogue medicines match "{searchTerm}". Try another keyword or composition.
          </div>
        )}
      </div>

      {/* ── Selected Medicine Details View ──────────────────────────────────── */}
      {selectedMedicine ? (
        <div className="space-y-4 pt-2">
          {/* Matching Variants Selector (if > 1 variant exists) */}
          {variants.length > 1 && (
            <Card className="p-3 bg-blue-50/40 border border-blue-200/80 rounded-xl">
              <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
                <span className="text-xs font-bold text-blue-900 flex items-center gap-1.5">
                  <Layers className="h-4 w-4 text-blue-600" />
                  Available Formulations & Strengths ({variants.length} Variants)
                </span>
                <span className="text-[11px] text-blue-700">
                  Switch between packaging and dosage strengths
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {variants.map((v) => {
                  const isCurrent = v.medicine_id === selectedMedicine.medicine_id;
                  return (
                    <button
                      key={v.medicine_id}
                      onClick={() => setSelectedMedicine(v)}
                      className={`text-xs px-3 py-1.5 rounded-lg border font-medium transition-all ${isCurrent
                        ? "bg-blue-600 text-white border-blue-600 shadow-xs font-bold"
                        : "bg-white text-slate-700 border-slate-300 hover:border-blue-400 hover:bg-blue-50/50"
                        }`}
                    >
                      {v.strength || "Standard"} · {v.dosage_form || v.types || "Form"} ({v.pack_size || "Pack"} {v.pack_unit || ""})
                    </button>
                  );
                })}
              </div>
            </Card>
          )}

          {/* Medicine Detail Card */}
          <Card className="bg-white border border-slate-200/90 shadow-sm rounded-xl overflow-hidden">
            {/* Top Title Bar */}
            <div className="p-5 border-b border-slate-200 bg-gradient-to-r from-blue-50/70 to-slate-50 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-xl font-bold text-slate-900">
                    {selectedMedicine.brand_name}
                  </h2>
                  <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded bg-blue-100 text-blue-800 border border-blue-200">
                    {selectedMedicine.medicine_id}
                  </span>
                  {selectedMedicine.ethical_generic_classification && (
                    <Badge
                      className={`text-[11px] font-semibold ${selectedMedicine.ethical_generic_classification.toLowerCase().includes("generic")
                        ? "bg-amber-100 text-amber-800 hover:bg-amber-100"
                        : "bg-emerald-100 text-emerald-800 hover:bg-emerald-100"
                        }`}
                    >
                      {selectedMedicine.ethical_generic_classification}
                    </Badge>
                  )}
                </div>
                <div className="flex items-center gap-2 mt-1 flex-wrap">
                  <p className="text-xs text-muted-foreground">
                    Marketed by <strong className="text-slate-800">{selectedMedicine.marketing_company || selectedMedicine.manufacturer || "N/A"}</strong>
                  </p>
                  {selectedMedicine.mrp_inr != null && (
                    <Badge variant="outline" className="text-xs font-semibold text-emerald-700 bg-emerald-50 border-emerald-300">
                      MRP: ₹{selectedMedicine.mrp_inr.toFixed(2)}
                    </Badge>
                  )}
                  {selectedMedicine.prescription_requirement && (
                    <Badge variant="outline" className="text-[11px] font-medium text-amber-700 bg-amber-50 border-amber-300">
                      Rx: {selectedMedicine.prescription_requirement}
                    </Badge>
                  )}
                  {selectedMedicine.listing_status && (
                    <Badge variant="outline" className="text-[11px] font-medium text-slate-700 bg-slate-50 border-slate-300">
                      Status: {selectedMedicine.listing_status}
                    </Badge>
                  )}
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-2 flex-wrap">
                {!isSuperAdmin && onAddToShopInventory && (
                  <Button
                    onClick={() => {
                      onAddToShopInventory(selectedMedicine);
                      toast.success(`Opened inventory staging for ${selectedMedicine.brand_name}`);
                    }}
                    className="bg-[#08A66A] hover:bg-[#068e59] text-white text-xs font-semibold h-9 px-4 gap-1.5 shadow-xs"
                  >
                    <PlusCircle className="h-4 w-4" /> Add to Shop Inventory
                  </Button>
                )}
              </div>
            </div>

            {/* Grid Information */}
            <div className="p-5 grid grid-cols-1 md:grid-cols-12 gap-6">
              {/* Left Column: Image & URLs (4 cols) */}
              <div className="md:col-span-4 flex flex-col items-center justify-start text-center border-b md:border-b-0 md:border-r border-slate-100 pb-4 md:pb-0 md:pr-4">
                <div className="h-44 w-44 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center p-2 overflow-hidden mb-3">
                  {selectedMedicine.image_link ? (
                    <img
                      src={selectedMedicine.image_link}
                      alt={selectedMedicine.brand_name}
                      className="h-full w-full object-contain"
                      onError={(e) => {
                        (e.target as HTMLElement).style.display = "none";
                      }}
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center gap-1.5 text-slate-400">
                      <ImageIcon className="h-8 w-8" />
                      <span className="text-[11px]">No image provided</span>
                    </div>
                  )}
                </div>

                {/* Source Link */}
                {selectedMedicine.source_url ? (
                  <a
                    href={selectedMedicine.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-blue-600 hover:text-blue-800 font-semibold hover:underline"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> View Official Reference Link
                  </a>
                ) : (
                  <span className="text-[11px] text-slate-400">No reference URL attached</span>
                )}
              </div>

              {/* Right Column: Detailed Specification Attributes (8 cols) */}
              <div className="md:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
                    Drug Composition (Salt)
                  </span>
                  <span className="font-bold text-slate-900 text-sm block mt-0.5">
                    {selectedMedicine.drug_composition || "Not specified"}
                  </span>
                </div>

                <div>
                  <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
                    Strength / Potency
                  </span>
                  <span className="font-bold text-slate-900 text-sm block mt-0.5">
                    {selectedMedicine.strength || "-"}
                  </span>
                </div>

                <div>
                  <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
                    Component in Pack
                  </span>
                  <span className="font-semibold text-slate-800 block mt-0.5">
                    {selectedMedicine.component_in_pack || "-"}
                  </span>
                </div>

                <div>
                  <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
                    Dosage Form & Formulation
                  </span>
                  <span className="font-semibold text-slate-800 block mt-0.5">
                    {selectedMedicine.dosage_form || "-"}
                  </span>
                </div>

                <div>
                  <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
                    Type / Category
                  </span>
                  <span className="font-semibold text-slate-800 block mt-0.5">
                    {selectedMedicine.types || "-"}
                  </span>
                </div>

                <div>
                  <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
                    Classification
                  </span>
                  <span className="font-semibold text-slate-800 block mt-0.5">
                    {selectedMedicine.ethical_generic_classification || "-"}
                  </span>
                </div>

                <div>
                  <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
                    Prescription Requirement
                  </span>
                  <span className="font-semibold text-slate-800 block mt-0.5">
                    {selectedMedicine.prescription_requirement || "-"}
                  </span>
                </div>

                <div>
                  <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
                    Pack Size & Unit
                  </span>
                  <span className="font-semibold text-slate-800 block mt-0.5">
                    {selectedMedicine.pack_size || "-"} {selectedMedicine.pack_unit || ""}
                  </span>
                </div>

                <div>
                  <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
                    MRP (INR)
                  </span>
                  <span className="font-bold text-emerald-700 text-sm block mt-0.5">
                    {selectedMedicine.mrp_inr != null ? `₹${Number(selectedMedicine.mrp_inr).toFixed(2)}` : "-"}
                  </span>
                </div>

                <div>
                  <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
                    Therapeutic Class
                  </span>
                  <span className="font-semibold text-slate-800 block mt-0.5">
                    {selectedMedicine.therapeutic_class || "-"}
                  </span>
                </div>

                <div>
                  <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
                    Listing Status
                  </span>
                  <span className="font-semibold text-slate-800 block mt-0.5">
                    {selectedMedicine.listing_status || "-"}
                  </span>
                </div>

                <div>
                  <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
                    Manufacturer
                  </span>
                  <span className="font-semibold text-slate-800 block mt-0.5">
                    {selectedMedicine.manufacturer || "-"}
                  </span>
                </div>

                <div className="sm:col-span-2">
                  <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
                    Marketing Company
                  </span>
                  <span className="font-semibold text-slate-800 block mt-0.5">
                    {selectedMedicine.marketing_company || "-"}
                  </span>
                </div>
              </div>
            </div>
          </Card>
        </div>
      ) : (
        /* Empty Prompt State */
        <Card className="p-8 text-center bg-white border border-slate-200/80 rounded-xl shadow-xs">
          <div className="h-12 w-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto mb-3">
            <Pill className="h-6 w-6" />
          </div>
          <h3 className="text-sm font-bold text-slate-900">
            Search to Inspect Master Medicine Intelligence
          </h3>
          <p className="text-xs text-muted-foreground max-w-md mx-auto mt-1">
            Type any medicine brand or composition into the search box above. Select a suggestion to inspect formulation parameters, strength variants, and verified packaging units.
          </p>
        </Card>
      )}
    </div>
  );
}
