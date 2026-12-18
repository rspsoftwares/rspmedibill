import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Database,
  FileCheck2,
  Upload,
  Edit3,
  Trash2,
  Search,
  Filter,
  RotateCcw,
  Plus,
  Eye,
  Loader2,
  Link as LinkIcon,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Image as ImageIcon,
  AlertOctagon,
  AlertTriangle,
  IndianRupee,
} from "lucide-react";
import {
  fetchCatalogueMedicines,
  fetchCatalogueMetrics,
  deleteCatalogueMedicine,
  fetchCatalogueFilterOptions,
  resetMedicineCatalogue,
  type CatalogueMedicine,
  type CatalogueMetrics,
  type CatalogueFilterParams,
  type DynamicCatalogueFilterOptions,
} from "@/lib/catalogue-supabase";
import { CatalogueImportView } from "@/components/admin/CatalogueImportView";
import { CatalogueImportModal } from "@/components/admin/CatalogueImportModal";
import { AddEditCatalogueModal } from "@/components/admin/AddEditCatalogueModal";
import { CatalogueDetailModal } from "@/components/admin/CatalogueDetailModal";
import { toast } from "sonner";

export function MedicineCatalogueTab() {
  // ── View Mode: "list" | "import" ───────────────────────────────────────────
  const [viewMode, setViewMode] = useState<"list" | "import">("list");

  // ── Metrics State ───────────────────────────────────────────────────────────
  const [metrics, setMetrics] = useState<CatalogueMetrics>({
    total: 0,
    active: 0,
    imported: 0,
    edited: 0,
    deleted: 0,
  });

  // ── Query & Filter State (Exact 18-Column Specifications) ────────────────────
  const [searchQuery, setSearchQuery] = useState("");
  const [committedSearch, setCommittedSearch] = useState("");

  const [typeFilter, setTypeFilter] = useState("all");
  const [dosageFormFilter, setDosageFormFilter] = useState("all");
  const [classificationFilter, setClassificationFilter] = useState("all");
  const [prescriptionFilter, setPrescriptionFilter] = useState("all");
  const [manufacturerFilter, setManufacturerFilter] = useState("all");
  const [strengthFilter, setStrengthFilter] = useState("all");
  const [componentInPackFilter, setComponentInPackFilter] = useState("all");
  const [packSizeFilter, setPackSizeFilter] = useState("all");
  const [packUnitFilter, setPackUnitFilter] = useState("all");
  const [therapeuticClassFilter, setTherapeuticClassFilter] = useState("all");
  const [listingStatusFilter, setListingStatusFilter] = useState("all");
  const [marketingCompanyFilter, setMarketingCompanyFilter] = useState("all");

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [totalCount, setTotalCount] = useState(0);

  // ── Dynamic Filter Options from Database ────────────────────────────────────
  const [filterOptions, setFilterOptions] = useState<DynamicCatalogueFilterOptions>({
    types: [],
    dosage_forms: [],
    classifications: [],
    prescription_requirements: [],
    manufacturers: [],
    strengths: [],
    components_in_pack: [],
    pack_sizes: [],
    pack_units: [],
    therapeutic_classes: [],
    listing_statuses: [],
    marketing_companies: [],
  });
  const [loadingFilters, setLoadingFilters] = useState(false);

  // ── Data State ──────────────────────────────────────────────────────────────
  const [medicines, setMedicines] = useState<CatalogueMedicine[]>([]);
  const [loading, setLoading] = useState(false);

  // ── Modals State ────────────────────────────────────────────────────────────
  const [openImportModal, setOpenImportModal] = useState(false);
  const [openAddEditModal, setOpenAddEditModal] = useState(false);
  const [editingMedicine, setEditingMedicine] = useState<CatalogueMedicine | null>(null);

  const [openDetailModal, setOpenDetailModal] = useState(false);
  const [detailMedicine, setDetailMedicine] = useState<CatalogueMedicine | null>(null);

  const [deletingMedicine, setDeletingMedicine] = useState<CatalogueMedicine | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // ── Reset Entire Catalogue Modal State ──────────────────────────────────────
  const [openResetModal, setOpenResetModal] = useState(false);
  const [resetPhraseInput, setResetPhraseInput] = useState("");
  const [resetCheckbox, setResetCheckbox] = useState(false);
  const [isResetting, setIsResetting] = useState(false);

  // ── Load Dynamic Filter Options ─────────────────────────────────────────────
  const loadFilterOptions = useCallback(async () => {
    setLoadingFilters(true);
    try {
      const opts = await fetchCatalogueFilterOptions();
      setFilterOptions(opts);
    } catch (err) {
      console.error("[catalogue] loadFilterOptions error:", err);
    } finally {
      setLoadingFilters(false);
    }
  }, []);

  const loadAbortRef = useRef<AbortController | null>(null);

  // ── Load Metrics Once on Mount / Mutation ───────────────────────────────────
  const loadMetrics = useCallback(async () => {
    try {
      const metricsData = await fetchCatalogueMetrics();
      if (metricsData) setMetrics(metricsData);
    } catch {
      // non-fatal
    }
  }, []);

  // ── Load Data (Abort-Safe, Lightweight List Columns) ───────────────────────
  const loadData = useCallback(async () => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    setLoading(true);
    try {
      const catalogueData = await fetchCatalogueMedicines({
        page,
        pageSize,
        search: committedSearch,
        types: typeFilter,
        dosage_form: dosageFormFilter,
        ethical_generic_classification: classificationFilter,
        prescription_requirement: prescriptionFilter,
        manufacturer: manufacturerFilter,
        strength: strengthFilter,
        component_in_pack: componentInPackFilter,
        pack_size: packSizeFilter,
        pack_unit: packUnitFilter,
        therapeutic_class: therapeuticClassFilter,
        listing_status: listingStatusFilter,
        marketing_company: marketingCompanyFilter,
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      if (catalogueData && catalogueData.medicines) {
        setMedicines(catalogueData.medicines);
        setTotalCount(catalogueData.totalCount);
      }
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      console.error("[catalogue] loadData error:", err);
      toast.error("Failed to fetch medicine catalogue records.");
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [
    page,
    pageSize,
    committedSearch,
    typeFilter,
    dosageFormFilter,
    classificationFilter,
    prescriptionFilter,
    manufacturerFilter,
    strengthFilter,
    componentInPackFilter,
    packSizeFilter,
    packUnitFilter,
    therapeuticClassFilter,
    listingStatusFilter,
    marketingCompanyFilter,
  ]);

  useEffect(() => {
    loadMetrics();
    loadFilterOptions();
  }, [loadMetrics, loadFilterOptions]);

  useEffect(() => {
    loadData();
    return () => loadAbortRef.current?.abort();
  }, [loadData]);

  // 300ms Debounce for Super Admin search bar
  useEffect(() => {
    const timer = setTimeout(() => {
      setCommittedSearch(searchQuery);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // ── Filter Triggers ─────────────────────────────────────────────────────────
  const handleApplyFilters = () => {
    setCommittedSearch(searchQuery);
    setPage(1);
  };

  const handleClearFilters = () => {
    setSearchQuery("");
    setCommittedSearch("");
    setTypeFilter("all");
    setDosageFormFilter("all");
    setClassificationFilter("all");
    setPrescriptionFilter("all");
    setManufacturerFilter("all");
    setStrengthFilter("all");
    setComponentInPackFilter("all");
    setPackSizeFilter("all");
    setPackUnitFilter("all");
    setTherapeuticClassFilter("all");
    setListingStatusFilter("all");
    setMarketingCompanyFilter("all");
    setPage(1);
  };

  // ── Delete Handler ──────────────────────────────────────────────────────────
  const handleConfirmDelete = async () => {
    if (!deletingMedicine) return;

    setIsDeleting(true);
    try {
      const res = await deleteCatalogueMedicine(deletingMedicine.medicine_id);
      if (res.success) {
        toast.success(`Deleted ${deletingMedicine.brand_name} from catalogue.`);
        setDeletingMedicine(null);
        loadData();
        loadMetrics();
        loadFilterOptions();
      } else {
        toast.error(res.error || "Failed to delete medicine.");
      }
    } catch (err: any) {
      toast.error(`Deletion error: ${err?.message || String(err)}`);
    } finally {
      setIsDeleting(false);
    }
  };

  // ── Execute Entire Catalogue Reset ──────────────────────────────────────────
  const handleExecuteReset = async () => {
    if (resetPhraseInput.trim() !== "RESET MEDICINE CATALOGUE" || !resetCheckbox) {
      toast.error("Please type the exact phrase and accept the confirmation checkbox.");
      return;
    }

    setIsResetting(true);
    try {
      const res = await resetMedicineCatalogue(resetPhraseInput.trim());
      if (res.success) {
        toast.success(
          `Master medicine catalogue successfully reset. ${res.deleted_count.toLocaleString("en-IN")} records removed.`
        );
        setOpenResetModal(false);
        setResetPhraseInput("");
        setResetCheckbox(false);
        setPage(1);
        setMetrics({ total: 0, active: 0, imported: 0, edited: 0, deleted: 0 });
        setMedicines([]);
        setTotalCount(0);
        await Promise.all([loadData(), loadMetrics(), loadFilterOptions()]);
      } else {
        toast.error(res.error || "Failed to reset medicine catalogue.");
      }
    } catch (err: any) {
      toast.error(`Reset execution error: ${err?.message || String(err)}`);
    } finally {
      setIsResetting(false);
    }
  };

  // ── Pagination Math ─────────────────────────────────────────────────────────
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const fromIndex = totalCount === 0 ? 0 : (page - 1) * pageSize + 1;
  const toIndex = Math.min(totalCount, page * pageSize);

  const paginationRange = useMemo(() => {
    const delta = 2;
    const range: (number | string)[] = [];
    for (let i = Math.max(2, page - delta); i <= Math.min(totalPages - 1, page + delta); i++) {
      range.push(i);
    }
    if (page - delta > 2) range.unshift("...");
    range.unshift(1);
    if (page + delta < totalPages - 1) range.push("...");
    if (totalPages > 1) range.push(totalPages);
    return range;
  }, [page, totalPages]);

  // ── If View Mode is Import View ─────────────────────────────────────────────
  if (viewMode === "import") {
    return (
      <CatalogueImportView
        onBack={() => setViewMode("list")}
        onImportComplete={() => {
          setViewMode("list");
          loadData();
          loadMetrics();
          loadFilterOptions();
        }}
      />
    );
  }

  return (
    <div className="space-y-4 select-none pb-8">
      {/* ── Top Header ──────────────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              Global Medicine Catalogue
            </h1>
            <Badge variant="secondary" className="font-semibold text-xs bg-blue-50 text-blue-700 border-blue-200">
              18 Standard Specifications
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Central pharmaceutical master database. Add, edit, delete, reset and bulk import dynamically from Excel.
          </p>
        </div>

        {/* Action Buttons: Import, Add, Reset */}
        <div className="flex items-center gap-2 flex-wrap">
          <Button
            size="sm"
            onClick={() => setViewMode("import")}
            className="bg-[#08A66A] hover:bg-[#068e59] text-white text-xs gap-1.5 h-8 font-semibold shadow-xs"
          >
            <Upload className="h-3.5 w-3.5" /> Import from Excel
          </Button>

          <Button
            size="sm"
            onClick={() => {
              setEditingMedicine(null);
              setOpenAddEditModal(true);
            }}
            className="bg-[#1E60F2] hover:bg-[#1550d4] text-white text-xs gap-1.5 h-8 font-semibold shadow-xs"
          >
            <Plus className="h-3.5 w-3.5" /> Add Medicine
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setOpenResetModal(true)}
            className="border-rose-300 text-rose-600 hover:bg-rose-50 hover:text-rose-700 text-xs gap-1.5 h-8 font-semibold shadow-xs"
            title="Reset Catalogue (Super Admin Only)"
          >
            <Trash2 className="h-3.5 w-3.5 text-rose-600" /> Reset Catalogue
          </Button>
        </div>
      </div>

      {/* ── 5 Metric Cards ──────────────────────────────────────────────────── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {/* Total Medicines */}
        <Card className="p-3.5 bg-white border border-slate-200/80 shadow-xs rounded-xl flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0 border border-blue-100">
            <Database className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] font-medium text-slate-500 block truncate">Total Medicines</span>
            <span className="text-lg font-bold text-slate-900 tracking-tight tabular-nums block">
              {metrics.total.toLocaleString("en-IN")}
            </span>
          </div>
        </Card>

        {/* Active Records */}
        <Card className="p-3.5 bg-white border border-slate-200/80 shadow-xs rounded-xl flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-emerald-50 text-[#08A66A] flex items-center justify-center shrink-0 border border-emerald-100">
            <FileCheck2 className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] font-medium text-slate-500 block truncate">Active Records</span>
            <span className="text-lg font-bold text-[#08A66A] tracking-tight tabular-nums block">
              {metrics.active.toLocaleString("en-IN")}
            </span>
          </div>
        </Card>

        {/* Imported Records */}
        <Card className="p-3.5 bg-white border border-slate-200/80 shadow-xs rounded-xl flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center shrink-0 border border-purple-100">
            <Upload className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] font-medium text-slate-500 block truncate">Imported Records</span>
            <span className="text-lg font-bold text-purple-700 tracking-tight tabular-nums block">
              {metrics.imported.toLocaleString("en-IN")}
            </span>
          </div>
        </Card>

        {/* Edited Records */}
        <Card className="p-3.5 bg-white border border-slate-200/80 shadow-xs rounded-xl flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0 border border-amber-100">
            <Edit3 className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] font-medium text-slate-500 block truncate">Edited Records</span>
            <span className="text-lg font-bold text-amber-700 tracking-tight tabular-nums block">
              {metrics.edited.toLocaleString("en-IN")}
            </span>
          </div>
        </Card>

        {/* Deleted Records */}
        <Card className="p-3.5 bg-white border border-slate-200/80 shadow-xs rounded-xl flex items-center gap-3 col-span-2 sm:col-span-1">
          <div className="h-10 w-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0 border border-rose-100">
            <Trash2 className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] font-medium text-slate-500 block truncate">Deleted Records</span>
            <span className="text-lg font-bold text-rose-700 tracking-tight tabular-nums block">
              {metrics.deleted.toLocaleString("en-IN")}
            </span>
          </div>
        </Card>
      </div>

      {/* ── Search & Dynamic 18-Attribute Filters Card ────────────────────────── */}
      <Card className="p-3.5 bg-white border border-slate-200/80 shadow-xs rounded-xl space-y-3">
        {/* Search Bar */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <Filter className="h-4 w-4 text-[#1E60F2]" />
            <h3 className="text-xs font-bold text-slate-900 tracking-tight">Search & Granular Filters</h3>
          </div>

          <div className="flex items-center gap-2 flex-1 sm:max-w-md">
            <div className="relative flex-1">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                placeholder="Search Brand, Composition, Strength, Dosage, Mfr..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleApplyFilters()}
                className="h-8 pl-8 text-xs bg-slate-50/50"
              />
            </div>
            <Button
              onClick={handleApplyFilters}
              size="sm"
              className="h-8 px-4 text-xs font-semibold bg-[#1E60F2] hover:bg-[#1550d4] text-white gap-1.5"
            >
              <Search className="h-3.5 w-3.5" /> Search
            </Button>
          </div>
        </div>

        {/* Row 1 Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {/* Types */}
          <div>
            <label className="text-[10px] font-semibold text-slate-500 block mb-1">Types</label>
            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="All Types" />
              </SelectTrigger>
              <SelectContent className="max-h-56">
                <SelectItem value="all">All Types</SelectItem>
                {filterOptions.types.map((t) => (
                  <SelectItem key={t} value={t}>
                    {t}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Dosage Form */}
          <div>
            <label className="text-[10px] font-semibold text-slate-500 block mb-1">Dosage Form</label>
            <Select value={dosageFormFilter} onValueChange={setDosageFormFilter}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="All Forms" />
              </SelectTrigger>
              <SelectContent className="max-h-56">
                <SelectItem value="all">All Forms</SelectItem>
                {filterOptions.dosage_forms.map((d) => (
                  <SelectItem key={d} value={d}>
                    {d}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Classification */}
          <div>
            <label className="text-[10px] font-semibold text-slate-500 block mb-1">Classification</label>
            <Select value={classificationFilter} onValueChange={setClassificationFilter}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="All Classifications" />
              </SelectTrigger>
              <SelectContent className="max-h-56">
                <SelectItem value="all">All Classifications</SelectItem>
                {filterOptions.classifications.length > 0 ? (
                  filterOptions.classifications.map((cl) => (
                    <SelectItem key={cl} value={cl}>
                      {cl}
                    </SelectItem>
                  ))
                ) : (
                  <>
                    <SelectItem value="ethical">Ethical / Branded</SelectItem>
                    <SelectItem value="generic">Generic</SelectItem>
                  </>
                )}
              </SelectContent>
            </Select>
          </div>

          {/* Prescription Requirement */}
          <div>
            <label className="text-[10px] font-semibold text-slate-500 block mb-1">Rx Requirement</label>
            <Select value={prescriptionFilter} onValueChange={setPrescriptionFilter}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="All Requirements" />
              </SelectTrigger>
              <SelectContent className="max-h-56">
                <SelectItem value="all">All Requirements</SelectItem>
                {filterOptions.prescription_requirements.map((pr) => (
                  <SelectItem key={pr} value={pr}>
                    {pr}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Strength */}
          <div>
            <label className="text-[10px] font-semibold text-slate-500 block mb-1">Strength</label>
            <Select value={strengthFilter} onValueChange={setStrengthFilter}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="All Strengths" />
              </SelectTrigger>
              <SelectContent className="max-h-56">
                <SelectItem value="all">All Strengths</SelectItem>
                {filterOptions.strengths.map((s) => (
                  <SelectItem key={s} value={s}>
                    {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Component in Pack */}
          <div>
            <label className="text-[10px] font-semibold text-slate-500 block mb-1">Component in Pack</label>
            <Select value={componentInPackFilter} onValueChange={setComponentInPackFilter}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="All Components" />
              </SelectTrigger>
              <SelectContent className="max-h-56">
                <SelectItem value="all">All Components</SelectItem>
                {filterOptions.components_in_pack.map((cp) => (
                  <SelectItem key={cp} value={cp}>
                    {cp}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Row 2 Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {/* Pack Size */}
          <div>
            <label className="text-[10px] font-semibold text-slate-500 block mb-1">Pack Size</label>
            <Select value={packSizeFilter} onValueChange={setPackSizeFilter}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="All Pack Sizes" />
              </SelectTrigger>
              <SelectContent className="max-h-56">
                <SelectItem value="all">All Pack Sizes</SelectItem>
                {filterOptions.pack_sizes.map((ps) => (
                  <SelectItem key={ps} value={ps}>
                    {ps}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Pack Unit */}
          <div>
            <label className="text-[10px] font-semibold text-slate-500 block mb-1">Pack Unit</label>
            <Select value={packUnitFilter} onValueChange={setPackUnitFilter}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="All Units" />
              </SelectTrigger>
              <SelectContent className="max-h-56">
                <SelectItem value="all">All Units</SelectItem>
                {filterOptions.pack_units.map((pu) => (
                  <SelectItem key={pu} value={pu}>
                    {pu}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Manufacturer */}
          <div>
            <label className="text-[10px] font-semibold text-slate-500 block mb-1">Manufacturer</label>
            <Select value={manufacturerFilter} onValueChange={setManufacturerFilter}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="All Manufacturers" />
              </SelectTrigger>
              <SelectContent className="max-h-56">
                <SelectItem value="all">All Manufacturers</SelectItem>
                {filterOptions.manufacturers.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Marketing Company */}
          <div>
            <label className="text-[10px] font-semibold text-slate-500 block mb-1">Marketing Company</label>
            <Select value={marketingCompanyFilter} onValueChange={setMarketingCompanyFilter}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="All Marketing Companies" />
              </SelectTrigger>
              <SelectContent className="max-h-56">
                <SelectItem value="all">All Marketing Companies</SelectItem>
                {filterOptions.marketing_companies.map((mc) => (
                  <SelectItem key={mc} value={mc}>
                    {mc}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Therapeutic Class */}
          <div>
            <label className="text-[10px] font-semibold text-slate-500 block mb-1">Therapeutic Class</label>
            <Select value={therapeuticClassFilter} onValueChange={setTherapeuticClassFilter}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="All Classes" />
              </SelectTrigger>
              <SelectContent className="max-h-56">
                <SelectItem value="all">All Classes</SelectItem>
                {filterOptions.therapeutic_classes.map((tc) => (
                  <SelectItem key={tc} value={tc}>
                    {tc}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Filter Buttons */}
          <div className="flex items-end gap-2">
            <Button
              onClick={handleApplyFilters}
              size="sm"
              className="h-8 flex-1 text-xs font-semibold bg-[#1E60F2] hover:bg-[#1550d4] text-white gap-1.5"
            >
              <Filter className="h-3 w-3" /> Apply
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleClearFilters}
              className="h-8 px-2.5 text-xs gap-1 border-slate-300 text-slate-700 hover:bg-slate-50"
              title="Reset all filters"
            >
              <RotateCcw className="h-3 w-3" /> Clear
            </Button>
          </div>
        </div>
      </Card>

      {/* ── Table & Pagination Card (Exact 18-Column Sequence) ───────────────── */}
      <Card className="bg-white border border-slate-200/80 shadow-xs rounded-xl overflow-hidden">
        {/* Table Toolbar Header with All 8 Rows Per Page Options */}
        <div className="p-3 border-b border-slate-200 flex items-center justify-between flex-wrap gap-3">
          <div className="text-xs text-slate-600 font-medium">
            Showing <span className="font-semibold text-slate-900">{fromIndex} – {toIndex}</span> of{" "}
            <span className="font-semibold text-slate-900">{totalCount.toLocaleString("en-IN")}</span> records
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-500">Rows per page:</span>
            <Select
              value={String(pageSize)}
              onValueChange={(v) => {
                setPageSize(Number(v));
                setPage(1);
              }}
            >
              <SelectTrigger className="h-8 w-24 text-xs font-medium">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="25">25</SelectItem>
                <SelectItem value="50">50</SelectItem>
                <SelectItem value="100">100</SelectItem>
                <SelectItem value="200">200</SelectItem>
                <SelectItem value="500">500</SelectItem>
                <SelectItem value="1000">1,000</SelectItem>
                <SelectItem value="5000">5,000</SelectItem>
                <SelectItem value="10000">10,000</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Table (18-Column Sequence without Company Name) */}
        <div className="overflow-x-auto">
          <Table className="text-xs">
            <TableHeader className="bg-slate-50/75 border-b border-slate-200">
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-10 px-3 font-bold text-slate-800 text-center">#</TableHead>
                <TableHead className="font-bold text-slate-800 whitespace-nowrap">Medicine ID</TableHead>
                <TableHead className="font-bold text-slate-800 whitespace-nowrap min-w-[160px]">Brand Name</TableHead>
                <TableHead className="font-bold text-slate-800 whitespace-nowrap">Types</TableHead>
                <TableHead className="font-bold text-slate-800 min-w-[180px] whitespace-nowrap">Drug Composition</TableHead>
                <TableHead className="font-bold text-slate-800 whitespace-nowrap">Strength</TableHead>
                <TableHead className="font-bold text-slate-800 whitespace-nowrap min-w-[140px]">Component in Pack</TableHead>
                <TableHead className="font-bold text-slate-800 whitespace-nowrap">Dosage Form</TableHead>
                <TableHead className="font-bold text-slate-800 whitespace-nowrap">Classification</TableHead>
                <TableHead className="font-bold text-slate-800 whitespace-nowrap">Rx Req</TableHead>
                <TableHead className="font-bold text-slate-800 whitespace-nowrap">Pack Size</TableHead>
                <TableHead className="font-bold text-slate-800 whitespace-nowrap">Pack Unit</TableHead>
                <TableHead className="font-bold text-slate-800 whitespace-nowrap">MRP (₹)</TableHead>
                <TableHead className="font-bold text-slate-800 whitespace-nowrap min-w-[160px]">Manufacturer</TableHead>
                <TableHead className="font-bold text-slate-800 whitespace-nowrap min-w-[160px]">Marketing Company</TableHead>
                <TableHead className="font-bold text-slate-800 whitespace-nowrap min-w-[160px]">Therapeutic Class</TableHead>
                <TableHead className="font-bold text-slate-800 whitespace-nowrap">Status</TableHead>
                <TableHead className="font-bold text-slate-800 whitespace-nowrap text-center">Source</TableHead>
                <TableHead className="font-bold text-slate-800 whitespace-nowrap text-center">Image</TableHead>
                <TableHead className="font-bold text-slate-800 text-right pr-4 whitespace-nowrap">Actions</TableHead>
              </TableRow>
            </TableHeader>

            <TableBody className="divide-y divide-slate-100">
              {loading ? (
                <TableRow>
                  <TableCell colSpan={20} className="h-40 text-center text-muted-foreground">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
                      <span>Loading catalogue records...</span>
                    </div>
                  </TableCell>
                </TableRow>
              ) : medicines.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={20} className="h-40 text-center text-muted-foreground">
                    <div className="flex flex-col items-center justify-center gap-1.5">
                      <Database className="h-8 w-8 text-slate-300" />
                      <p className="font-semibold text-slate-700">No catalogue medicines match your search criteria.</p>
                      <p className="text-xs text-muted-foreground">Try clearing filters or add a new medicine to the catalogue.</p>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                medicines.map((m, idx) => {
                  const isGeneric = (m.ethical_generic_classification || "").toLowerCase().includes("generic");

                  return (
                    <TableRow
                      key={m.medicine_id}
                      className="hover:bg-blue-50/40 transition-colors"
                    >
                      {/* # S.No */}
                      <TableCell className="px-3 text-center text-slate-500 font-medium tabular-nums">
                        {(page - 1) * pageSize + idx + 1}
                      </TableCell>

                      {/* 1. Medicine ID */}
                      <TableCell
                        className="font-mono font-semibold text-blue-600 cursor-pointer hover:underline whitespace-nowrap"
                        onClick={() => {
                          setDetailMedicine(m);
                          setOpenDetailModal(true);
                        }}
                      >
                        {m.medicine_id}
                      </TableCell>

                      {/* 2. Brand Name */}
                      <TableCell className="font-bold text-slate-900 whitespace-nowrap">
                        {m.brand_name}
                      </TableCell>

                      {/* 3. Types */}
                      <TableCell className="whitespace-nowrap">
                        {m.types ? (
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium ${m.types.toLowerCase().includes("capsule")
                              ? "bg-blue-100 text-blue-700"
                              : "bg-purple-100 text-purple-700"
                              }`}
                          >
                            {m.types}
                          </span>
                        ) : (
                          <span className="text-slate-400 font-mono">-</span>
                        )}
                      </TableCell>

                      {/* 4. Drug Composition */}
                      <TableCell className="text-slate-700">
                        {m.drug_composition || "-"}
                      </TableCell>

                      {/* 5. Strength */}
                      <TableCell className="font-medium text-slate-800 whitespace-nowrap">
                        {m.strength || "-"}
                      </TableCell>

                      {/* 6. Component in Pack */}
                      <TableCell className="text-slate-700 whitespace-nowrap">
                        {m.component_in_pack || "-"}
                      </TableCell>

                      {/* 7. Dosage Form */}
                      <TableCell className="text-slate-700 whitespace-nowrap">
                        {m.dosage_form || "-"}
                      </TableCell>

                      {/* 8. Classification */}
                      <TableCell className="whitespace-nowrap">
                        {isGeneric ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-blue-100 text-blue-800">
                            Generic
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-100 text-emerald-800">
                            Ethical / Branded
                          </span>
                        )}
                      </TableCell>

                      {/* 9. Prescription Requirement */}
                      <TableCell className="whitespace-nowrap">
                        {m.prescription_requirement ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                            {m.prescription_requirement}
                          </span>
                        ) : (
                          <span className="text-slate-400 font-mono">-</span>
                        )}
                      </TableCell>

                      {/* 10. Pack Size */}
                      <TableCell className="text-slate-700 whitespace-nowrap tabular-nums">
                        {m.pack_size || "-"}
                      </TableCell>

                      {/* 11. Pack Unit */}
                      <TableCell className="text-slate-700 whitespace-nowrap">
                        {m.pack_unit || "-"}
                      </TableCell>

                      {/* 12. MRP (INR) */}
                      <TableCell className="font-bold text-emerald-700 whitespace-nowrap tabular-nums">
                        {m.mrp_inr !== undefined && m.mrp_inr !== null
                          ? `₹${Number(m.mrp_inr).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                          : "-"}
                      </TableCell>

                      {/* 13. Manufacturer */}
                      <TableCell className="text-slate-700 whitespace-nowrap">
                        {m.manufacturer || "-"}
                      </TableCell>

                      {/* 14. Marketing Company */}
                      <TableCell className="text-slate-700 whitespace-nowrap">
                        {m.marketing_company || "-"}
                      </TableCell>

                      {/* 15. Therapeutic Class */}
                      <TableCell className="text-slate-700 whitespace-nowrap">
                        {m.therapeutic_class || "-"}
                      </TableCell>

                      {/* 16. Listing Status */}
                      <TableCell className="whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold ${(m.listing_status || "Active").toLowerCase() === "active"
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-slate-100 text-slate-700"
                            }`}
                        >
                          {m.listing_status || "Active"}
                        </span>
                      </TableCell>

                      {/* 17. Source Link */}
                      <TableCell className="text-center whitespace-nowrap">
                        {m.source_url ? (
                          <a
                            href={m.source_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="View Source Link"
                            className="inline-flex items-center justify-center h-6 w-6 rounded text-blue-600 hover:bg-blue-50 border border-blue-200/60 transition-colors"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        ) : (
                          <span className="text-slate-400 font-mono">-</span>
                        )}
                      </TableCell>

                      {/* 18. Image Link */}
                      <TableCell className="text-center whitespace-nowrap">
                        {m.image_link ? (
                          <a
                            href={m.image_link}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="View Product Image"
                            className="inline-flex items-center justify-center h-6 w-6 rounded text-emerald-600 hover:bg-emerald-50 border border-emerald-200/60 transition-colors"
                          >
                            <ImageIcon className="h-3.5 w-3.5" />
                          </a>
                        ) : (
                          <span className="text-slate-400 font-mono">-</span>
                        )}
                      </TableCell>

                      {/* Actions */}
                      <TableCell className="text-right pr-4 whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* Edit */}
                          <button
                            onClick={() => {
                              setEditingMedicine(m);
                              setOpenAddEditModal(true);
                            }}
                            className="p-1 rounded text-blue-600 hover:bg-blue-50 transition-colors"
                            title="Edit Medicine"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>

                          {/* View */}
                          <button
                            onClick={() => {
                              setDetailMedicine(m);
                              setOpenDetailModal(true);
                            }}
                            className="p-1 rounded text-slate-500 hover:bg-slate-100 transition-colors"
                            title="View Details"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>

                          {/* Delete */}
                          <button
                            onClick={() => setDeletingMedicine(m)}
                            className="p-1 rounded text-rose-600 hover:bg-rose-50 transition-colors"
                            title="Delete Medicine"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>

        {/* ── Pagination Footer ─────────────────────────────────────────────── */}
        <div className="p-3 border-t border-slate-200 flex items-center justify-between flex-wrap gap-2 text-xs">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="h-8 px-3 gap-1 text-xs border-slate-300"
          >
            <ChevronLeft className="h-3.5 w-3.5" /> Previous
          </Button>

          <div className="flex items-center gap-1">
            {paginationRange.map((item, i) =>
              typeof item === "number" ? (
                <button
                  key={i}
                  onClick={() => setPage(item)}
                  className={`h-8 w-8 rounded text-xs font-semibold transition-colors ${page === item
                    ? "bg-[#1E60F2] text-white"
                    : "text-slate-700 hover:bg-slate-100"
                    }`}
                >
                  {item}
                </button>
              ) : (
                <span key={i} className="px-1 text-slate-400 font-bold">
                  ...
                </span>
              )
            )}
          </div>

          <Button
            variant="outline"
            size="sm"
            disabled={page >= totalPages || loading}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="h-8 px-3 gap-1 text-xs border-slate-300"
          >
            Next <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </Card>

      {/* ── Add / Edit Modal ────────────────────────────────────────────────── */}
      {openAddEditModal && (
        <AddEditCatalogueModal
          open={openAddEditModal}
          onOpenChange={setOpenAddEditModal}
          medicine={editingMedicine}
          onSuccess={() => {
            loadData();
            loadMetrics();
            loadFilterOptions();
          }}
        />
      )}

      {/* ── View Detail Modal ───────────────────────────────────────────────── */}
      {openDetailModal && detailMedicine && (
        <CatalogueDetailModal
          open={openDetailModal}
          onOpenChange={setOpenDetailModal}
          medicine={detailMedicine}
        />
      )}

      {/* ── Delete Confirmation Dialog ──────────────────────────────────────── */}
      <Dialog open={!!deletingMedicine} onOpenChange={(v) => !v && setDeletingMedicine(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Trash2 className="h-4 w-4 text-rose-600" /> Confirm Deletion
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground mt-1">
              Are you sure you want to remove{" "}
              <strong className="text-slate-900">{deletingMedicine?.brand_name}</strong> (
              <span className="font-mono text-xs">{deletingMedicine?.medicine_id}</span>) from the
              global medicine catalogue?
            </DialogDescription>
          </DialogHeader>

          <DialogFooter className="gap-2 sm:gap-0 mt-3">
            <Button
              variant="outline"
              size="sm"
              disabled={isDeleting}
              onClick={() => setDeletingMedicine(null)}
              className="text-xs"
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={isDeleting}
              onClick={handleConfirmDelete}
              className="bg-rose-600 hover:bg-rose-700 text-white text-xs gap-1.5 font-semibold"
            >
              {isDeleting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
              Delete Medicine
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Reset Entire Catalogue Warning Modal ────────────────────────────── */}
      <Dialog open={openResetModal} onOpenChange={(v) => !isResetting && setOpenResetModal(v)}>
        <DialogContent className="max-w-lg p-6">
          <DialogHeader>
            <div className="flex items-center gap-3 text-rose-600 mb-1">
              <div className="h-10 w-10 rounded-full bg-rose-100 flex items-center justify-center shrink-0">
                <AlertOctagon className="h-6 w-6 text-rose-600" />
              </div>
              <div>
                <DialogTitle className="text-lg font-bold text-rose-700">
                  Reset Global Medicine Catalogue
                </DialogTitle>
                <span className="text-[11px] font-semibold text-rose-500 uppercase tracking-wider">
                  Irreversible Destructive Action
                </span>
              </div>
            </div>

            <DialogDescription className="text-xs text-slate-700 space-y-2 mt-2 leading-relaxed">
              <p>
                This operation will <strong>permanently purge all medicine catalogue records</strong> from the central master database.
              </p>
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-900 text-xs flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  <strong>Tenant Shop Isolation Guaranteed:</strong> This reset strictly affects the global central medicine database. It will <strong>NOT</strong> touch individual pharmacy shop inventory, sales, purchases, or billing records.
                </span>
              </div>
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 border-y border-slate-100 my-2">
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                Type <span className="font-mono text-rose-600 font-bold">RESET MEDICINE CATALOGUE</span> to confirm:
              </label>
              <Input
                value={resetPhraseInput}
                onChange={(e) => setResetPhraseInput(e.target.value)}
                placeholder="RESET MEDICINE CATALOGUE"
                disabled={isResetting}
                className="font-mono text-xs tracking-wider"
              />
            </div>

            <label className="flex items-start gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                id="reset-confirm-checkbox"
                checked={resetCheckbox}
                onChange={(e) => setResetCheckbox(e.target.checked)}
                disabled={isResetting}
                className="h-4 w-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500 mt-0.5"
              />
              <span className="text-xs text-slate-600">
                I understand this will permanently delete all global medicine catalogue records and cannot be undone.
              </span>
            </label>
          </div>

          <DialogFooter className="gap-2 sm:gap-0 border-t border-slate-100 pt-3">
            <Button
              variant="outline"
              size="sm"
              disabled={isResetting}
              onClick={() => setOpenResetModal(false)}
              className="text-xs"
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={
                isResetting ||
                resetPhraseInput.trim() !== "RESET MEDICINE CATALOGUE" ||
                !resetCheckbox
              }
              onClick={handleExecuteReset}
              className="bg-rose-600 hover:bg-rose-700 text-white text-xs gap-1.5 font-bold shadow-xs disabled:opacity-50"
            >
              {isResetting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Resetting Catalogue...
                </>
              ) : (
                <>
                  <Trash2 className="h-3.5 w-3.5" /> Execute Permanent Reset
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Import Modal (for programmatic triggers) ─────────────────────────── */}
      <CatalogueImportModal
        open={openImportModal}
        onOpenChange={setOpenImportModal}
        onSuccess={() => {
          loadData();
          loadMetrics();
          loadFilterOptions();
        }}
      />
    </div>
  );
}
