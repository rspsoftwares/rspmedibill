import React, { useState, useEffect, useRef, useMemo } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Search,
  Settings,
  Download,
  Boxes,
  AlertCircle,
  X,
  PackagePlus,
  Loader2,
  HelpCircle,
  Pencil,
  Trash2,
} from "lucide-react";
import { type CatalogueMedicine } from "@/lib/catalogue-supabase";
import {
  type ShopDataEntrySettings,
  DEFAULT_DATA_ENTRY_SETTINGS,
  fetchShopDataEntrySettings,
  searchCatalogueByBrandName,
  addOpeningStockMedicine,
  exportOpeningStockToExcel,
  type OpeningStockExportRow,
} from "@/lib/data-entry-supabase";
import { MedicineDataEntrySettingsModal } from "./MedicineDataEntrySettingsModal";
import { useStore, actions } from "@/lib/store";
import { useTenant } from "@/lib/tenant";
import { getUser } from "@/lib/auth";
import { parsePackInfo, isDosageFormKeyword } from "@/lib/medicine-units";
import type { Medicine } from "@/data/medicines";
import { filterSearchMedicines } from "@/lib/barcode-scanner";
import { toast } from "sonner";

/**
 * Highlights matching search query substrings within the medicine brand name.
 */
function highlightBrandMatch(brandName: string, query: string): React.ReactNode {
  const cleanQ = query.trim();
  if (!cleanQ) return brandName;

  const lowerBrand = brandName.toLowerCase();
  const lowerQ = cleanQ.toLowerCase();

  const idx = lowerBrand.indexOf(lowerQ);
  if (idx !== -1) {
    return (
      <>
        {brandName.slice(0, idx)}
        <span className="bg-amber-200 text-amber-950 font-black px-0.5 rounded-xs">
          {brandName.slice(idx, idx + cleanQ.length)}
        </span>
        {brandName.slice(idx + cleanQ.length)}
      </>
    );
  }

  // Check individual words for multi-token matching (e.g. "dolo 650")
  const tokens = lowerQ.split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    const tIdx = lowerBrand.indexOf(token);
    if (tIdx !== -1) {
      return (
        <>
          {brandName.slice(0, tIdx)}
          <span className="bg-amber-200 text-amber-950 font-black px-0.5 rounded-xs">
            {brandName.slice(tIdx, tIdx + token.length)}
          </span>
          {brandName.slice(tIdx + token.length)}
        </>
      );
    }
  }

  return brandName;
}

export function MedicineDataEntryView() {
  const tenant = useTenant();
  const tenantId = tenant?.id || "T721964";
  const currentUser = getUser();
  const storeMedicines = useStore((s) => s.medicines);

  // Settings State
  const [settings, setSettings] = useState<ShopDataEntrySettings>(DEFAULT_DATA_ENTRY_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Search State (Strictly by Brand Name)
  const [searchTerm, setSearchTerm] = useState("");
  const [suggestions, setSuggestions] = useState<CatalogueMedicine[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);

  // Selected Medicine & Batch Form State
  const [selectedMedicine, setSelectedMedicine] = useState<CatalogueMedicine | null>(null);

  // Editable Form Inputs
  const [batchNo, setBatchNo] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [purchaseRate, setPurchaseRate] = useState<string>("");
  const [mrp, setMrp] = useState<string>("");
  const [gstRate, setGstRate] = useState<number>(5);
  const [quantity, setQuantity] = useState<string>("");
  const [extraQty, setExtraQty] = useState<string>("0");
  const [hsnCode, setHsnCode] = useState<string>("");
  const [mfr, setMfr] = useState<string>("");
  const [medType, setMedType] = useState<string>("Tablet");
  const [medCategory, setMedCategory] = useState<string>("Branded");
  const [packSize, setPackSize] = useState<string>("10's");
  const [packUnit, setPackUnit] = useState<string>("Tabs");
  const [strengthVal, setStrengthVal] = useState<string>("");

  const [isSubmitting, setIsSubmitting] = useState(false);

  // Added Records in Current Session
  const [sessionAdded, setSessionAdded] = useState<Medicine[]>([]);

  // Filter state for Added Medicines Table
  const [tableSearch, setTableSearch] = useState("");
  const [filterMfr, setFilterMfr] = useState("all");
  const [filterCategory, setFilterCategory] = useState("all");
  const [filterExpiry, setFilterExpiry] = useState("all");

  // Inline Edit Modal State
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<Medicine | null>(null);
  const [editBatch, setEditBatch] = useState("");
  const [editExpiry, setEditExpiry] = useState("");
  const [editCost, setEditCost] = useState("");
  const [editMrp, setEditMrp] = useState("");
  const [editGst, setEditGst] = useState(5);
  const [editStock, setEditStock] = useState("");
  const [editExtraQty, setEditExtraQty] = useState("0");
  const [editHsn, setEditHsn] = useState("");
  const [isUpdating, setIsUpdating] = useState(false);

  // Delete Confirmation State
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState<Medicine | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Load Shop Data Entry Settings on Mount
  useEffect(() => {
    async function loadSettings() {
      const s = await fetchShopDataEntrySettings(tenantId);
      setSettings(s);
    }
    loadSettings();
  }, [tenantId]);

  // Debounced Search strictly by brand_name (280ms + AbortController cancellation)
  useEffect(() => {
    const clean = searchTerm.trim();
    if (!clean) {
      setSuggestions([]);
      setShowDropdown(false);
      setHighlightedIndex(-1);
      setIsSearching(false);
      return;
    }

    const controller = new AbortController();
    setIsSearching(true);

    const timer = setTimeout(async () => {
      try {
        const results = await searchCatalogueByBrandName(clean, 20, controller.signal);
        if (controller.signal.aborted) return;
        setSuggestions(results);
        setShowDropdown(true);
        setHighlightedIndex(-1);
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          console.error("Brand name search error:", err);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsSearching(false);
        }
      }
    }, 280);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchTerm]);

  // Click outside to dismiss suggestions dropdown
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
  const handleSelectMedicine = (med: CatalogueMedicine) => {
    setSelectedMedicine(med);
    setShowDropdown(false);
    setSearchTerm("");

    // Auto-populate medicine catalogue values
    setMrp(med.mrp_inr !== undefined && med.mrp_inr !== null ? String(med.mrp_inr) : "");
    setMfr(med.manufacturer || med.marketing_company || "");
    setMedType(med.types || med.dosage_form || "");
    const rawCat = (med.ethical_generic_classification || "").toLowerCase();
    setMedCategory(rawCat.includes("generic") ? "Generic" : rawCat.includes("local") ? "Local" : "Branded");
    const parsedCatPack = med.pack_size ? parsePackInfo(med.pack_size).packSize : undefined;
    setPackSize(parsedCatPack ? String(parsedCatPack) : "");
    const cleanCatUnit = (med.pack_unit || "").trim();
    setPackUnit(cleanCatUnit && !isDosageFormKeyword(cleanCatUnit) ? cleanCatUnit : (med.strength || ""));
    setStrengthVal(med.strength || "");

    // Focus on Batch Number input after selection
    setTimeout(() => {
      document.getElementById("input-batch")?.focus();
    }, 100);
  };

  // Clear selected medicine
  const handleClearSelected = () => {
    setSelectedMedicine(null);
    setBatchNo("");
    setExpiryDate("");
    setPurchaseRate("");
    setMrp("");
    setQuantity("");
    setExtraQty("0");
    setHsnCode("");
    setMfr("");
    setMedType("");
    setMedCategory("Branded");
    setPackSize("");
    setPackUnit("");
    setStrengthVal("");
  };

  // Keyboard Navigation in Search
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!showDropdown || suggestions.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev < suggestions.length - 1 ? prev + 1 : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev > 0 ? prev - 1 : suggestions.length - 1));
    } else if (e.key === "Enter" && highlightedIndex >= 0) {
      e.preventDefault();
      handleSelectMedicine(suggestions[highlightedIndex]);
    } else if (e.key === "Escape") {
      setShowDropdown(false);
    }
  };

  // Combined List: Show current session added items + store opening stock
  const displayMedicinesList = useMemo(() => {
    const seen = new Set<string>();
    const list: Medicine[] = [];

    sessionAdded.forEach((m) => {
      seen.add(m.id);
      list.push(m);
    });

    storeMedicines.forEach((m) => {
      if (!seen.has(m.id)) {
        list.push(m);
        seen.add(m.id);
      }
    });

    return list;
  }, [sessionAdded, storeMedicines]);

  // Filtered List (shared exact Medicine ID + partial Name / Batch / Generic search)
  const filteredList = useMemo(() => {
    const baseList = tableSearch.trim()
      ? filterSearchMedicines(displayMedicinesList, tableSearch)
      : displayMedicinesList;

    return baseList.filter((m) => {
      if (filterMfr !== "all") {
        if ((m.company || "").toLowerCase() !== filterMfr.toLowerCase()) {
          return false;
        }
      }
      if (filterCategory !== "all") {
        if ((m.category || "").toLowerCase() !== filterCategory.toLowerCase()) {
          return false;
        }
      }
      if (filterExpiry !== "all") {
        const expiryStr = m.expiry || "";
        const now = new Date();
        const [year, month] = expiryStr.includes("-")
          ? expiryStr.split("-").map(Number)
          : expiryStr.includes("/")
            ? [Number("20" + expiryStr.split("/")[1]), Number(expiryStr.split("/")[0])]
            : [0, 0];

        if (year && month) {
          const expDate = new Date(year, month - 1, 1);
          const diffDays = Math.round((expDate.getTime() - now.getTime()) / (1000 * 3600 * 24));
          if (filterExpiry === "expired" && diffDays >= 0) return false;
          if (filterExpiry === "30" && (diffDays < 0 || diffDays > 30)) return false;
          if (filterExpiry === "90" && (diffDays < 0 || diffDays > 90)) return false;
        }
      }
      return true;
    });
  }, [displayMedicinesList, tableSearch, filterMfr, filterCategory, filterExpiry]);

  // ── Derived Field Visibility & Editability (Respect show_* and edit_* separately) ──
  const canEditBatch = settings.show_batch && settings.edit_batch;
  const canEditExpiry = settings.show_expiry && settings.edit_expiry;
  const canEditCost = settings.show_cost && settings.edit_cost;
  const canEditMrp = settings.show_mrp && settings.edit_mrp;
  const canEditQuantity = settings.show_quantity && settings.edit_quantity;
  const canEditExtraQty = settings.show_extra_qty && settings.edit_extra_qty;
  const canEditHsn = settings.show_hsn && settings.edit_hsn;
  const canEditMfr = settings.show_manufacturer && settings.edit_manufacturer;
  const canEditType = settings.show_type && settings.edit_type;
  const canEditPack = settings.show_pack && settings.edit_pack;
  const canEditStrength = settings.show_strength && settings.edit_strength;
  const canEditCategory = settings.show_category && settings.edit_category;

  // ── Pack & Stack Multiplier Calculation ──────────────────────────────────────
  const packMultiplier = useMemo(() => {
    const raw = packSize || selectedMedicine?.pack_size || "1";
    const parsed = parsePackInfo(raw);
    if (parsed && parsed.packSize > 0) return parsed.packSize;
    const m = String(raw).match(/^(\d+)/);
    if (m && Number(m[1]) > 0) return Number(m[1]);
    return 1;
  }, [packSize, selectedMedicine]);

  const calculatedStack = useMemo(() => {
    const q = parseInt(quantity, 10);
    if (isNaN(q) || q <= 0) return 0;
    return q * packMultiplier;
  }, [quantity, packMultiplier]);

  // ── Drug Name & Composition Subtext ──────────────────────────────────────────
  const compositionSpan = useMemo(() => {
    if (!selectedMedicine) return "";
    const parts = [
      selectedMedicine.drug_composition,
      selectedMedicine.strength,
      selectedMedicine.dosage_form || selectedMedicine.types,
    ].filter(Boolean);
    return parts.join(" • ");
  }, [selectedMedicine]);

  // Handle Add to Stock Submission
  const handleAddToStock = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!selectedMedicine) {
      toast.error("Please search and select a medicine first.");
      return;
    }

    // Validate Batch Number
    const effectiveBatch = canEditBatch ? batchNo.trim() : (batchNo.trim() || ("OP-" + Date.now().toString().slice(-6)));
    if (canEditBatch && settings.require_batch && !effectiveBatch) {
      toast.error("Please enter Batch Number.");
      document.getElementById("input-batch")?.focus();
      return;
    }

    // Validate Expiry Date
    const defaultExpiry = `${new Date().getFullYear() + 2}-12`;
    const effectiveExpiry = canEditExpiry ? expiryDate.trim() : (expiryDate.trim() || defaultExpiry);
    if (canEditExpiry && settings.require_expiry && !effectiveExpiry) {
      toast.error("Please enter Expiry Date (e.g. 2027-12 or 12/27).");
      document.getElementById("input-expiry")?.focus();
      return;
    }

    // Validate Purchase Rate
    let pRate = Number(purchaseRate);
    if (!canEditCost || isNaN(pRate) || pRate <= 0) {
      if (canEditCost && settings.require_cost) {
        toast.error("Please enter a valid Purchase Rate greater than 0.");
        document.getElementById("input-purchase-rate")?.focus();
        return;
      }
      pRate = Number(mrp) > 0 ? Number(mrp) * 0.7 : (Number(selectedMedicine.mrp_inr) || 10) * 0.7;
    }

    // Validate MRP
    let mrpVal = Number(mrp);
    if (!canEditMrp || isNaN(mrpVal) || mrpVal <= 0) {
      if (canEditMrp && settings.require_mrp) {
        toast.error("Please enter a valid MRP greater than 0.");
        document.getElementById("input-mrp")?.focus();
        return;
      }
      mrpVal = Number(selectedMedicine.mrp_inr) || (pRate > 0 ? pRate * 1.3 : 100);
    }

    // Validate Quantity
    let qtyVal = Number(quantity);
    if (!canEditQuantity || isNaN(qtyVal) || qtyVal <= 0 || !Number.isInteger(qtyVal)) {
      if (canEditQuantity && settings.require_quantity) {
        toast.error("Please enter a valid whole quantity integer greater than 0.");
        document.getElementById("input-quantity")?.focus();
        return;
      }
      qtyVal = 1;
    }

    // Extra Quantity
    const parsedExtra = canEditExtraQty && extraQty.trim() ? Number(extraQty.trim()) : 0;
    if (isNaN(parsedExtra) || parsedExtra < 0) {
      toast.error("Extra quantity must be non-negative.");
      return;
    }

    if (canEditHsn && settings.require_hsn && !hsnCode.trim()) {
      toast.error("HSN code is configured as mandatory for this shop.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await addOpeningStockMedicine(
        tenantId,
        {
          catalogue_id: selectedMedicine.medicine_id,
          code: selectedMedicine.medicine_id,
          name: selectedMedicine.brand_name,
          manufacturer: mfr || selectedMedicine.manufacturer || selectedMedicine.marketing_company || "",
          drug_composition: selectedMedicine.drug_composition || "",
          type: (medType || selectedMedicine.types || "").trim(),
          category: medCategory,
          hsn: hsnCode || undefined,
          pack: packSize ? (parseInt(packSize.replace(/[^0-9]/g, ""), 10) || undefined) : undefined,
          pack_unit: packUnit.trim() || undefined,
          strength: strengthVal.trim() || selectedMedicine.strength || undefined,
          batch: effectiveBatch,
          expiry: effectiveExpiry,
          cost: pRate,
          mrp: mrpVal,
          stock: qtyVal,
          extra_qty: parsedExtra,
          gst: gstRate,
        },
        {
          id: currentUser?.authUid || currentUser?.id || "unknown",
          name: currentUser?.name || currentUser?.phone || "Shop Admin",
        }
      );

      if (res.success && res.medicine) {
        toast.success(`Added ${res.medicine.name} (Batch: ${res.medicine.batch}) to opening stock!`);
        setSessionAdded((prev) => [res.medicine!, ...prev]);

        // Clear batch inputs while keeping medicine selected for entering another batch
        setBatchNo("");
        setExpiryDate("");
        setQuantity("");
        setExtraQty("0");

        setTimeout(() => {
          document.getElementById("input-batch")?.focus();
        }, 50);
      } else {
        toast.error(`Failed to add stock: ${res.error}`);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  // Keyboard shortcut: Pressing Enter in batch form triggers Add to Stock
  const handleFormKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleAddToStock();
    }
  };

  // Open Edit Modal for a row
  const handleOpenEdit = (item: Medicine) => {
    setEditingItem(item);
    setEditBatch(item.batch);
    setEditExpiry(item.expiry);
    setEditCost(String(item.new_rate !== undefined ? item.new_rate : (item.cost || 0)));
    setEditMrp(String(item.mrp || 0));
    setEditGst(item.gst !== undefined ? Number(item.gst) : 5);
    setEditStock(String(item.stock || 0));
    setEditExtraQty(String((item as any).extra_qty || 0));
    setEditHsn(item.hsn || "");
    setEditModalOpen(true);
  };

  // Save Edit Changes
  const handleSaveEdit = async () => {
    if (!editingItem) return;

    const parsedCost = Number(editCost);
    const parsedMrp = Number(editMrp);
    const parsedStock = Number(editStock);
    const parsedExtra = Number(editExtraQty || 0);

    if (!editBatch.trim()) {
      toast.error("Batch number cannot be empty.");
      return;
    }
    if (!editExpiry.trim()) {
      toast.error("Expiry date cannot be empty.");
      return;
    }
    if (isNaN(parsedCost) || parsedCost <= 0) {
      toast.error("Purchase rate must be greater than 0.");
      return;
    }
    if (isNaN(parsedMrp) || parsedMrp <= 0) {
      toast.error("MRP must be greater than 0.");
      return;
    }
    if (isNaN(parsedStock) || parsedStock < 0 || !Number.isInteger(parsedStock)) {
      toast.error("Quantity must be a positive whole integer.");
      return;
    }

    setIsUpdating(true);
    try {
      const patch: Partial<Medicine> = {
        batch: editBatch.trim(),
        expiry: editExpiry.trim(),
        cost: parsedCost,
        new_rate: parsedCost,
        mrp: parsedMrp,
        gst: editGst,
        stock: parsedStock,
        hsn: editHsn.trim() || undefined,
        ...({ extra_qty: parsedExtra } as any),
      };

      const res = await actions.updateMedicine(editingItem.id, patch, {
        id: currentUser?.authUid || currentUser?.id || "unknown",
        name: currentUser?.name || "Shop Admin",
      });

      if (!res.error) {
        setSessionAdded((prev) =>
          prev.map((m) => (m.id === editingItem.id ? { ...m, ...patch } : m))
        );
        toast.success(`Updated ${editingItem.name} (Batch: ${editBatch.trim()})`);
        setEditModalOpen(false);
      } else {
        toast.error(`Update failed: ${res.error}`);
      }
    } finally {
      setIsUpdating(false);
    }
  };

  // Prompt Delete
  const handlePromptDelete = (item: Medicine) => {
    setItemToDelete(item);
    setDeleteConfirmOpen(true);
  };

  // Execute Delete
  const handleConfirmDelete = async () => {
    if (!itemToDelete) return;
    setIsDeleting(true);
    try {
      const res = await actions.deleteMedicine(itemToDelete.id, {
        id: currentUser?.authUid || currentUser?.id || "unknown",
        name: currentUser?.name || "Shop Admin",
      });

      if (!res.error) {
        setSessionAdded((prev) => prev.filter((m) => m.id !== itemToDelete.id));
        toast.success(`Deleted opening stock item: ${itemToDelete.name}`);
        setDeleteConfirmOpen(false);
      } else {
        toast.error(`Delete failed: ${res.error}`);
      }
    } finally {
      setIsDeleting(false);
    }
  };

  // Aggregate Metrics for Added Stock Table
  const totalItemCount = filteredList.length;
  const totalQuantity = useMemo(() => {
    return filteredList.reduce((sum, item) => sum + (Number(item.stock) || 0), 0);
  }, [filteredList]);

  const totalPurchaseValue = useMemo(() => {
    return filteredList.reduce((sum, item) => {
      const rate = item.new_rate !== undefined ? Number(item.new_rate) : (Number(item.cost) || 0);
      return sum + rate * (Number(item.stock) || 0);
    }, 0);
  }, [filteredList]);

  // Distinct MFRs for filter dropdown
  const distinctMfrs = useMemo(() => {
    const s = new Set<string>();
    displayMedicinesList.forEach((m) => {
      if (m.company && m.company.trim()) s.add(m.company.trim());
    });
    return Array.from(s).sort();
  }, [displayMedicinesList]);

  // Handle Excel Export (Strict 14-Column Structure)
  const handleExportExcel = () => {
    if (filteredList.length === 0) {
      toast.info("No records to export.");
      return;
    }

    const rows: OpeningStockExportRow[] = filteredList.map((m) => ({
      code: m.code,
      name: m.name,
      manufacturer: m.company,
      drug_composition: m.generic,
      type: m.type || "",
      hsn: m.hsn,
      pack: m.pack,
      batch: m.batch,
      expiry: m.expiry,
      mrp: Number(m.mrp) || 0,
      cost: m.new_rate !== undefined ? Number(m.new_rate) : (Number(m.cost) || 0),
      gst: Number(m.gst) || 5,
      stock: Number(m.stock) || 0,
      extra_qty: (m as any).extra_qty ? Number((m as any).extra_qty) : 0,
      pack_unit: m.units || "",
    }));

    exportOpeningStockToExcel(rows, "RSP_MediBill_Opening_Stock.xlsx");
    toast.success(`Exported ${rows.length} opening stock records to Excel.`);
  };

  return (
    <div className="space-y-6 select-none max-w-7xl mx-auto pb-16">
      {/* ── 1. Page Header (Exact Specification) ───────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900">
              Medicine Data Entry
            </h1>
            <Badge variant="outline" className="text-[11px] font-semibold bg-emerald-50 text-emerald-700 border-emerald-200">
              Opening Stock
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            Search medicines, add batch details, and manage opening stock.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {/* Prominent Download Excel Button */}
          <Button
            type="button"
            size="sm"
            onClick={handleExportExcel}
            disabled={filteredList.length === 0}
            className="text-xs font-bold gap-1.5 h-9 px-4 bg-[#08A66A] hover:bg-[#068e59] text-white shadow-xs disabled:opacity-50"
            title="Download opening stock Excel"
          >
            <Download className="h-4 w-4" />
            Download Excel
          </Button>

          {/* Configurable Settings */}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setSettingsOpen(true)}
            className="text-xs font-semibold gap-1.5 h-9 border-slate-300 text-slate-700 hover:bg-slate-100"
            title="Configure data entry fields"
          >
            <Settings className="h-4 w-4 text-slate-600" />
            Settings
          </Button>
        </div>
      </div>

      {/* ── 2. Compact, Professional Medicine Search Interface ──────────────── */}
      <div className="space-y-2">
        <div ref={searchContainerRef} className="relative">
          <div className="relative flex items-center">
            <Search className="h-5 w-5 absolute left-3.5 text-slate-400 pointer-events-none" />
            <Input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              onFocus={() => {
                if (suggestions.length > 0) setShowDropdown(true);
              }}
              placeholder="Search medicine by name..."
              className="h-12 pl-11 pr-24 text-sm sm:text-base bg-white border-2 border-slate-300 focus:border-[#1E60F2] rounded-xl shadow-xs transition-all placeholder:text-slate-400 font-medium"
            />

            <div className="absolute right-3 flex items-center gap-1.5">
              {isSearching && <Loader2 className="h-4 w-4 animate-spin text-blue-600" />}
              {searchTerm && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSearchTerm("");
                    setSuggestions([]);
                    setShowDropdown(false);
                  }}
                  className="h-7 px-2 text-xs text-slate-400 hover:text-slate-800 gap-1"
                >
                  <X className="h-3.5 w-3.5" />
                  Clear
                </Button>
              )}
            </div>
          </div>

          {/* Search Suggestions Dropdown */}
          {showDropdown && suggestions.length > 0 && (
            <div className="absolute top-full left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-2xl z-50 overflow-hidden divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
              {suggestions.map((item, idx) => {
                const isSelected = idx === highlightedIndex;
                const formattedMrp =
                  item.mrp_inr !== undefined && item.mrp_inr !== null
                    ? `₹${Number(item.mrp_inr).toFixed(2)}`
                    : null;

                return (
                  <div
                    key={item.medicine_id}
                    onClick={() => handleSelectMedicine(item)}
                    className={`p-3 cursor-pointer transition-colors flex items-start justify-between gap-3 ${isSelected ? "bg-blue-50/90 text-blue-900" : "hover:bg-slate-50"
                      }`}
                  >
                    <div className="min-w-0 flex-1">
                      {/* Medicine Name (Highlighted) & Badges */}
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-slate-900 text-sm sm:text-base">
                          {highlightBrandMatch(item.brand_name, searchTerm)}
                        </span>

                        {item.strength && (
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200">
                            {item.strength}
                          </span>
                        )}

                        {item.dosage_form && (
                          <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-700">
                            {item.dosage_form}
                          </span>
                        )}

                        {item.ethical_generic_classification && (
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${item.ethical_generic_classification.toLowerCase().includes("generic")
                              ? "bg-amber-100 text-amber-800"
                              : "bg-emerald-100 text-emerald-800"
                              }`}
                          >
                            {item.ethical_generic_classification}
                          </span>
                        )}
                      </div>

                      {/* Manufacturer, Pack Size, MRP */}
                      <div className="flex items-center gap-3 text-xs text-slate-500 mt-1 flex-wrap">
                        <span>
                          <strong className="text-slate-600 font-medium">MFR:</strong>{" "}
                          {item.manufacturer || item.marketing_company || "N/A"}
                        </span>
                        {item.pack_size && (
                          <span>
                            · <strong className="text-slate-600 font-medium">Pack:</strong> {item.pack_size}{" "}
                            {item.pack_unit || ""}
                          </span>
                        )}
                        {formattedMrp && (
                          <span className="font-bold text-emerald-700">
                            · MRP: {formattedMrp}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* No Medicine Found Fallback */}
          {showDropdown && searchTerm.trim() && !isSearching && suggestions.length === 0 && (
            <div className="absolute top-full left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-xl z-50 p-6 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-800">
                No medicine found matching "{searchTerm}".
              </p>
              <p className="text-xs text-muted-foreground">
                Check your spelling or try searching for another medicine brand name.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* ── 3. Selected Medicine Banner & Batch Form ─────────────────────────── */}
      {selectedMedicine && (
        <Card className="bg-white border-2 border-blue-200 shadow-sm rounded-xl overflow-hidden">
          {/* Top Summary Banner: Medicine Name | MFR | Composition | Type | Pack | Pack Unit | MRP */}
          <div className="p-4 bg-gradient-to-r from-blue-50/90 via-slate-50 to-emerald-50/30 border-b border-blue-200">
            <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
              <div className="space-y-1.5 flex-1 min-w-0">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">
                      {selectedMedicine.brand_name}
                    </h2>
                    <Badge variant="outline" className="font-mono text-xs border-blue-300 text-blue-800 bg-white shrink-0">
                      Code: {selectedMedicine.medicine_id}
                    </Badge>
                    {selectedMedicine.ethical_generic_classification && (
                      <Badge
                        className={`text-[10px] font-semibold shrink-0 ${selectedMedicine.ethical_generic_classification.toLowerCase().includes("generic")
                          ? "bg-amber-100 text-amber-800 hover:bg-amber-100"
                          : "bg-emerald-100 text-emerald-800 hover:bg-emerald-100"
                          }`}
                      >
                        {selectedMedicine.ethical_generic_classification}
                      </Badge>
                    )}
                  </div>

                  {/* Drug Composition / Strength / Dosage information */}
                  {compositionSpan && (
                    <div className="max-w-2xl mt-1">
                      <span
                        className="block text-xs text-slate-600 font-medium truncate cursor-help"
                        title={compositionSpan}
                        aria-label={`Composition: ${compositionSpan}`}
                      >
                        {compositionSpan}
                      </span>
                    </div>
                  )}
                </div>

                {/* Auto-populated details grid */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-1 text-xs">
                  <div className="bg-white/80 border border-slate-200 rounded p-1.5">
                    <span className="text-[10px] uppercase font-semibold text-slate-400 block">MFR</span>
                    <span className="font-medium text-slate-800 truncate block" title={selectedMedicine.manufacturer || selectedMedicine.marketing_company || "N/A"}>
                      {selectedMedicine.manufacturer || selectedMedicine.marketing_company || "N/A"}
                    </span>
                  </div>
                  <div className="bg-white/80 border border-slate-200 rounded p-1.5">
                    <span className="text-[10px] uppercase font-semibold text-slate-400 block">Composition</span>
                    <span className="font-medium text-slate-800 truncate block" title={selectedMedicine.drug_composition || "N/A"}>
                      {selectedMedicine.drug_composition || "N/A"}
                    </span>
                  </div>
                  <div className="bg-white/80 border border-slate-200 rounded p-1.5">
                    <span className="text-[10px] uppercase font-semibold text-slate-400 block">Type</span>
                    <span className="font-medium text-slate-800 truncate block">
                      {selectedMedicine.types || selectedMedicine.dosage_form || "—"}
                    </span>
                  </div>
                  <div className="bg-white/80 border border-slate-200 rounded p-1.5">
                    <span className="text-[10px] uppercase font-semibold text-slate-400 block">Pack</span>
                    <span className="font-medium text-slate-800 truncate block">
                      {selectedMedicine.pack_size || "—"}
                    </span>
                  </div>
                  <div className="bg-white/80 border border-slate-200 rounded p-1.5">
                    <span className="text-[10px] uppercase font-semibold text-slate-400 block">Unit</span>
                    <span className="font-medium text-slate-800 truncate block">
                      {(selectedMedicine.pack_unit && !isDosageFormKeyword(selectedMedicine.pack_unit) ? selectedMedicine.pack_unit : selectedMedicine.strength) || "—"}
                    </span>
                  </div>
                  <div className="bg-white/80 border border-slate-200 rounded p-1.5">
                    <span className="text-[10px] uppercase font-semibold text-emerald-600 block">Catalogue MRP</span>
                    <span className="font-bold text-emerald-700 truncate block">
                      {selectedMedicine.mrp_inr != null ? `₹${Number(selectedMedicine.mrp_inr).toFixed(2)}` : "—"}
                    </span>
                  </div>
                </div>
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleClearSelected}
                className="text-xs text-slate-600 hover:text-slate-900 h-8 self-start sm:self-center gap-1.5 shrink-0 border-slate-300"
              >
                <X className="h-3.5 w-3.5" /> Change Medicine
              </Button>
            </div>
          </div>

          {/* ── 4. Batch & Purchase Details Form (Responsive Adaptive Grid) ───── */}
          <form onSubmit={handleAddToStock} onKeyDown={handleFormKeyDown} className="p-4 sm:p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5 text-xs">
              {/* Batch Number */}
              {canEditBatch && (
                <div>
                  <Label htmlFor="input-batch" className="text-xs font-bold text-slate-800 flex items-center justify-between">
                    <span>Batch Number {settings.require_batch && <span className="text-rose-500">*</span>}</span>
                  </Label>
                  <Input
                    id="input-batch"
                    value={batchNo}
                    onChange={(e) => setBatchNo(e.target.value)}
                    placeholder="e.g. B-9021"
                    required={settings.require_batch}
                    className="mt-1 h-9 text-xs font-mono uppercase font-semibold border-slate-300"
                  />
                </div>
              )}

              {/* Expiry Date */}
              {canEditExpiry && (
                <div>
                  <Label htmlFor="input-expiry" className="text-xs font-bold text-slate-800 flex items-center justify-between">
                    <span>Expiry Date {settings.require_expiry && <span className="text-rose-500">*</span>}</span>
                    <span className="text-[10px] text-muted-foreground font-normal">YYYY-MM</span>
                  </Label>
                  <Input
                    id="input-expiry"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    placeholder="YYYY-MM (e.g. 2027-12)"
                    required={settings.require_expiry}
                    className="mt-1 h-9 text-xs font-medium border-slate-300"
                  />
                </div>
              )}

              {/* Purchase Rate (₹) */}
              {canEditCost && (
                <div>
                  <Label htmlFor="input-purchase-rate" className="text-xs font-bold text-slate-800">
                    Purchase Rate (₹) {settings.require_cost && <span className="text-rose-500">*</span>}
                  </Label>
                  <Input
                    id="input-purchase-rate"
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={purchaseRate}
                    onChange={(e) => setPurchaseRate(e.target.value)}
                    placeholder="e.g. 85.50"
                    required={settings.require_cost}
                    className="mt-1 h-9 text-xs font-semibold border-slate-300"
                  />
                </div>
              )}

              {/* MRP (₹) */}
              {canEditMrp && (
                <div>
                  <Label htmlFor="input-mrp" className="text-xs font-bold text-slate-800">
                    MRP (₹) {settings.require_mrp && <span className="text-rose-500">*</span>}
                  </Label>
                  <Input
                    id="input-mrp"
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={mrp}
                    onChange={(e) => setMrp(e.target.value)}
                    placeholder="e.g. 110.00"
                    required={settings.require_mrp}
                    className="mt-1 h-9 text-xs font-semibold border-slate-300"
                  />
                </div>
              )}

              {/* GST (%) */}
              <div>
                <Label htmlFor="input-gst" className="text-xs font-bold text-slate-800">
                  GST (%)
                </Label>
                <select
                  id="input-gst"
                  value={gstRate}
                  onChange={(e) => setGstRate(Number(e.target.value))}
                  className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 focus:border-[#1E60F2] focus:outline-none"
                >
                  <option value={0}>0%</option>
                  <option value={5}>5%</option>
                  <option value={12}>12%</option>
                  <option value={18}>18%</option>
                  <option value={28}>28%</option>
                </select>
              </div>

              {/* Quantity (Qty) */}
              {canEditQuantity && (
                <div>
                  <Label htmlFor="input-quantity" className="text-xs font-bold text-slate-800">
                    Quantity (Qty) {settings.require_quantity && <span className="text-rose-500">*</span>}
                  </Label>
                  <Input
                    id="input-quantity"
                    type="number"
                    step="1"
                    min="1"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    placeholder="e.g. 50"
                    required={settings.require_quantity}
                    className="mt-1 h-9 text-xs font-bold text-blue-700 border-slate-300"
                  />
                </div>
              )}

              {/* Stack Column Immediately Beside Quantity (Auto-Calculated Read-Only: Pack × Quantity) */}
              {canEditQuantity && (
                <div>
                  <Label htmlFor="input-stack" className="text-xs font-bold text-slate-800 flex items-center justify-between">
                    <span>Stack</span>
                    <span className="text-[10px] text-emerald-600 font-semibold font-mono">Pack × Qty</span>
                  </Label>
                  <Input
                    id="input-stack"
                    readOnly
                    tabIndex={-1}
                    value={calculatedStack > 0 ? calculatedStack.toLocaleString("en-IN") : "0"}
                    className="mt-1 h-9 text-xs font-bold text-emerald-800 bg-emerald-50/70 border-emerald-300 cursor-default select-all"
                    title={`Calculated as ${packMultiplier} (Pack) × ${quantity || 0} (Qty) = ${calculatedStack} units`}
                  />
                </div>
              )}

              {/* Extra Qty (Cutting) */}
              {canEditExtraQty && (
                <div>
                  <Label htmlFor="input-extra-qty" className="text-xs font-semibold text-slate-700">
                    Extra Qty (Cutting)
                  </Label>
                  <Input
                    id="input-extra-qty"
                    type="number"
                    step="1"
                    min="0"
                    value={extraQty}
                    onChange={(e) => setExtraQty(e.target.value)}
                    placeholder="0"
                    className="mt-1 h-9 text-xs border-slate-300"
                  />
                </div>
              )}

              {/* HSN Code */}
              {canEditHsn && (
                <div>
                  <Label className="text-xs font-semibold text-slate-700 flex items-center justify-between">
                    <span>HSN Code {settings.require_hsn && <span className="text-rose-500">*</span>}</span>
                  </Label>
                  <Input
                    value={hsnCode}
                    onChange={(e) => setHsnCode(e.target.value)}
                    placeholder="30049099"
                    required={settings.require_hsn}
                    className="mt-1 h-9 text-xs border-slate-300"
                  />
                </div>
              )}

              {/* Packaging (Pack) */}
              {canEditPack && (
                <div>
                  <Label className="text-xs font-semibold text-slate-700">Pack</Label>
                  <Input
                    type="number"
                    min="1"
                    step="1"
                    inputMode="numeric"
                    value={packSize}
                    onChange={(e) => setPackSize(e.target.value.replace(/[^0-9]/g, ""))}
                    placeholder="1, 10, 20, 100"
                    className="mt-1 h-9 text-xs font-mono border-slate-300"
                  />
                </div>
              )}

              {/* Manufacturer */}
              {canEditMfr && (
                <div>
                  <Label className="text-xs font-semibold text-slate-700">Manufacturer</Label>
                  <Input
                    value={mfr}
                    onChange={(e) => setMfr(e.target.value)}
                    placeholder="Manufacturer"
                    className="mt-1 h-9 text-xs border-slate-300"
                  />
                </div>
              )}

              {/* Type */}
              {canEditType && (
                <div>
                  <Label className="text-xs font-semibold text-slate-700">Type</Label>
                  <Input
                    value={medType}
                    onChange={(e) => setMedType(e.target.value)}
                    placeholder="Tablet / Syrup / Gel / General Products"
                    className="mt-1 h-9 text-xs border-slate-300"
                  />
                </div>
              )}

              {/* Strength */}
              {canEditStrength && (
                <div>
                  <Label className="text-xs font-semibold text-slate-700">Strength</Label>
                  <Input
                    value={strengthVal}
                    onChange={(e) => setStrengthVal(e.target.value)}
                    placeholder="500 mg"
                    className="mt-1 h-9 text-xs border-slate-300"
                  />
                </div>
              )}

              {/* Category */}
              {canEditCategory && (
                <div>
                  <Label className="text-xs font-semibold text-slate-700">Category</Label>
                  <Input
                    value={medCategory}
                    onChange={(e) => setMedCategory(e.target.value)}
                    placeholder="General"
                    className="mt-1 h-9 text-xs border-slate-300"
                  />
                </div>
              )}
            </div>

            {/* Full-width "Add to Opening Stock" Button */}
            <div className="pt-2 space-y-2">
              <Button
                type="submit"
                disabled={isSubmitting}
                className="w-full bg-[#08A66A] hover:bg-[#068e59] text-white text-sm font-bold h-10 gap-2 shadow-sm rounded-lg transition-all"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Adding to Opening Stock...
                  </>
                ) : (
                  <>
                    <PackagePlus className="h-4 w-4" /> Add to Opening Stock
                  </>
                )}
              </Button>
              <div className="flex items-center justify-between text-[11px] text-muted-foreground px-1">
                <span className="flex items-center gap-1">
                  <HelpCircle className="h-3 w-3 text-blue-500" />
                  Press <strong className="text-slate-800">Enter</strong> to quickly submit batch and stay on this medicine.
                </span>
                <span>Active batch auto-clears on submit for fast multi-batch entry.</span>
              </div>
            </div>
          </form>
        </Card>
      )}

      {/* ── 5. Added Medicines Table & Opening Stock Summary ─────────────────── */}
      <Card className="bg-white border border-slate-200/90 shadow-xs rounded-xl overflow-hidden">
        {/* Top Summary Header without Duplicate Download Button */}
        <div className="p-4 sm:p-5 border-b border-slate-200 bg-slate-50/50 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-slate-900">Added Medicines & Opening Stock</h2>
              <Badge variant="secondary" className="font-mono text-xs">
                {totalItemCount} Records
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Live batch records added to shop inventory during this data entry session.
            </p>
          </div>

          {/* Financial Totals Metric Cards */}
          <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
            <div className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg shadow-2xs">
              <span className="text-[10px] uppercase font-semibold text-slate-400 block">Total Items</span>
              <span className="text-sm font-extrabold text-slate-900 tabular-nums">{totalItemCount}</span>
            </div>

            <div className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg shadow-2xs">
              <span className="text-[10px] uppercase font-semibold text-slate-400 block">Total Quantity</span>
              <span className="text-sm font-extrabold text-blue-700 tabular-nums">
                {totalQuantity.toLocaleString("en-IN")}
              </span>
            </div>

            <div className="px-3 py-1.5 bg-white border border-emerald-200 rounded-lg shadow-2xs bg-emerald-50/30">
              <span className="text-[10px] uppercase font-semibold text-emerald-600 block">Total Purchase Value</span>
              <span className="text-sm font-extrabold text-[#08A66A] tabular-nums">
                ₹{totalPurchaseValue.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>
          </div>
        </div>

        {/* Filter and Search Bar */}
        <div className="p-3 bg-white border-b border-slate-100 flex flex-col sm:flex-row items-center gap-2.5">
          <div className="relative flex-1 w-full">
            <Search className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              placeholder="Filter by medicine name, code, batch, salt..."
              className="h-8 pl-8 text-xs bg-slate-50/50 border-slate-200"
            />
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap">
            {/* MFR Filter */}
            <select
              value={filterMfr}
              onChange={(e) => setFilterMfr(e.target.value)}
              className="h-8 px-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              <option value="all">All Manufacturers</option>
              {distinctMfrs.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            {/* Category Filter */}
            <select
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value)}
              className="h-8 px-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              <option value="all">All Categories</option>
              <option value="Branded">Branded</option>
              <option value="Generic">Generic</option>
            </select>

            {/* Expiry Filter */}
            <select
              value={filterExpiry}
              onChange={(e) => setFilterExpiry(e.target.value)}
              className="h-8 px-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              <option value="all">All Expiries</option>
              <option value="30">Expiring in 30 days</option>
              <option value="90">Expiring in 90 days</option>
              <option value="expired">Expired</option>
            </select>

            {(tableSearch || filterMfr !== "all" || filterCategory !== "all" || filterExpiry !== "all") && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setTableSearch("");
                  setFilterMfr("all");
                  setFilterCategory("all");
                  setFilterExpiry("all");
                }}
                className="h-8 px-2 text-xs text-slate-500 hover:text-slate-800"
              >
                Clear
              </Button>
            )}
          </div>
        </div>

        {/* Desktop Table View (Exact 14 Business Columns + Actions) */}
        {/* 1. Medicine Name | 2. MFR | 3. Drug Name / Composition | 4. Type | 5. HSN | 6. Pack | 7. Batch | 8. Expiry | 9. MRP | 10. P. Rate | 11. GST | 12. Qty | 13. Extra Qty | 14. Unit | Actions */}
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-100/90 text-slate-700 border-b">
              <tr>
                <th className="p-2.5 font-bold whitespace-nowrap">Medicine Name</th>
                <th className="p-2.5 font-bold whitespace-nowrap">MFR</th>
                <th className="p-2.5 font-bold whitespace-nowrap">Drug Name / Composition</th>
                <th className="p-2.5 font-bold whitespace-nowrap">Type</th>
                <th className="p-2.5 font-bold whitespace-nowrap">HSN</th>
                <th className="p-2.5 font-bold whitespace-nowrap">Pack</th>
                <th className="p-2.5 font-bold whitespace-nowrap">Batch</th>
                <th className="p-2.5 font-bold whitespace-nowrap">Expiry</th>
                <th className="p-2.5 font-bold text-right whitespace-nowrap">MRP</th>
                <th className="p-2.5 font-bold text-right whitespace-nowrap">P. Rate</th>
                <th className="p-2.5 font-bold text-center whitespace-nowrap">GST</th>
                <th className="p-2.5 font-bold text-right whitespace-nowrap">Qty</th>
                <th className="p-2.5 font-bold text-right whitespace-nowrap">Extra Qty</th>
                <th className="p-2.5 font-bold whitespace-nowrap">Unit</th>
                <th className="p-2.5 font-bold text-center whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {filteredList.length === 0 ? (
                <tr>
                  <td colSpan={15} className="p-8 text-center text-xs text-muted-foreground">
                    <Boxes className="h-8 w-8 mx-auto mb-2 text-slate-300" />
                    No medicine batches added yet. Search above and click <strong>Add to Opening Stock</strong>.
                  </td>
                </tr>
              ) : (
                filteredList.map((row) => {
                  const pRate = row.new_rate !== undefined ? Number(row.new_rate) : (Number(row.cost) || 0);
                  const isNewInSession = sessionAdded.some((s) => s.id === row.id);
                  const extra = (row as any).extra_qty || 0;
                  return (
                    <tr
                      key={row.id}
                      className={`hover:bg-slate-50/80 transition-colors ${isNewInSession ? "bg-emerald-50/20" : ""
                        }`}
                    >
                      {/* 1. Medicine Name */}
                      <td className="p-2.5 font-bold text-slate-900 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span>{row.name}</span>
                          {isNewInSession && (
                            <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.2 rounded">
                              New
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 2. MFR */}
                      <td className="p-2.5 text-slate-600 max-w-[130px] truncate" title={row.company || "-"}>
                        {row.company || "-"}
                      </td>

                      {/* 3. Drug Name / Composition */}
                      <td className="p-2.5 text-slate-600 max-w-[180px] truncate" title={row.generic || "-"}>
                        {row.generic || "-"}
                      </td>

                      {/* 4. Type */}
                      <td className="p-2.5 text-slate-700 whitespace-nowrap">
                        {row.type || "—"}
                      </td>

                      {/* 5. HSN */}
                      <td className="p-2.5 font-mono text-slate-600 whitespace-nowrap">
                        {row.hsn || "-"}
                      </td>

                      {/* 6. Pack */}
                      <td className="p-2.5 text-slate-700 whitespace-nowrap">
                        {row.pack || "-"}
                      </td>

                      {/* 7. Batch */}
                      <td className="p-2.5 font-mono font-bold text-slate-900 whitespace-nowrap">
                        {row.batch}
                      </td>

                      {/* 8. Expiry */}
                      <td className="p-2.5 font-medium text-slate-700 whitespace-nowrap">
                        {row.expiry}
                      </td>

                      {/* 9. MRP */}
                      <td className="p-2.5 text-right font-bold text-slate-900 whitespace-nowrap">
                        ₹{Number(row.mrp || 0).toFixed(2)}
                      </td>

                      {/* 10. P. Rate */}
                      <td className="p-2.5 text-right font-medium text-slate-800 whitespace-nowrap">
                        ₹{pRate.toFixed(2)}
                      </td>

                      {/* 11. GST */}
                      <td className="p-2.5 text-center font-medium text-slate-700 whitespace-nowrap">
                        {row.gst !== undefined ? `${row.gst}%` : "5%"}
                      </td>

                      {/* 12. Qty */}
                      <td className="p-2.5 text-right font-extrabold text-blue-700 whitespace-nowrap">
                        {Number(row.stock || 0).toLocaleString("en-IN")}
                      </td>

                      {/* 13. Extra Qty */}
                      <td className="p-2.5 text-right font-medium text-slate-600 whitespace-nowrap">
                        {Number(extra) || 0}
                      </td>

                      {/* 14. Unit (Pack Unit) */}
                      <td className="p-2.5 text-slate-600 whitespace-nowrap">
                        {row.units || "—"}
                      </td>

                      {/* 15. Actions */}
                      <td className="p-2.5 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleOpenEdit(row)}
                            className="h-7 w-7 p-0 text-slate-500 hover:text-blue-600 hover:bg-blue-50"
                            title="Edit batch record"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handlePromptDelete(row)}
                            className="h-7 w-7 p-0 text-slate-500 hover:text-rose-600 hover:bg-rose-50"
                            title="Delete opening stock"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* ── 6. Inline Edit Record Modal ─────────────────────────────────────── */}
      <Dialog open={editModalOpen} onOpenChange={setEditModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900">
              Edit Opening Stock Batch
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              {editingItem?.name} ({editingItem?.code})
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-3 py-2 text-xs">
            <div>
              <Label className="text-xs font-semibold">Batch Number</Label>
              <Input
                value={editBatch}
                onChange={(e) => setEditBatch(e.target.value)}
                className="mt-1 h-8 text-xs font-mono"
              />
            </div>
            <div>
              <Label className="text-xs font-semibold">Expiry Date</Label>
              <Input
                value={editExpiry}
                onChange={(e) => setEditExpiry(e.target.value)}
                placeholder="YYYY-MM"
                className="mt-1 h-8 text-xs"
              />
            </div>
            <div>
              <Label className="text-xs font-semibold">Purchase Rate (₹)</Label>
              <Input
                type="number"
                step="0.01"
                value={editCost}
                onChange={(e) => setEditCost(e.target.value)}
                className="mt-1 h-8 text-xs"
              />
            </div>
            <div>
              <Label className="text-xs font-semibold">MRP (₹)</Label>
              <Input
                type="number"
                step="0.01"
                value={editMrp}
                onChange={(e) => setEditMrp(e.target.value)}
                className="mt-1 h-8 text-xs"
              />
            </div>
            <div>
              <Label className="text-xs font-semibold">Quantity (Stock)</Label>
              <Input
                type="number"
                step="1"
                value={editStock}
                onChange={(e) => setEditStock(e.target.value)}
                className="mt-1 h-8 text-xs font-bold text-blue-700"
              />
            </div>
            <div>
              <Label className="text-xs font-semibold">Extra Qty (Cutting)</Label>
              <Input
                type="number"
                step="1"
                value={editExtraQty}
                onChange={(e) => setEditExtraQty(e.target.value)}
                className="mt-1 h-8 text-xs"
              />
            </div>
            <div>
              <Label className="text-xs font-semibold">GST (%)</Label>
              <select
                value={editGst}
                onChange={(e) => setEditGst(Number(e.target.value))}
                className="mt-1 h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs"
              >
                <option value={0}>0%</option>
                <option value={5}>5%</option>
                <option value={12}>12%</option>
                <option value={18}>18%</option>
                <option value={28}>28%</option>
              </select>
            </div>
            <div>
              <Label className="text-xs font-semibold">HSN Code</Label>
              <Input
                value={editHsn}
                onChange={(e) => setEditHsn(e.target.value)}
                className="mt-1 h-8 text-xs font-mono"
              />
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setEditModalOpen(false)}
              className="h-8 text-xs"
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleSaveEdit}
              disabled={isUpdating}
              className="h-8 text-xs bg-[#1E60F2] text-white"
            >
              {isUpdating ? "Saving..." : "Save Changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── 7. Delete Confirmation Dialog ───────────────────────────────────── */}
      <Dialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-rose-600 flex items-center gap-2">
              <AlertCircle className="h-5 w-5" /> Delete Opening Stock
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-600 pt-2">
              Are you sure you want to delete opening stock for{" "}
              <strong>{itemToDelete?.name}</strong> (Batch: {itemToDelete?.batch})?
              This will remove the item from shop inventory.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setDeleteConfirmOpen(false)}
              className="h-8 text-xs"
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleConfirmDelete}
              disabled={isDeleting}
              className="h-8 text-xs bg-rose-600 hover:bg-rose-700 text-white"
            >
              {isDeleting ? "Deleting..." : "Delete Item"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── 8. Settings Modal ────────────────────────────────────────────────── */}
      <MedicineDataEntrySettingsModal
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        tenantId={tenantId}
        settings={settings}
        onSettingsUpdated={setSettings}
      />
    </div>
  );
}
