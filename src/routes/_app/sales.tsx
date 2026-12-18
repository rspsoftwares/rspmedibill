import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState, useCallback } from "react";
import { useTenant } from "@/lib/tenant";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Printer, RotateCcw, Search, ShoppingCart, XCircle, Calendar, Filter, Pencil, Trash2, RefreshCw, AlertCircle, Loader2, Share2 } from "lucide-react";
import { actions, useStore, type Sale, type SaleItem } from "@/lib/store";
import { printInvoiceWithAutoShare, printMultipleInvoices } from "@/lib/print";
import { InvoiceShareDialog } from "@/components/app/InvoiceShareDialog";
import { getUser, CAN } from "@/lib/auth";
import { toast } from "sonner";
import { parsePaymentAmounts } from "@/lib/payment-utils";
import { ExpandableMobileCard, ResponsiveFilterBar } from "@/components/app/ResponsiveUI";

export const Route = createFileRoute("/_app/sales")({
  head: () => ({ meta: [{ title: "Sales · RSP Medical Billing" }] }),
  component: SalesPage,
});

type DatePeriod = "all" | "today" | "yesterday" | "week" | "month" | "custom";
type StatusFilter = "all" | "paid" | "pending" | "partially_paid" | "cancelled";

function matchesDatePeriod(
  dateStr: string | undefined | null,
  period: DatePeriod,
  customFrom?: string,
  customTo?: string
): boolean {
  if (period === "all") return true;
  if (!dateStr) return false;
  const clean = dateStr.includes("T") ? dateStr : `${dateStr.replace(" ", "T")}`;
  const d = new Date(clean.length === 10 ? `${clean}T00:00:00` : clean);
  if (isNaN(d.getTime())) return false;

  const now = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const targetDateStr = `${y}-${m}-${day}`;

  const ny = now.getFullYear();
  const nm = String(now.getMonth() + 1).padStart(2, "0");
  const nd = String(now.getDate()).padStart(2, "0");
  const todayDateStr = `${ny}-${nm}-${nd}`;

  if (period === "today") {
    return targetDateStr === todayDateStr;
  }
  if (period === "yesterday") {
    const yest = new Date(now);
    yest.setDate(yest.getDate() - 1);
    const yy = yest.getFullYear();
    const ym = String(yest.getMonth() + 1).padStart(2, "0");
    const yd = String(yest.getDate()).padStart(2, "0");
    return targetDateStr === `${yy}-${ym}-${yd}`;
  }
  if (period === "week") {
    const currentDay = now.getDay();
    const diffToMonday = (currentDay === 0 ? -6 : 1) - currentDay;
    const monday = new Date(now);
    monday.setDate(now.getDate() + diffToMonday);
    monday.setHours(0, 0, 0, 0);

    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    sunday.setHours(23, 59, 59, 999);

    return d >= monday && d <= sunday;
  }
  if (period === "month") {
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  }
  if (period === "custom") {
    if (customFrom && targetDateStr < customFrom) return false;
    if (customTo && targetDateStr > customTo) return false;
    return true;
  }
  return true;
}

function getSaleStatus(s: Sale) {
  if (s.status === "cancelled") {
    return {
      key: "cancelled" as const,
      label: "Cancelled",
      badgeVariant: "destructive" as const,
      badgeClass: "",
      paidAmount: 0,
      dueAmount: 0,
    };
  }

  const b = parsePaymentAmounts(s.payment, s.grand);
  const paid = b.cash + b.online;
  const due = b.credit;

  if (due > 0 && paid > 0) {
    return {
      key: "partially_paid" as const,
      label: "Partially Paid",
      badgeVariant: "secondary" as const,
      badgeClass: "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950 dark:text-amber-300",
      paidAmount: paid,
      dueAmount: due,
    };
  }

  if (due > 0 || s.payment.toLowerCase() === "loan") {
    return {
      key: "pending" as const,
      label: "Credit / Loan",
      badgeVariant: "secondary" as const,
      badgeClass: "bg-red-100 text-red-800 border-red-300 dark:bg-red-950 dark:text-red-300",
      paidAmount: 0,
      dueAmount: due || s.grand,
    };
  }

  return {
    key: "paid" as const,
    label: "Paid",
    badgeVariant: "default" as const,
    badgeClass: "bg-emerald-600 text-white hover:bg-emerald-700",
    paidAmount: s.grand,
    dueAmount: 0,
  };
}

function getSaleReturnInfo(s: Sale, returns: any[]) {
  const saleReturns = returns.filter((r) => r.originalSaleId === s.id);
  const totalReturned = saleReturns.reduce((sum, r) => sum + (Number(r.returnAmount) || 0), 0);
  const netAmount = Math.max(0, s.grand - totalReturned);

  if (s.status === "cancelled") {
    return {
      statusKey: "cancelled" as const,
      statusLabel: "Cancelled",
      totalReturned: 0,
      netAmount: 0,
      badgeVariant: "destructive" as const,
      badgeClass: "",
    };
  }

  if (totalReturned >= s.grand && s.grand > 0) {
    return {
      statusKey: "returned" as const,
      statusLabel: "Returned",
      totalReturned,
      netAmount: 0,
      badgeVariant: "destructive" as const,
      badgeClass: "bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950 dark:text-rose-300",
    };
  }

  if (totalReturned > 0) {
    return {
      statusKey: "partially_returned" as const,
      statusLabel: "Partially Returned",
      totalReturned,
      netAmount,
      badgeVariant: "secondary" as const,
      badgeClass: "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950 dark:text-amber-300",
    };
  }

  return {
    statusKey: "completed" as const,
    statusLabel: "Completed",
    totalReturned: 0,
    netAmount: s.grand,
    badgeVariant: "default" as const,
    badgeClass: "bg-emerald-600 text-white hover:bg-emerald-700",
  };
}

export type ReturnStatusFilter = "all" | "completed" | "partially_returned" | "returned";

function SalesPage() {
  const sales = useStore((s) => s.sales);
  const salesReturns = useStore((s) => s.salesReturns);
  const medicines = useStore((s) => s.medicines);
  const printer = useStore((s) => s.printer);
  const [query, setQuery] = useState("");
  const [period, setPeriod] = useState<DatePeriod>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [returnFilter, setReturnFilter] = useState<ReturnStatusFilter>("all");
  const [customFrom, setCustomFrom] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [customTo, setCustomTo] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [me, setMe] = useState<ReturnType<typeof getUser>>(null);
  const navigate = useNavigate();

  // ── Tenant-aware loading state ─────────────────────────────────────────────
  // useTenant() subscribes to the tenant store and re-renders when the active
  // tenant changes (e.g. after AppLayout.verify() resolves post-refresh).
  const tenant = useTenant();
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Resolve the active tenant ID from the reactive useTenant hook first,
  // then fall back to the auth user object. Never hardcode. Never use "T001".
  const activeTenantId = useMemo(() => {
    const fromTenant = tenant?.id && tenant.id !== "T001" ? tenant.id.trim() : "";
    const fromMe = me?.tenantId && me.tenantId !== "T001" ? me.tenantId.trim() : "";
    return fromTenant || fromMe || "";
  }, [tenant, me]);

  // Fetch sales and sales-returns explicitly with the resolved tenant ID.
  // Using useCallback so the effect dep-array is stable and re-runs only
  // when activeTenantId actually changes — prevents duplicate fetches.
  const loadData = useCallback(async () => {
    if (!activeTenantId) {
      setLoading(false);
      setFetchError("Shop session not found. Please log in again.");
      return;
    }
    setLoading(true);
    setFetchError(null);
    try {
      const [salesRes] = await Promise.all([
        actions.syncSales(activeTenantId),
        actions.syncSalesReturns(activeTenantId),
      ]);
      const resErr = (salesRes as { error?: string | null })?.error;
      if (resErr) {
        console.warn("[SalesPage] loadData: syncSales returned error:", resErr);
        setFetchError(resErr);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to load sales history from database.";
      console.error("[SalesPage] loadData error:", err);
      setFetchError(msg);
    } finally {
      setLoading(false);
    }
  }, [activeTenantId]);

  // Effect 1: read the auth user once on mount (synchronous, no network).
  useEffect(() => {
    setMe(getUser());
  }, []);

  // Effect 2: fetch data whenever the resolved tenant ID stabilises or changes.
  // This fires AFTER AppLayout.verify() sets the active tenant, so the race
  // condition between SalesPage mount and async auth init is eliminated.
  useEffect(() => {
    if (activeTenantId) {
      loadData();
    }
  }, [activeTenantId, loadData]);

  const canCancel = me ? (CAN[me.role]?.cancelBill ?? true) : false;
  const isShopAdmin = (me?.role as string) === "Shop Admin" || me?.role === "Admin";

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [shareSale, setShareSale] = useState<Sale | null>(null);

  // Edit Invoice state (Shop Admin only)
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingSale, setEditingSale] = useState<Sale | null>(null);
  const [editCustomerName, setEditCustomerName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editDoctor, setEditDoctor] = useState("");
  const [editPayment, setEditPayment] = useState("cash");
  const [editDiscount, setEditDiscount] = useState(0);
  const [editItems, setEditItems] = useState<SaleItem[]>([]);
  const [savingEdit, setSavingEdit] = useState(false);

  function openEditModal(sale: Sale) {
    setEditingSale(sale);
    setEditCustomerName(sale.customerName || "");
    setEditPhone(sale.phone || "");
    setEditDoctor(sale.doctor || "");
    setEditPayment(sale.payment || "cash");
    setEditDiscount(Number(sale.disc) || 0);
    setEditItems(
      (sale.items || []).map((it) => ({
        ...it,
        qty: Number((it as any).totalUnits !== undefined ? (it as any).totalUnits : it.qty) || 1,
        mrp: Number((it as any).unitMrp !== undefined ? (it as any).unitMrp : it.mrp) || 0,
        discount: Number(it.discount) || 0,
        total: Number(it.total) || 0,
      }))
    );
    setEditModalOpen(true);
  }

  function updateEditItemQty(idx: number, qty: number) {
    setEditItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const newQty = Math.max(1, qty);
        const itemSub = newQty * (it.mrp || 0);
        const itemTotal = Math.max(0, itemSub - (it.discount || 0));
        return { ...it, qty: newQty, total: Math.round(itemTotal * 100) / 100 };
      })
    );
  }

  function updateEditItemDiscount(idx: number, discount: number) {
    setEditItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const disc = Math.max(0, discount);
        const itemSub = (it.qty || 1) * (it.mrp || 0);
        const itemTotal = Math.max(0, itemSub - disc);
        return { ...it, discount: disc, total: Math.round(itemTotal * 100) / 100 };
      })
    );
  }

  function removeEditItem(idx: number) {
    if (editItems.length <= 1) {
      toast.error("Invoice must have at least one medicine item.");
      return;
    }
    setEditItems((prev) => prev.filter((_, i) => i !== idx));
  }

  const editTotals = useMemo(() => {
    let sub = 0;
    let gst = 0;
    editItems.forEach((it) => {
      const q = it.qty || 1;
      const rate = it.mrp || 0;
      const disc = it.discount || 0;
      const lineSub = q * rate;
      const lineTotal = Math.max(0, lineSub - disc);
      sub += lineSub;
      const taxable = lineTotal / (1 + (it.gst || 0) / 100);
      gst += (lineTotal - taxable);
    });
    const grand = Math.max(0, Math.round(sub - editDiscount));
    return { sub, gst, grand };
  }, [editItems, editDiscount]);

  async function handleSaveEdit() {
    if (!editingSale) return;
    if (editItems.length === 0) {
      toast.error("Invoice must have at least one item.");
      return;
    }
    setSavingEdit(true);
    const res = await actions.updateSale(
      editingSale.id,
      {
        customerName: editCustomerName,
        phone: editPhone,
        doctor: editDoctor,
        payment: editPayment,
        items: editItems,
        disc: editDiscount,
      },
      me ? { id: me.id, name: me.name, role: me.role } : undefined
    );
    setSavingEdit(false);
    if (res?.error) {
      toast.error(res.error);
    } else {
      toast.success(`Invoice ${editingSale.id} updated successfully!`);
      setEditModalOpen(false);
      setEditingSale(null);
    }
  }

  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim();

    return sales.filter((s) => {
      // 1. Date Filter
      if (!matchesDatePeriod(s.date, period, customFrom, customTo)) {
        return false;
      }

      // 2. Payment Status Filter
      const st = getSaleStatus(s);
      if (statusFilter !== "all" && st.key !== statusFilter) {
        return false;
      }

      // 3. Return Status Filter
      const ret = getSaleReturnInfo(s, salesReturns);
      if (returnFilter !== "all" && ret.statusKey !== returnFilter) {
        return false;
      }

      // 4. Search Query: Invoice (e.g. 10025 matches REC-10025), Customer Name, Phone, Items
      if (q) {
        const idMatch = s.id.toLowerCase().includes(q) || s.id.replace(/\D/g, "").includes(q);
        const nameMatch = (s.customerName || "").toLowerCase().includes(q);
        const phoneMatch = (s.phone || "").toLowerCase().includes(q);
        const doctorMatch = (s.doctor || "").toLowerCase().includes(q);
        const cashierMatch = (s.cashierName || "").toLowerCase().includes(q);
        const paymentMatch = (s.payment || "").toLowerCase().includes(q);
        const itemsMatch = s.items?.some((it) =>
          (it.name || "").toLowerCase().includes(q) || (it.batch || "").toLowerCase().includes(q)
        );

        if (!idMatch && !nameMatch && !phoneMatch && !doctorMatch && !cashierMatch && !paymentMatch && !itemsMatch) {
          return false;
        }
      }

      return true;
    });
  }, [sales, salesReturns, query, period, statusFilter, returnFilter, customFrom, customTo]);

  const totals = useMemo(() => {
    let count = 0;
    let grand = 0;
    let totalReturns = 0;
    let totalDue = 0;
    let cancelledCount = 0;

    filtered.forEach((s) => {
      if (s.status === "cancelled") {
        cancelledCount++;
      } else {
        count++;
        grand += Number(s.grand) || 0;
        const ret = getSaleReturnInfo(s, salesReturns);
        totalReturns += ret.totalReturned;
        const st = getSaleStatus(s);
        totalDue += st.dueAmount;
      }
    });

    const netSales = Math.max(0, grand - totalReturns);

    return {
      count,
      grand,
      totalReturns,
      netSales,
      totalDue,
      cancelled: cancelledCount,
    };
  }, [filtered, salesReturns]);

  return (
    <div className="p-3 sm:p-4 lg:p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight flex items-center gap-2">
            <ShoppingCart className="h-5 w-5 sm:h-6 sm:w-6 text-primary" /> Sales / Invoice History
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground">All bills saved to this account — search invoices, view return status, reprint or process returns.</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-9 gap-1.5 text-xs"
          onClick={() => loadData()}
          disabled={loading}
          title="Refresh sales data from database"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {loading ? "Refreshing…" : "Refresh"}
        </Button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3">
        <Card className="p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs text-muted-foreground">Total Invoices</div>
          <div className="text-xl sm:text-2xl font-semibold">{totals.count}</div>
        </Card>
        <Card className="p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs text-muted-foreground">Gross Sales</div>
          <div className="text-xl sm:text-2xl font-semibold text-foreground">₹{totals.grand.toLocaleString("en-IN")}</div>
        </Card>
        <Card className="p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs text-muted-foreground">Sales Returns</div>
          <div className="text-xl sm:text-2xl font-semibold text-rose-600">₹{totals.totalReturns.toLocaleString("en-IN")}</div>
        </Card>
        <Card className="p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs text-muted-foreground">Net Sales Revenue</div>
          <div className="text-xl sm:text-2xl font-semibold text-primary">₹{totals.netSales.toLocaleString("en-IN")}</div>
        </Card>
        <Card className="p-3 sm:p-4 col-span-2 sm:col-span-1">
          <div className="text-[11px] sm:text-xs text-muted-foreground">Pending Credit / Loan</div>
          <div className="text-xl sm:text-2xl font-semibold text-amber-600">₹{totals.totalDue.toLocaleString("en-IN")}</div>
        </Card>
      </div>

      <Card className="p-3 sm:p-4 space-y-3">
        {/* Filters and Search Bar */}
        <ResponsiveFilterBar
          activeFilterCount={
            (period !== "all" ? 1 : 0) +
            (statusFilter !== "all" ? 1 : 0) +
            (returnFilter !== "all" ? 1 : 0)
          }
          search={
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-9 h-9 text-sm"
                placeholder="Search Invoice (e.g. 10025), Customer, Phone…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          }
          actions={
            selectedIds.size > 0 ? (
              <Button
                size="sm"
                className="h-9 text-xs gap-1.5"
                onClick={() => {
                  const chosen = filtered.filter((s) => selectedIds.has(s.id));
                  if (chosen.length > 0) {
                    printMultipleInvoices(chosen, printer, medicines);
                  }
                }}
              >
                <Printer className="h-3.5 w-3.5" />
                Print Selected ({selectedIds.size})
              </Button>
            ) : undefined
          }
          filters={
            <>
              <Select value={period} onValueChange={(v) => setPeriod(v as DatePeriod)}>
                <SelectTrigger className="w-full sm:w-36 h-9 text-xs bg-white">
                  <Calendar className="h-3.5 w-3.5 mr-1 text-muted-foreground" />
                  <SelectValue placeholder="Date Range" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Time</SelectItem>
                  <SelectItem value="today">Today</SelectItem>
                  <SelectItem value="yesterday">Yesterday</SelectItem>
                  <SelectItem value="week">This Week</SelectItem>
                  <SelectItem value="month">This Month</SelectItem>
                  <SelectItem value="custom">Custom Date Range</SelectItem>
                </SelectContent>
              </Select>

              {period === "custom" && (
                <div className="grid grid-cols-2 sm:flex items-center gap-1.5 w-full sm:w-auto">
                  <Input
                    type="date"
                    className="h-9 text-xs w-full sm:w-36 bg-white"
                    value={customFrom}
                    onChange={(e) => setCustomFrom(e.target.value)}
                  />
                  <Input
                    type="date"
                    className="h-9 text-xs w-full sm:w-36 bg-white"
                    value={customTo}
                    onChange={(e) => setCustomTo(e.target.value)}
                  />
                </div>
              )}

              <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as StatusFilter)}>
                <SelectTrigger className="w-full sm:w-36 h-9 text-xs bg-white">
                  <Filter className="h-3.5 w-3.5 mr-1 text-muted-foreground" />
                  <SelectValue placeholder="Payment" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Payments</SelectItem>
                  <SelectItem value="paid">Paid</SelectItem>
                  <SelectItem value="pending">Credit / Loan</SelectItem>
                  <SelectItem value="partially_paid">Partially Paid</SelectItem>
                  <SelectItem value="cancelled">Cancelled</SelectItem>
                </SelectContent>
              </Select>

              <Select value={returnFilter} onValueChange={(v) => setReturnFilter(v as ReturnStatusFilter)}>
                <SelectTrigger className="w-full sm:w-40 h-9 text-xs bg-white">
                  <RotateCcw className="h-3.5 w-3.5 mr-1 text-muted-foreground" />
                  <SelectValue placeholder="Return Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Return Statuses</SelectItem>
                  <SelectItem value="completed">Completed (No Return)</SelectItem>
                  <SelectItem value="partially_returned">Partially Returned</SelectItem>
                  <SelectItem value="returned">Fully Returned</SelectItem>
                </SelectContent>
              </Select>

              {(query || period !== "all" || statusFilter !== "all" || returnFilter !== "all") && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-9 text-xs"
                  onClick={() => {
                    setQuery("");
                    setPeriod("all");
                    setStatusFilter("all");
                    setReturnFilter("all");
                  }}
                >
                  Reset
                </Button>
              )}
            </>
          }
        />

        {/* Mobile Card View (< md) */}
        <div className="md:hidden space-y-2.5">
          {loading && (
            <div className="py-10 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-primary" /> Loading sales records...
            </div>
          )}
          {!loading && fetchError && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-center space-y-2">
              <div className="text-xs font-medium text-destructive">{fetchError}</div>
              <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5" onClick={() => loadData()}>
                <RefreshCw className="h-3.5 w-3.5" /> Retry
              </Button>
            </div>
          )}
          {!loading && !fetchError && filtered.map((s) => {
            const st = getSaleStatus(s);
            const ret = getSaleReturnInfo(s, salesReturns);
            const b = parsePaymentAmounts(s.payment, s.grand);
            const rawPay = (s.payment || "").toLowerCase();
            const modeLabel =
              (b.cash > 0 && b.online > 0) || (b.cash > 0 && b.credit > 0) || (b.online > 0 && b.credit > 0)
                ? "Split"
                : rawPay === "loan"
                  ? "Credit / Loan"
                  : rawPay.includes("upi") || rawPay.includes("online")
                    ? "Online"
                    : rawPay.toUpperCase() || "CASH";
            const formattedDateStr = new Date(s.date).toLocaleString("en-IN", {
              day: "2-digit",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
            });

            return (
              <ExpandableMobileCard
                key={s.id}
                title={
                  <span className="font-mono text-xs sm:text-sm font-bold">{s.id}</span>
                }
                subtitle={`${s.customerName || "Walk-in"}${s.phone ? ` · ${s.phone}` : ""}`}
                badge={
                  <Badge variant={st.badgeVariant} className={st.badgeClass}>
                    {st.label}
                  </Badge>
                }
                primaryMetric={`₹${s.grand.toLocaleString("en-IN")}`}
                secondaryMetric={formattedDateStr}
                meta={[
                  { label: "Items", value: (s.items?.length || 0) > 0 ? `${s.items.length} items` : "—" },
                  { label: "Mode", value: modeLabel },
                  { label: "Due", value: st.dueAmount > 0 ? `₹${st.dueAmount.toLocaleString("en-IN")}` : "—" },
                ]}
                actions={
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-[11px] gap-1"
                      onClick={() =>
                        printInvoiceWithAutoShare({
                          sale: s,
                          printer,
                          medicines,
                          tenantId: activeTenantId,
                        })
                      }
                    >
                      <Printer className="h-3 w-3" /> Print
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-[11px] gap-1 text-emerald-700 border-emerald-200"
                      onClick={() => setShareSale(s)}
                    >
                      <Share2 className="h-3 w-3" /> Share
                    </Button>
                    {isShopAdmin && s.status !== "cancelled" && ret.totalReturned === 0 && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-[11px] gap-1 text-blue-700 border-blue-200"
                        onClick={() => openEditModal(s)}
                      >
                        <Pencil className="h-3 w-3" /> Edit
                      </Button>
                    )}
                  </>
                }
                details={
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <span className="text-[10px] text-slate-400 uppercase block">Return Status</span>
                        <span className="font-medium text-slate-800">{ret.statusLabel}</span>
                      </div>
                      {ret.totalReturned > 0 && (
                        <div>
                          <span className="text-[10px] text-slate-400 uppercase block">Net Revenue</span>
                          <span className="font-semibold text-slate-900">₹{ret.netAmount.toLocaleString("en-IN")}</span>
                        </div>
                      )}
                    </div>
                    {s.status !== "cancelled" && (
                      <div className="flex items-center gap-2 pt-1 flex-wrap">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2.5 text-[11px] gap-1 text-primary"
                          onClick={() => navigate({ to: "/sales-returns", search: { invoice: s.id } })}
                        >
                          <RotateCcw className="h-3 w-3" /> Process Return
                        </Button>
                        {canCancel && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 text-[11px] gap-1 text-destructive border-rose-200"
                            onClick={async () => {
                              if (!confirm(`Cancel bill ${s.id}? Stock will be restored.`)) return;
                              const res = await actions.cancelSale(s.id, me ? { id: me.id, name: me.name } : undefined);
                              if (res?.error) toast.error(`Database cancel error: ${res.error}`);
                              else toast.success(`Bill ${s.id} cancelled`);
                            }}
                          >
                            <XCircle className="h-3 w-3" /> Cancel Bill
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                }
              />
            );
          })}
          {!loading && !fetchError && filtered.length === 0 && (
            <div className="rounded-lg border border-dashed py-10 text-center text-xs text-muted-foreground">
              No sales found for the selected period.
            </div>
          )}
        </div>

        {/* Desktop Table View (md+) */}
        <div className="hidden md:block overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-9 text-center">
                  <input
                    type="checkbox"
                    aria-label="Select all filtered invoices"
                    className="h-4 w-4 cursor-pointer accent-primary"
                    checked={filtered.length > 0 && filtered.every((s) => selectedIds.has(s.id))}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedIds(new Set(filtered.map((s) => s.id)));
                      } else {
                        setSelectedIds(new Set());
                      }
                    }}
                  />
                </TableHead>
                <TableHead>Invoice No</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Items</TableHead>
                <TableHead>Mode</TableHead>
                <TableHead className="text-right">Total / Net</TableHead>
                <TableHead className="text-right">Due</TableHead>
                <TableHead>Payment</TableHead>
                <TableHead>Return Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {/* Loading state */}
              {loading && (
                <TableRow>
                  <TableCell colSpan={11} className="text-center py-12">
                    <div className="flex items-center justify-center gap-2 text-muted-foreground text-sm">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Loading sales history…
                    </div>
                  </TableCell>
                </TableRow>
              )}

              {/* Error state */}
              {!loading && fetchError && (
                <TableRow>
                  <TableCell colSpan={11} className="text-center py-10">
                    <div className="flex flex-col items-center gap-3">
                      <div className="flex items-center gap-2 text-destructive text-sm font-medium">
                        <AlertCircle className="h-4 w-4" />
                        {fetchError}
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 gap-1.5 text-xs"
                        onClick={() => loadData()}
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Retry
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              )}

              {/* Data rows */}
              {!loading && !fetchError && filtered.map((s) => {
                const st = getSaleStatus(s);
                const ret = getSaleReturnInfo(s, salesReturns);
                const isSelected = selectedIds.has(s.id);
                return (
                  <TableRow key={s.id} className={isSelected ? "bg-primary/5" : undefined}>
                    <TableCell className="text-center">
                      <input
                        type="checkbox"
                        aria-label={`Select invoice ${s.id}`}
                        className="h-4 w-4 cursor-pointer accent-primary"
                        checked={isSelected}
                        onChange={(e) => {
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(s.id);
                            else next.delete(s.id);
                            return next;
                          });
                        }}
                      />
                    </TableCell>
                    <TableCell className="font-medium font-mono text-xs">{s.id}</TableCell>
                    <TableCell className="text-xs whitespace-nowrap">
                      {new Date(s.date).toLocaleString("en-IN", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </TableCell>
                    <TableCell>
                      <div className="font-medium text-sm">{s.customerName || "Walk-in"}</div>
                      <div className="text-xs text-muted-foreground">{s.phone || "—"}</div>
                    </TableCell>
                    <TableCell className="text-xs">
                      {(s.items?.length || 0) > 0 ? (
                        <span className="font-semibold">{s.items.length}</span>
                      ) : (
                        <span className="text-muted-foreground italic">unavailable</span>
                      )}
                      {(s.items?.length || 0) > 0 && " items"}
                    </TableCell>
                    <TableCell>
                      {(() => {
                        const b = parsePaymentAmounts(s.payment, s.grand);
                        const isSplit = (b.cash > 0 && b.online > 0) || (b.cash > 0 && b.credit > 0) || (b.online > 0 && b.credit > 0);
                        if (isSplit) {
                          return (
                            <div className="flex flex-wrap gap-1">
                              {b.cash > 0 && <Badge variant="secondary" className="text-[11px] bg-emerald-50 text-emerald-700 border-emerald-200">CASH ₹{b.cash}</Badge>}
                              {b.online > 0 && <Badge variant="secondary" className="text-[11px] bg-blue-50 text-blue-700 border-blue-200">ONLINE ₹{b.online}</Badge>}
                              {b.credit > 0 && <Badge variant="secondary" className="text-[11px] bg-amber-50 text-amber-700 border-amber-200">CREDIT ₹{b.credit}</Badge>}
                            </div>
                          );
                        }
                        const raw = (s.payment || "").toLowerCase();
                        const label = raw === "loan" ? "CREDIT / LOAN" : raw.includes("upi") || raw.includes("online") ? "ONLINE" : raw.toUpperCase();
                        return <Badge variant="secondary" className="text-xs">{label}</Badge>;
                      })()}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <div className="font-semibold">₹{s.grand.toLocaleString("en-IN")}</div>
                      {ret.totalReturned > 0 && (
                        <div className="text-[11px] text-destructive font-medium">
                          -₹{ret.totalReturned.toLocaleString("en-IN")}
                        </div>
                      )}
                      {ret.totalReturned > 0 && (
                        <div className="text-[11px] font-bold text-foreground">
                          Net: ₹{ret.netAmount.toLocaleString("en-IN")}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-xs font-semibold">
                      {st.dueAmount > 0 ? (
                        <span className="text-amber-600 font-bold">₹{st.dueAmount.toLocaleString("en-IN")}</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant={st.badgeVariant} className={st.badgeClass}>
                        {st.label}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={ret.badgeVariant} className={ret.badgeClass}>
                        {ret.statusLabel}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex gap-1 justify-end">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8"
                          title="Print invoice"
                          onClick={() =>
                            printInvoiceWithAutoShare({
                              sale: s,
                              printer,
                              medicines,
                              tenantId: activeTenantId,
                            })
                          }
                        >
                          <Printer className="h-4 w-4" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 text-emerald-600 hover:text-emerald-700"
                          title="Share / Download PDF / QR"
                          onClick={() => setShareSale(s)}
                        >
                          <Share2 className="h-4 w-4" />
                        </Button>
                        {isShopAdmin && s.status !== "cancelled" && ret.totalReturned === 0 && (
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 text-blue-600 hover:text-blue-700"
                            title="Edit invoice (Shop Admin only)"
                            onClick={() => openEditModal(s)}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                        )}
                        {s.status !== "cancelled" && (
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 text-primary"
                            title="Process return for this bill"
                            onClick={() => navigate({ to: "/sales-returns", search: { invoice: s.id } })}
                          >
                            <RotateCcw className="h-4 w-4" />
                          </Button>
                        )}
                        {s.status !== "cancelled" && canCancel && (
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 text-destructive"
                            title="Cancel bill"
                            onClick={async () => {
                              if (!confirm(`Cancel bill ${s.id}? Stock will be restored.`)) return;
                              const res = await actions.cancelSale(s.id, me ? { id: me.id, name: me.name } : undefined);
                              if (res?.error) {
                                toast.error(`Database cancel error: ${res.error}`);
                              } else {
                                toast.success(`Bill ${s.id} cancelled`);
                              }
                            }}
                          >
                            <XCircle className="h-4 w-4" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
              {!loading && !fetchError && filtered.length === 0 && (
                <TableRow>
                  <TableCell colSpan={11} className="text-center py-12 text-muted-foreground">
                    No sales found for the selected period.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </Card>

      {/* Edit Sale Dialog (Shop Admin Only) */}
      <Dialog open={editModalOpen} onOpenChange={(v) => {
        setEditModalOpen(v);
        if (!v) { setEditingSale(null); setEditItems([]); }
      }}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Pencil className="h-5 w-5 text-blue-600" /> Edit Invoice {editingSale?.id}
            </DialogTitle>
            <DialogDescription>
              Shop Admin only: Update customer information, payment mode, or line item quantities. Totals and stock are recalculated automatically.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label className="text-xs">Customer Name</Label>
                <Input
                  className="h-9 mt-1 text-sm"
                  value={editCustomerName}
                  onChange={(e) => setEditCustomerName(e.target.value)}
                  placeholder="Customer name"
                />
              </div>
              <div>
                <Label className="text-xs">Phone Number</Label>
                <Input
                  className="h-9 mt-1 text-sm"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  placeholder="10-digit phone"
                />
              </div>
              <div>
                <Label className="text-xs">Doctor / Prescriber</Label>
                <Input
                  className="h-9 mt-1 text-sm"
                  value={editDoctor}
                  onChange={(e) => setEditDoctor(e.target.value)}
                  placeholder="Referred doctor"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Payment Mode</Label>
                <Select value={editPayment} onValueChange={setEditPayment}>
                  <SelectTrigger className="h-9 mt-1 text-sm">
                    <SelectValue placeholder="Payment Mode" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Cash</SelectItem>
                    <SelectItem value="online">Online / UPI</SelectItem>
                    <SelectItem value="split">Split (Cash + Online)</SelectItem>
                    <SelectItem value="credit">Credit / Loan</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs">Bill Discount (₹)</Label>
                <Input
                  type="number"
                  min={0}
                  className="h-9 mt-1 text-sm text-right"
                  value={editDiscount || ""}
                  onChange={(e) => setEditDiscount(Math.max(0, Number(e.target.value) || 0))}
                  placeholder="0"
                />
              </div>
            </div>

            <div>
              <Label className="text-xs font-semibold mb-2 block">Medicine Items</Label>
              <div className="border rounded-lg overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Medicine</TableHead>
                      <TableHead>Batch</TableHead>
                      <TableHead className="w-24 text-center">Qty (Units)</TableHead>
                      <TableHead className="w-24 text-right">Price</TableHead>
                      <TableHead className="w-20 text-center">GST%</TableHead>
                      <TableHead className="w-24 text-right">Disc (₹)</TableHead>
                      <TableHead className="w-24 text-right">Total</TableHead>
                      <TableHead className="w-12 text-center" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {editItems.map((item, idx) => (
                      <TableRow key={idx}>
                        <TableCell className="font-medium text-xs max-w-[180px] truncate">
                          {item.name}
                        </TableCell>
                        <TableCell className="text-xs font-mono">{item.batch || "—"}</TableCell>
                        <TableCell className="text-center">
                          <Input
                            type="number"
                            min={1}
                            className="h-8 w-20 text-xs text-center mx-auto"
                            value={item.qty || 1}
                            onChange={(e) => updateEditItemQty(idx, parseInt(e.target.value, 10) || 1)}
                          />
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums">
                          ₹{Number(item.mrp || 0).toFixed(2)}
                        </TableCell>
                        <TableCell className="text-center text-xs">
                          {item.gst || 0}%
                        </TableCell>
                        <TableCell className="text-right">
                          <Input
                            type="number"
                            min={0}
                            className="h-8 w-20 text-xs text-right ml-auto"
                            value={item.discount || ""}
                            onChange={(e) => updateEditItemDiscount(idx, Number(e.target.value) || 0)}
                            placeholder="0"
                          />
                        </TableCell>
                        <TableCell className="text-right font-semibold text-xs tabular-nums">
                          ₹{Number(item.total || 0).toFixed(2)}
                        </TableCell>
                        <TableCell className="text-center">
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 text-destructive"
                            onClick={() => removeEditItem(idx)}
                            disabled={editItems.length <= 1}
                            title="Remove item"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>

            {/* Totals Summary */}
            <div className="bg-muted/50 rounded-lg p-3 space-y-1.5 text-xs">
              <div className="flex justify-between text-muted-foreground">
                <span>Subtotal:</span>
                <span className="font-semibold text-foreground">₹{editTotals.sub.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>GST (Included):</span>
                <span>₹{editTotals.gst.toFixed(2)}</span>
              </div>
              {editDiscount > 0 && (
                <div className="flex justify-between text-muted-foreground">
                  <span>Bill Discount:</span>
                  <span className="text-emerald-600 font-semibold">-₹{editDiscount.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold pt-1 border-t text-foreground">
                <span>Recalculated Grand Total:</span>
                <span className="text-primary text-base">₹{editTotals.grand.toLocaleString("en-IN")}</span>
              </div>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setEditModalOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSaveEdit} disabled={savingEdit}>
              {savingEdit ? "Updating Invoice..." : "Save Invoice Changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <InvoiceShareDialog
        open={Boolean(shareSale)}
        onOpenChange={(open) => {
          if (!open) setShareSale(null);
        }}
        sale={shareSale}
        printer={printer}
        medicines={medicines}
        tenantId={activeTenantId}
      />
    </div>
  );
}
