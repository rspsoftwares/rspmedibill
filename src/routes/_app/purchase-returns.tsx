import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Search, RefreshCcw, RotateCcw, ChevronDown, ChevronUp, AlertCircle,
  Truck, ArrowDownLeft, CheckCircle2, ShieldAlert, FileText, Calendar,
  Clock, PackageCheck, AlertTriangle, Layers,
} from "lucide-react";
import { actions, useStore } from "@/lib/store";
import type { Purchase, PurchaseReturn } from "@/lib/store";
import { cn } from "@/lib/utils";
import { getUser } from "@/lib/auth";
import { ExpandableMobileCard } from "@/components/app/ResponsiveUI";
import { toast } from "sonner";

export const Route = createFileRoute("/_app/purchase-returns")({
  head: () => ({ meta: [{ title: "Purchase Returns · RSP Medical Billing" }] }),
  component: PurchaseReturnsPage,
});

// ─── Types ────────────────────────────────────────────────────────────────────

type ReturnItemState = {
  medicineId: string;
  medicineName: string;
  manufacturer: string;
  batch: string;
  expiry: string;
  originalQty: number; // purchased qty
  alreadyReturnedQty: number; // already returned previously
  returnableQty: number; // originalQty - alreadyReturnedQty
  currentStock: number; // stock currently on hand
  returnQty: number;
  purchaseRate: number;
  gst: number;
  selected: boolean;
};

const COMMON_REASONS = [
  "Near Expiry / Expired Stock",
  "Damaged Goods on Delivery",
  "Batch Recall / Manufacturer Defect",
  "Wrong Medicine / Strength Supplied",
  "Excess Stock / Overstocked Quantity",
  "Price Discrepancy / Rate Error",
  "Short Expiry Delivered",
];

// ─── Component ────────────────────────────────────────────────────────────────

function PurchaseReturnsPage() {
  const purchases = useStore((s) => s.purchases || []);
  const purchaseReturns = useStore((s) => s.purchaseReturns || []);
  const medicines = useStore((s) => s.medicines || []);
  const suppliers = useStore((s) => s.suppliers || []);
  const [currentUser, setCurrentUser] = useState<ReturnType<typeof getUser>>(null);

  // Tab View: Eligible Invoices vs Return History
  const [activeTab, setActiveTab] = useState<"eligible_invoices" | "return_history">("eligible_invoices");

  // Filters for Eligible Invoices Tab
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const [supplierFilter, setSupplierFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("");
  const [expiryFilter, setExpiryFilter] = useState<"all" | "expired" | "near_expiry">("all");
  const [returnStatusFilter, setReturnStatusFilter] = useState<"all" | "eligible" | "partial" | "full">("all");

  // Filters for Return History Tab
  const [historySearch, setHistorySearch] = useState("");
  const [historySupplierFilter, setHistorySupplierFilter] = useState("all");
  const [historyDateFilter, setHistoryDateFilter] = useState("");
  const [expandedReturn, setExpandedReturn] = useState<string | null>(null);

  // Modal: Multiple Medicine Selection
  const [returnDialogOpen, setReturnDialogOpen] = useState(false);
  const [selectedPurchase, setSelectedPurchase] = useState<Purchase | null>(null);
  const [returnItems, setReturnItems] = useState<ReturnItemState[]>([]);
  const [reason, setReason] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setCurrentUser(getUser());
    actions.syncPurchases();
    actions.syncPurchaseReturns();
    actions.syncMedicines();
    actions.syncSuppliers();
  }, []);

  const rawRole = ((currentUser?.role as string) || "").trim();
  const userRole = rawRole.toUpperCase();
  const isShopAdmin =
    userRole === "ADMIN" ||
    userRole === "OWNER" ||
    userRole === "SHOP_ADMIN" ||
    rawRole === "Shop Admin" ||
    rawRole === "Admin";

  // Supplier lookup map
  const supplierPhoneMap = useMemo(() => {
    const map = new Map<string, string>();
    suppliers.forEach((s) => {
      if (s.id && s.phone) map.set(s.id, s.phone);
      if (s.name && s.phone) map.set(s.name.toLowerCase().trim(), s.phone);
    });
    return map;
  }, [suppliers]);

  // Enriched purchase invoices with return statistics
  const enrichedPurchases = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const nearExpiryDate = new Date();
    nearExpiryDate.setDate(nearExpiryDate.getDate() + 90);
    const nearExpiryStr = nearExpiryDate.toISOString().slice(0, 10);

    return purchases.map((p) => {
      const invId = p.invoiceNo || p.id;
      const phone =
        (p.supplierId && supplierPhoneMap.get(p.supplierId)) ||
        (p.supplier && supplierPhoneMap.get(p.supplier.toLowerCase().trim())) ||
        "";

      let totalPurchasedUnits = 0;
      let totalReturnedUnits = 0;
      let hasExpired = false;
      let hasNearExpiry = false;

      (p.items || []).forEach((it) => {
        const qty = Number(it.qty) || 0;
        totalPurchasedUnits += qty;

        if (it.expiry) {
          if (it.expiry <= today) hasExpired = true;
          else if (it.expiry <= nearExpiryStr) hasNearExpiry = true;
        }

        // Calculate already returned for this item across purchase returns
        const alreadyReturned = purchaseReturns
          .filter((pr) => pr.originalPurchaseId === invId || pr.originalPurchaseId === p.id)
          .flatMap((pr) => pr.items || [])
          .filter((retIt) => {
            const matchName = retIt.medicineName.toLowerCase() === it.name.toLowerCase();
            const matchBatch = !it.batch || retIt.batch === it.batch;
            return matchName && matchBatch;
          })
          .reduce((sum, retIt) => sum + (Number(retIt.returnedQty) || 0), 0);

        totalReturnedUnits += alreadyReturned;
      });

      let returnStatus: "eligible" | "partial" | "full" = "eligible";
      if (totalPurchasedUnits > 0 && totalReturnedUnits >= totalPurchasedUnits) {
        returnStatus = "full";
      } else if (totalReturnedUnits > 0) {
        returnStatus = "partial";
      }

      return {
        ...p,
        phone,
        totalPurchasedUnits,
        totalReturnedUnits,
        remainingReturnableUnits: Math.max(0, totalPurchasedUnits - totalReturnedUnits),
        returnStatus,
        hasExpired,
        hasNearExpiry,
      };
    });
  }, [purchases, purchaseReturns, supplierPhoneMap]);

  // Filtered Eligible Purchase Invoices
  const filteredPurchases = useMemo(() => {
    return enrichedPurchases.filter((p) => {
      // Return status filter
      if (returnStatusFilter !== "all" && p.returnStatus !== returnStatusFilter) return false;

      // Supplier filter
      if (supplierFilter !== "all") {
        const matchSup =
          p.supplierId === supplierFilter ||
          (p.supplier && p.supplier.toLowerCase().trim() === supplierFilter.toLowerCase().trim());
        if (!matchSup) return false;
      }

      // Date filter
      if (dateFilter && p.date && !p.date.startsWith(dateFilter)) {
        return false;
      }

      // Expiry filter
      if (expiryFilter === "expired" && !p.hasExpired) return false;
      if (expiryFilter === "near_expiry" && !p.hasNearExpiry && !p.hasExpired) return false;

      // Free Search: Supplier Name, Supplier Phone, Invoice Number
      if (invoiceSearch.trim()) {
        const q = invoiceSearch.toLowerCase().trim();
        const matchInv = (p.invoiceNo && p.invoiceNo.toLowerCase().includes(q)) || p.id.toLowerCase().includes(q);
        const matchSupName = p.supplier && p.supplier.toLowerCase().includes(q);
        const matchPhone = p.phone && p.phone.includes(q);
        const matchMed = (p.items || []).some((it) => it.name.toLowerCase().includes(q) || it.batch?.toLowerCase().includes(q));
        if (!matchInv && !matchSupName && !matchPhone && !matchMed) return false;
      }

      return true;
    });
  }, [enrichedPurchases, returnStatusFilter, supplierFilter, dateFilter, expiryFilter, invoiceSearch]);

  // Open Return Modal with specific invoice
  function handleInitiateReturn(p: Purchase) {
    if (!isShopAdmin) {
      toast.error("Access Denied: Only authorized Shop Admin accounts can initiate or approve purchase returns.");
      return;
    }

    setSelectedPurchase(p);

    // Prepare return items with remaining returnable quantity and latest stock count
    const lines: ReturnItemState[] = (p.items || []).map((it) => {
      const med =
        medicines.find(
          (m) =>
            m.name.toLowerCase() === it.name.toLowerCase() &&
            (!it.batch || m.batch.toLowerCase() === it.batch.toLowerCase())
        ) || medicines.find((m) => m.name.toLowerCase() === it.name.toLowerCase());

      const origQty = Number(it.qty) || 0;
      const invRef = p.invoiceNo || p.id;

      // Total already returned for this specific item
      const alreadyReturned = purchaseReturns
        .filter((pr) => pr.originalPurchaseId === invRef || pr.originalPurchaseId === p.id)
        .flatMap((pr) => pr.items || [])
        .filter((retIt) => {
          const matchMedId = med && retIt.medicineId === med.id;
          const matchName = retIt.medicineName.toLowerCase() === it.name.toLowerCase();
          const matchBatch = !it.batch || retIt.batch === it.batch;
          return matchMedId || (matchName && matchBatch);
        })
        .reduce((sum, retIt) => sum + (Number(retIt.returnedQty) || 0), 0);

      const returnable = Math.max(0, origQty - alreadyReturned);
      const currentStockOnHand = Number(med?.stock) || 0;

      return {
        medicineId: med?.id || "",
        medicineName: it.name,
        manufacturer: med?.company || "",
        batch: it.batch || med?.batch || "",
        expiry: it.expiry || med?.expiry || "",
        originalQty: origQty,
        alreadyReturnedQty: alreadyReturned,
        returnableQty: returnable,
        currentStock: currentStockOnHand,
        returnQty: 0,
        purchaseRate: Number(it.rate) || 0,
        gst: Number(it.gst) || 0,
        selected: false,
      };
    });

    setReturnItems(lines);
    setReason("");
    setReturnDialogOpen(true);
  }

  // Toggle single item selection
  function toggleItem(index: number) {
    setReturnItems((prev) =>
      prev.map((item, i) => {
        if (i !== index) return item;
        const nextSel = !item.selected;
        const maxCanReturn = Math.min(item.returnableQty, item.currentStock);
        return {
          ...item,
          selected: nextSel,
          returnQty: nextSel && item.returnQty === 0 ? Math.min(1, maxCanReturn) : item.returnQty,
        };
      })
    );
  }

  // Update item return quantity (capped at min(returnableQty, currentStock))
  function setItemReturnQty(index: number, val: number) {
    setReturnItems((prev) =>
      prev.map((item, i) => {
        if (i !== index) return item;
        const maxCanReturn = Math.min(item.returnableQty, item.currentStock);
        const clamped = Math.max(0, Math.min(val, maxCanReturn));
        return {
          ...item,
          returnQty: clamped,
          selected: clamped > 0,
        };
      })
    );
  }

  // "Full Return" action: select all remaining returnable units
  function handleSelectFullReturn() {
    setReturnItems((prev) =>
      prev.map((item) => {
        const maxCanReturn = Math.min(item.returnableQty, item.currentStock);
        return {
          ...item,
          selected: maxCanReturn > 0,
          returnQty: maxCanReturn,
        };
      })
    );
    toast.info("Selected full remaining returnable quantities for all items");
  }

  // Calculated totals of selected items
  const activeReturnSummary = useMemo(() => {
    const selected = returnItems.filter((it) => it.selected && it.returnQty > 0);
    const subTotal = selected.reduce((sum, it) => sum + it.returnQty * it.purchaseRate, 0);
    const gstTotal = selected.reduce(
      (sum, it) => sum + it.returnQty * it.purchaseRate * (it.gst / 100),
      0
    );
    const grandTotal = subTotal + gstTotal;
    const totalUnits = selected.reduce((sum, it) => sum + it.returnQty, 0);
    return { items: selected, subTotal, gstTotal, grandTotal, totalUnits };
  }, [returnItems]);

  // Confirm Return: Revalidates stock, deducts inventory, records debit note
  async function handleConfirmReturn() {
    if (!isShopAdmin) {
      toast.error("Access Denied: Only authorized Shop Admin accounts can confirm purchase returns.");
      return;
    }

    if (!selectedPurchase) {
      toast.error("Please select an original invoice");
      return;
    }
    if (activeReturnSummary.items.length === 0) {
      toast.error("Select at least one medicine item to return");
      return;
    }
    if (!reason.trim()) {
      toast.error("Return reason is mandatory");
      return;
    }

    // Revalidate live stock & returnable quantities
    for (const it of activeReturnSummary.items) {
      if (it.returnQty > it.returnableQty) {
        toast.error(
          `Return quantity for ${it.medicineName} (${it.returnQty}) cannot exceed remaining returnable quantity (${it.returnableQty})!`
        );
        return;
      }

      // Check current in-store stock
      const liveMed = medicines.find(
        (m) =>
          (it.medicineId && m.id === it.medicineId) ||
          (m.name.toLowerCase() === it.medicineName.toLowerCase() && m.batch === it.batch)
      );
      const liveStock = liveMed ? Number(liveMed.stock) || 0 : 0;
      if (it.returnQty > liveStock) {
        toast.error(
          `Cannot return ${it.returnQty} units of ${it.medicineName}. Only ${liveStock} units currently in stock!`
        );
        return;
      }
    }

    setIsSaving(true);
    const toastId = toast.loading("Processing supplier return & debit note...");
    try {
      const res = await actions.createPurchaseReturn(
        {
          originalPurchaseId: selectedPurchase.invoiceNo || selectedPurchase.id,
          supplierId: selectedPurchase.supplierId ?? null,
          supplierName: selectedPurchase.supplier,
          returnItems: activeReturnSummary.items.map((it) => ({
            medicineId: it.medicineId,
            medicineName: it.medicineName,
            batch: it.batch,
            expiry: it.expiry,
            returnedQty: it.returnQty,
            originalQty: it.originalQty,
            purchaseRate: it.purchaseRate,
            gst: it.gst,
            returnAmount: +(it.returnQty * it.purchaseRate * (1 + it.gst / 100)).toFixed(2),
          })),
          reason: reason.trim(),
        },
        currentUser
          ? { id: currentUser.id, name: currentUser.name }
          : { id: "admin", name: "Shop Admin" }
      );

      if (res.error && !res.permissionDenied) {
        toast.error(`Purchase return could not be saved: ${res.error}`, { id: toastId });
        return;
      }

      toast.success(
        `Supplier Return Debit Note ${res.ret.returnNo} created! Stock decreased for ${activeReturnSummary.totalUnits} units.`,
        { id: toastId }
      );

      setReturnDialogOpen(false);
      setSelectedPurchase(null);
      setReturnItems([]);
      setReason("");
      actions.syncMedicines();
      actions.syncPurchaseReturns();
      setActiveTab("return_history");
    } catch (err: any) {
      toast.error(err?.message || "Failed to process return", { id: toastId });
    } finally {
      setIsSaving(false);
    }
  }

  // Filtered History
  const filteredHistory = useMemo(() => {
    const q = historySearch.toLowerCase().trim();
    return purchaseReturns.filter((r) => {
      if (historySupplierFilter !== "all") {
        const matchesSupplier =
          r.supplierId === historySupplierFilter ||
          (r.supplierName &&
            r.supplierName.toLowerCase().trim() === historySupplierFilter.toLowerCase().trim());
        if (!matchesSupplier) return false;
      }

      if (historyDateFilter && r.returnDate) {
        if (!r.returnDate.startsWith(historyDateFilter)) return false;
      }

      if (!q) return true;

      const basicMatch =
        (r.returnNo && r.returnNo.toLowerCase().includes(q)) ||
        (r.supplierName && r.supplierName.toLowerCase().includes(q)) ||
        (r.originalPurchaseId && r.originalPurchaseId.toLowerCase().includes(q)) ||
        (r.reason && r.reason.toLowerCase().includes(q));

      const itemMatch = (r.items || []).some(
        (it) =>
          (it.medicineName && it.medicineName.toLowerCase().includes(q)) ||
          (it.batch && it.batch.toLowerCase().includes(q))
      );

      return basicMatch || itemMatch;
    });
  }, [purchaseReturns, historySupplierFilter, historyDateFilter, historySearch]);

  const totalReturnValue = purchaseReturns.reduce((sum, r) => sum + (Number(r.returnAmount) || 0), 0);
  const totalReturnGst = purchaseReturns.reduce((sum, r) => sum + (Number(r.gstAmount) || 0), 0);

  return (
    <div className="p-3 sm:p-4 lg:p-6 space-y-5 sm:space-y-6 max-w-7xl mx-auto">
      {/* ── Page Header ──────────────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <RotateCcw className="h-6 w-6 text-primary" /> Purchase Returns & Debit Notes
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Return damaged, near-expiry, or excess medicines to suppliers with automatic inventory deduction and debit note vouchers.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              actions.syncPurchases();
              actions.syncPurchaseReturns();
              actions.syncMedicines();
              toast.success("Synchronized with database");
            }}
            className="gap-1.5 text-xs"
          >
            <RefreshCcw className="h-3.5 w-3.5" /> Refresh
          </Button>
        </div>
      </div>

      {/* ── KPI Cards ───────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-4 bg-card/60 backdrop-blur border">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              Total Supplier Returns
            </span>
            <RotateCcw className="h-4 w-4 text-primary opacity-80" />
          </div>
          <div className="mt-2 text-2xl font-bold">{purchaseReturns.length}</div>
          <div className="text-xs text-muted-foreground mt-1">Processed supplier return debit vouchers</div>
        </Card>

        <Card className="p-4 bg-card/60 backdrop-blur border">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              Return Value (Debit Total)
            </span>
            <ArrowDownLeft className="h-4 w-4 text-emerald-600 opacity-80" />
          </div>
          <div className="mt-2 text-2xl font-bold text-foreground tabular-nums">
            ₹{totalReturnValue.toFixed(2)}
          </div>
          <div className="text-xs text-muted-foreground mt-1">Total credit receivable from suppliers</div>
        </Card>

        <Card className="p-4 bg-card/60 backdrop-blur border">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              Reversed GST
            </span>
            <AlertCircle className="h-4 w-4 text-amber-500 opacity-80" />
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-600 tabular-nums">
            ₹{totalReturnGst.toFixed(2)}
          </div>
          <div className="text-xs text-muted-foreground mt-1">Input tax credit reversals</div>
        </Card>
      </div>

      {/* ── Authorization Notice Banner ─────────────────────────────────────── */}
      {!isShopAdmin && (
        <Card className="p-3.5 bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 flex items-center gap-3 text-xs text-amber-900 dark:text-amber-200">
          <ShieldAlert className="h-5 w-5 text-amber-600 shrink-0" />
          <span>
            <strong>Role Restriction:</strong> You are logged in with employee permissions. Only authorized <strong>Shop Admin</strong> accounts can initiate or confirm purchase returns to suppliers.
          </span>
        </Card>
      )}

      {/* ── Tab Switcher: Eligible Invoices vs Return History ───────────────── */}
      <div className="flex flex-wrap items-center gap-2 border-b pb-2">
        <Button
          variant={activeTab === "eligible_invoices" ? "default" : "ghost"}
          size="sm"
          onClick={() => setActiveTab("eligible_invoices")}
          className={cn(
            "gap-2 text-xs",
            activeTab === "eligible_invoices" && "bg-primary text-primary-foreground font-semibold"
          )}
        >
          <PackageCheck className="h-4 w-4" /> 1. Eligible Purchase Invoices ({filteredPurchases.length})
        </Button>

        <Button
          variant={activeTab === "return_history" ? "default" : "ghost"}
          size="sm"
          onClick={() => setActiveTab("return_history")}
          className={cn(
            "gap-2 text-xs",
            activeTab === "return_history" && "bg-primary text-primary-foreground font-semibold"
          )}
        >
          <FileText className="h-4 w-4" /> 2. Processed Return Vouchers & Debit Notes ({filteredHistory.length})
        </Button>
      </div>

      {/* ── TAB 1: ELIGIBLE PURCHASE INVOICES ───────────────────────────────── */}
      {activeTab === "eligible_invoices" && (
        <div className="space-y-4">
          {/* Filters Bar for Invoices */}
          <Card className="p-3.5 border bg-muted/30">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              {/* Search Query */}
              <div className="relative lg:col-span-2">
                <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Search supplier name, phone, invoice #, medicine..."
                  value={invoiceSearch}
                  onChange={(e) => setInvoiceSearch(e.target.value)}
                  className="pl-9 h-9 text-xs bg-background"
                />
              </div>

              {/* Supplier Filter */}
              <div>
                <Select value={supplierFilter} onValueChange={setSupplierFilter}>
                  <SelectTrigger className="h-9 text-xs bg-background">
                    <SelectValue placeholder="All Suppliers" />
                  </SelectTrigger>
                  <SelectContent className="max-h-56">
                    <SelectItem value="all">All Suppliers</SelectItem>
                    {suppliers.map((s) => (
                      <SelectItem key={s.id} value={s.id || s.name}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Return Status Filter */}
              <div>
                <Select value={returnStatusFilter} onValueChange={(v: any) => setReturnStatusFilter(v)}>
                  <SelectTrigger className="h-9 text-xs bg-background">
                    <SelectValue placeholder="All Return Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Status</SelectItem>
                    <SelectItem value="eligible">Return Eligible (Full Stock)</SelectItem>
                    <SelectItem value="partial">Partially Returned</SelectItem>
                    <SelectItem value="full">Fully Returned</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Expiry Filter */}
              <div>
                <Select value={expiryFilter} onValueChange={(v: any) => setExpiryFilter(v)}>
                  <SelectTrigger className="h-9 text-xs bg-background">
                    <SelectValue placeholder="All Expiry Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Expiry</SelectItem>
                    <SelectItem value="near_expiry">Has Near Expiry (&lt;90 days)</SelectItem>
                    <SelectItem value="expired">Has Expired Items</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </Card>

          {/* Mobile Eligible Purchase Cards (< md) */}
          <div className="md:hidden space-y-2.5">
            {filteredPurchases.length === 0 ? (
              <Card className="p-8 text-center text-xs text-muted-foreground">
                No purchase invoices found matching your search and filter criteria.
              </Card>
            ) : (
              filteredPurchases.map((p) => {
                const isFullyReturned = p.returnStatus === "full";
                return (
                  <ExpandableMobileCard
                    key={p.id}
                    title={p.supplier}
                    subtitle={`Inv: ${p.invoiceNo || p.id} · ${p.date}`}
                    badge={
                      p.returnStatus === "full" ? (
                        <Badge variant="outline" className="text-[10px] bg-slate-100 text-slate-700">Fully Returned</Badge>
                      ) : p.returnStatus === "partial" ? (
                        <Badge variant="outline" className="text-[10px] bg-amber-50 text-amber-700 border-amber-200">Partial</Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px] bg-emerald-50 text-emerald-700 border-emerald-200">Eligible</Badge>
                      )
                    }
                    primaryMetric={`₹${Number(p.total || 0).toFixed(2)}`}
                    secondaryMetric={`${p.remainingReturnableUnits} returnable`}
                    meta={[
                      { label: "Purchased", value: String(p.totalPurchasedUnits) },
                      { label: "Returned", value: String(p.totalReturnedUnits) },
                    ]}
                    actions={
                      <Button
                        size="sm"
                        disabled={!isShopAdmin || isFullyReturned || p.remainingReturnableUnits <= 0}
                        onClick={() => handleInitiateReturn(p)}
                        className="h-7 px-2.5 text-[11px] gap-1 bg-primary text-primary-foreground"
                      >
                        <RotateCcw className="h-3 w-3" /> Return Items
                      </Button>
                    }
                    details={
                      <div className="space-y-1">
                        {(p.items || []).map((it, idx) => (
                          <div key={idx} className="flex justify-between text-[11px]">
                            <span className="font-medium truncate mr-2">{it.name}</span>
                            <span className="font-mono text-muted-foreground shrink-0">B:{it.batch}</span>
                          </div>
                        ))}
                      </div>
                    }
                  />
                );
              })
            )}
          </div>

          {/* Invoices Table (Desktop md+) */}
          <Card className="hidden md:block overflow-hidden border shadow-sm">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50 text-xs">
                    <TableHead className="font-semibold">Invoice #</TableHead>
                    <TableHead className="font-semibold">Date</TableHead>
                    <TableHead className="font-semibold">Supplier Name & Phone</TableHead>
                    <TableHead className="font-semibold">Medicines & Batches</TableHead>
                    <TableHead className="text-center font-semibold">Purchased Units</TableHead>
                    <TableHead className="text-center font-semibold">Already Returned</TableHead>
                    <TableHead className="text-center font-semibold">Remaining Returnable</TableHead>
                    <TableHead className="text-right font-semibold">Total Invoice</TableHead>
                    <TableHead className="text-center font-semibold">Status</TableHead>
                    <TableHead className="text-right font-semibold">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredPurchases.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={10} className="text-center py-12 text-muted-foreground text-xs">
                        No purchase invoices found matching your search and filter criteria.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredPurchases.map((p) => {
                      const isFullyReturned = p.returnStatus === "full";
                      return (
                        <TableRow key={p.id} className="text-xs hover:bg-muted/30 transition-colors">
                          <TableCell className="font-mono font-medium text-foreground">
                            {p.invoiceNo || p.id}
                          </TableCell>

                          <TableCell className="font-mono text-muted-foreground whitespace-nowrap">
                            {p.date}
                          </TableCell>

                          <TableCell>
                            <div className="font-semibold text-foreground">{p.supplier}</div>
                            {p.phone && (
                              <div className="text-[11px] text-muted-foreground font-mono">
                                📞 {p.phone}
                              </div>
                            )}
                          </TableCell>

                          <TableCell className="max-w-[260px]">
                            <div className="space-y-1">
                              {(p.items || []).slice(0, 3).map((it, idx) => (
                                <div key={idx} className="flex items-center justify-between text-[11px]">
                                  <span className="font-medium truncate mr-2">{it.name}</span>
                                  <span className="text-muted-foreground font-mono shrink-0">
                                    B:{it.batch} · Exp:{it.expiry || "—"}
                                  </span>
                                </div>
                              ))}
                              {(p.items || []).length > 3 && (
                                <div className="text-[10px] text-muted-foreground italic">
                                  +{(p.items || []).length - 3} more items
                                </div>
                              )}
                            </div>
                          </TableCell>

                          <TableCell className="text-center font-medium tabular-nums">
                            {p.totalPurchasedUnits}
                          </TableCell>

                          <TableCell className="text-center tabular-nums text-muted-foreground">
                            {p.totalReturnedUnits > 0 ? (
                              <span className="text-amber-600 font-semibold">{p.totalReturnedUnits}</span>
                            ) : (
                              "0"
                            )}
                          </TableCell>

                          <TableCell className="text-center tabular-nums font-bold">
                            <span
                              className={cn(
                                "px-2 py-0.5 rounded text-[11px]",
                                p.remainingReturnableUnits > 0
                                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                                  : "bg-muted text-muted-foreground"
                              )}
                            >
                              {p.remainingReturnableUnits}
                            </span>
                          </TableCell>

                          <TableCell className="text-right font-bold tabular-nums text-foreground">
                            ₹{Number(p.total || 0).toFixed(2)}
                          </TableCell>

                          <TableCell className="text-center">
                            {p.returnStatus === "full" ? (
                              <Badge variant="outline" className="text-[10px] bg-slate-100 text-slate-700">
                                Fully Returned
                              </Badge>
                            ) : p.returnStatus === "partial" ? (
                              <Badge variant="outline" className="text-[10px] bg-amber-50 text-amber-700 border-amber-200">
                                Partially Returned
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="text-[10px] bg-emerald-50 text-emerald-700 border-emerald-200">
                                Return Eligible
                              </Badge>
                            )}
                          </TableCell>

                          <TableCell className="text-right">
                            <Button
                              size="sm"
                              disabled={!isShopAdmin || isFullyReturned || p.remainingReturnableUnits <= 0}
                              onClick={() => handleInitiateReturn(p)}
                              className="h-7 px-2.5 text-xs gap-1 shadow-sm bg-primary text-primary-foreground disabled:opacity-50"
                            >
                              <RotateCcw className="h-3 w-3" /> Return Items
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </Card>
        </div>
      )}

      {/* ── TAB 2: PROCESSED RETURN VOUCHERS & DEBIT NOTES ──────────────────── */}
      {activeTab === "return_history" && (
        <Card className="overflow-hidden border shadow-sm">
          <div className="p-3.5 bg-muted/40 border-b flex items-center justify-between flex-wrap gap-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 w-full max-w-2xl">
              <div className="relative">
                <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Search Return #, Supplier, Invoice, Medicine..."
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  className="pl-9 h-9 text-xs bg-background"
                />
              </div>

              <div>
                <Select value={historySupplierFilter} onValueChange={setHistorySupplierFilter}>
                  <SelectTrigger className="h-9 text-xs bg-background">
                    <SelectValue placeholder="All Suppliers" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Suppliers</SelectItem>
                    {suppliers.map((s) => (
                      <SelectItem key={s.id} value={s.id || s.name}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center gap-1.5">
                <Input
                  type="date"
                  value={historyDateFilter}
                  onChange={(e) => setHistoryDateFilter(e.target.value)}
                  className="h-9 text-xs bg-background"
                />
                {historyDateFilter && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setHistoryDateFilter("")}
                    className="h-9 px-2 text-xs"
                  >
                    Clear
                  </Button>
                )}
              </div>
            </div>
          </div>

          {/* Mobile Return Vouchers (< md) */}
          <div className="md:hidden p-3 space-y-2.5">
            {filteredHistory.length === 0 ? (
              <div className="rounded-lg border border-dashed py-10 text-center text-xs text-muted-foreground">
                No supplier return debit note records found.
              </div>
            ) : (
              filteredHistory.map((ret) => {
                const dateStr = ret.returnDate ? ret.returnDate.slice(0, 10) : "";
                return (
                  <ExpandableMobileCard
                    key={ret.id}
                    title={ret.returnNo || ret.id}
                    subtitle={`${ret.supplierName || "Supplier"} · Inv: ${ret.originalPurchaseId}`}
                    primaryMetric={`₹${Number(ret.returnAmount || 0).toFixed(2)}`}
                    secondaryMetric={dateStr}
                    meta={[
                      { label: "Items", value: String((ret.items || []).length) },
                      { label: "GST Reversed", value: `₹${Number(ret.gstAmount || 0).toFixed(2)}` },
                    ]}
                    details={
                      <div className="space-y-1.5">
                        <div>
                          <span className="text-[10px] text-slate-400 uppercase block">Reason</span>
                          <span className="text-slate-700">{ret.reason || "—"}</span>
                        </div>
                        {(ret.items || []).map((it, idx) => (
                          <div key={idx} className="flex justify-between text-[11px] border-t pt-1">
                            <span className="font-medium truncate mr-2">{it.medicineName} ({it.returnedQty})</span>
                            <span className="font-mono shrink-0">₹{Number(it.returnAmount || 0).toFixed(2)}</span>
                          </div>
                        ))}
                      </div>
                    }
                  />
                );
              })
            )}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/50 text-xs">
                  <TableHead className="w-8"></TableHead>
                  <TableHead className="font-semibold">Return Voucher #</TableHead>
                  <TableHead className="font-semibold">Date</TableHead>
                  <TableHead className="font-semibold">Supplier Name</TableHead>
                  <TableHead className="font-semibold">Original Invoice</TableHead>
                  <TableHead className="text-center font-semibold">Items Count</TableHead>
                  <TableHead className="text-right font-semibold">Debit Total</TableHead>
                  <TableHead className="text-right font-semibold">Reversed GST</TableHead>
                  <TableHead className="font-semibold">Reason</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredHistory.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} className="text-center py-12 text-muted-foreground text-xs">
                      No supplier return debit note records found.
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredHistory.map((ret) => {
                    const isExpanded = expandedReturn === ret.id;
                    const dateStr = ret.returnDate ? ret.returnDate.slice(0, 10) : "";
                    const totalQty = (ret.items || []).reduce(
                      (sum, it) => sum + (Number(it.returnedQty) || 0),
                      0
                    );

                    return (
                      <>
                        <TableRow
                          key={ret.id}
                          className={cn(
                            "text-xs cursor-pointer hover:bg-muted/40 transition-colors",
                            isExpanded && "bg-muted/30"
                          )}
                          onClick={() => setExpandedReturn(isExpanded ? null : ret.id)}
                        >
                          <TableCell className="w-8 p-2 text-center text-muted-foreground">
                            {isExpanded ? (
                              <ChevronUp className="h-4 w-4" />
                            ) : (
                              <ChevronDown className="h-4 w-4" />
                            )}
                          </TableCell>

                          <TableCell className="font-mono font-bold text-primary">
                            {ret.returnNo}
                          </TableCell>

                          <TableCell className="font-mono text-muted-foreground whitespace-nowrap">
                            {dateStr}
                          </TableCell>

                          <TableCell className="font-medium text-foreground">
                            {ret.supplierName}
                          </TableCell>

                          <TableCell className="font-mono text-muted-foreground">
                            {ret.originalPurchaseId}
                          </TableCell>

                          <TableCell className="text-center font-medium">
                            {ret.items?.length || 0} ({totalQty} units)
                          </TableCell>

                          <TableCell className="text-right font-bold tabular-nums text-foreground">
                            ₹{Number(ret.returnAmount || 0).toFixed(2)}
                          </TableCell>

                          <TableCell className="text-right font-medium tabular-nums text-amber-600">
                            ₹{Number(ret.gstAmount || 0).toFixed(2)}
                          </TableCell>

                          <TableCell className="max-w-[200px] truncate text-muted-foreground" title={ret.reason}>
                            {ret.reason}
                          </TableCell>
                        </TableRow>

                        {/* Expanded details */}
                        {isExpanded && (
                          <TableRow className="bg-muted/20">
                            <TableCell colSpan={9} className="p-3">
                              <div className="rounded border bg-background/95 p-3 space-y-2">
                                <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground border-b pb-1.5">
                                  <span>Supplier Debit Note Breakdown</span>
                                  <span>Processed By: {ret.processedByName || "Shop Admin"}</span>
                                </div>
                                <Table>
                                  <TableHeader>
                                    <TableRow className="text-[11px] text-muted-foreground">
                                      <TableHead>Medicine Name</TableHead>
                                      <TableHead>Batch</TableHead>
                                      <TableHead>Expiry</TableHead>
                                      <TableHead className="text-center">Returned Qty</TableHead>
                                      <TableHead className="text-right">Purchase Rate</TableHead>
                                      <TableHead className="text-center">GST %</TableHead>
                                      <TableHead className="text-right">Debit Total</TableHead>
                                    </TableRow>
                                  </TableHeader>
                                  <TableBody>
                                    {(ret.items || []).map((it, idx) => (
                                      <TableRow key={idx} className="text-xs">
                                        <TableCell className="font-medium">{it.medicineName}</TableCell>
                                        <TableCell className="font-mono text-muted-foreground">{it.batch || "—"}</TableCell>
                                        <TableCell className="font-mono text-muted-foreground">{it.expiry || "—"}</TableCell>
                                        <TableCell className="text-center font-bold text-rose-600">{it.returnedQty}</TableCell>
                                        <TableCell className="text-right tabular-nums">₹{Number(it.purchaseRate || 0).toFixed(2)}</TableCell>
                                        <TableCell className="text-center">{it.gst}%</TableCell>
                                        <TableCell className="text-right font-bold tabular-nums text-foreground">
                                          ₹{Number(it.returnAmount || 0).toFixed(2)}
                                        </TableCell>
                                      </TableRow>
                                    ))}
                                  </TableBody>
                                </Table>
                              </div>
                            </TableCell>
                          </TableRow>
                        )}
                      </>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </Card>
      )}

      {/* ── DIALOG: MULTIPLE MEDICINE RETURN SELECTION ──────────────────────── */}
      <Dialog open={returnDialogOpen} onOpenChange={setReturnDialogOpen}>
        <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg">
              <RotateCcw className="h-5 w-5 text-primary" /> Return Medicines to Supplier
            </DialogTitle>
            <DialogDescription>
              Select individual medicines or full return from invoice{" "}
              <strong>{selectedPurchase?.invoiceNo || selectedPurchase?.id}</strong> (Supplier:{" "}
              <strong>{selectedPurchase?.supplier}</strong>).
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 pt-2">
            {/* Quick Actions Header */}
            <div className="flex items-center justify-between bg-muted/40 p-2.5 rounded-lg border text-xs">
              <span className="text-muted-foreground">
                Invoice Total: <strong>₹{Number(selectedPurchase?.total || 0).toFixed(2)}</strong> · Date:{" "}
                <strong>{selectedPurchase?.date}</strong>
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleSelectFullReturn}
                className="h-7 text-xs bg-background"
              >
                Select Full Remaining Quantities
              </Button>
            </div>

            {/* Medicines Selection Table */}
            <div className="border rounded-md overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50 text-[11px]">
                    <TableHead className="w-8">Select</TableHead>
                    <TableHead>Medicine Name</TableHead>
                    <TableHead>Batch</TableHead>
                    <TableHead>Expiry</TableHead>
                    <TableHead className="text-center">Purchased</TableHead>
                    <TableHead className="text-center">Already Ret.</TableHead>
                    <TableHead className="text-center">Remaining</TableHead>
                    <TableHead className="text-center">In Stock</TableHead>
                    <TableHead className="text-center w-28">Return Qty</TableHead>
                    <TableHead className="text-right">Rate</TableHead>
                    <TableHead className="text-right">Return Value</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {returnItems.map((item, idx) => {
                    const isExceeded = item.returnQty > item.returnableQty || item.returnQty > item.currentStock;
                    const maxAllowed = Math.min(item.returnableQty, item.currentStock);
                    const itemValue = item.returnQty * item.purchaseRate;
                    const itemGst = itemValue * (item.gst / 100);
                    const itemTotal = itemValue + itemGst;

                    return (
                      <TableRow
                        key={idx}
                        className={cn(
                          "text-xs transition-colors",
                          item.selected && "bg-primary/5 font-medium"
                        )}
                      >
                        <TableCell className="p-2 text-center">
                          <input
                            type="checkbox"
                            checked={item.selected}
                            disabled={maxAllowed <= 0}
                            onChange={() => toggleItem(idx)}
                            className="h-4 w-4 rounded accent-primary cursor-pointer disabled:opacity-30"
                          />
                        </TableCell>

                        <TableCell>
                          <div className="font-semibold text-foreground">{item.medicineName}</div>
                          {item.manufacturer && (
                            <div className="text-[10px] text-muted-foreground">{item.manufacturer}</div>
                          )}
                        </TableCell>

                        <TableCell className="font-mono text-muted-foreground">{item.batch || "—"}</TableCell>

                        <TableCell className="font-mono text-muted-foreground">{item.expiry || "—"}</TableCell>

                        <TableCell className="text-center font-medium">{item.originalQty}</TableCell>

                        <TableCell className="text-center text-muted-foreground">{item.alreadyReturnedQty}</TableCell>

                        <TableCell className="text-center font-bold text-foreground">{item.returnableQty}</TableCell>

                        <TableCell className="text-center">
                          <span
                            className={cn(
                              "text-xs font-semibold",
                              item.currentStock > 0 ? "text-foreground" : "text-rose-600"
                            )}
                          >
                            {item.currentStock}
                          </span>
                        </TableCell>

                        {/* Return Qty Input */}
                        <TableCell className="text-center">
                          <Input
                            type="number"
                            min={0}
                            max={maxAllowed}
                            value={item.returnQty}
                            disabled={maxAllowed <= 0}
                            onChange={(e) => setItemReturnQty(idx, parseInt(e.target.value) || 0)}
                            className={cn(
                              "h-7 text-xs text-center w-20 mx-auto",
                              isExceeded && "border-rose-500 text-rose-600"
                            )}
                          />
                          {maxAllowed <= 0 && (
                            <span className="text-[10px] text-muted-foreground block mt-0.5">No stock</span>
                          )}
                        </TableCell>

                        <TableCell className="text-right tabular-nums">
                          ₹{item.purchaseRate.toFixed(2)}
                        </TableCell>

                        <TableCell className="text-right tabular-nums font-semibold text-foreground">
                          ₹{itemTotal.toFixed(2)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>

            {/* Mandatory Reason */}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Reason for Return <span className="text-destructive">*</span>
              </Label>
              <Input
                placeholder="Specify reason (e.g., Near expiry, damaged packing received)"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="text-xs"
              />
              <div className="flex flex-wrap gap-1 mt-1">
                {COMMON_REASONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setReason(r)}
                    className="text-[10px] px-2 py-0.5 rounded bg-muted hover:bg-muted/80 text-muted-foreground border transition-colors"
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            {/* Debit Voucher Summary Footer */}
            <div className="p-3 rounded-lg border bg-muted/30 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <span className="text-muted-foreground block text-[10px]">Selected Items</span>
                <span className="text-sm font-bold text-foreground">
                  {activeReturnSummary.items.length} items ({activeReturnSummary.totalUnits} units)
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block text-[10px]">Subtotal (Excl. GST)</span>
                <span className="text-sm font-semibold tabular-nums">
                  ₹{activeReturnSummary.subTotal.toFixed(2)}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block text-[10px]">Reversed GST</span>
                <span className="text-sm font-semibold text-amber-600 tabular-nums">
                  ₹{activeReturnSummary.gstTotal.toFixed(2)}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block text-[10px]">Total Supplier Debit</span>
                <span className="text-base font-bold text-primary tabular-nums">
                  ₹{activeReturnSummary.grandTotal.toFixed(2)}
                </span>
              </div>
            </div>
          </div>

          <DialogFooter className="pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setReturnDialogOpen(false)}
              className="text-xs"
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={isSaving || activeReturnSummary.items.length === 0}
              onClick={handleConfirmReturn}
              className="text-xs bg-primary text-primary-foreground gap-1.5"
            >
              {isSaving ? "Processing Return..." : "Confirm & Generate Debit Note"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
