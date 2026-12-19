import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  IndianRupee,
  TrendingUp,
  Users,
  Wallet,
  Pill,
  Boxes,
  AlertTriangle,
  Clock,
  GitBranch,
  Plus,
  FileSpreadsheet,
} from "lucide-react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { useSupplierErp } from "@/components/supplier/SupplierPortalLayout";
import { computeSupplierKPIs } from "@/lib/supplier-erp-store";

export const Route = createFileRoute("/supplier/dashboard")({
  head: () => ({ meta: [{ title: "Dashboard · RSP MediBill ERP" }] }),
  component: SupplierDashboardPage,
});

function SupplierDashboardPage() {
  const navigate = useNavigate();
  const { state, activeBranchId } = useSupplierErp();
  const kpis = useMemo(() => computeSupplierKPIs(state, activeBranchId), [state, activeBranchId]);

  const salesTrendData = useMemo(() => {
    const map = new Map<string, { date: string; sales: number; collections: number }>();
    for (let d = 6; d >= 0; d--) {
      const dt = new Date(Date.now() - d * 86400_000).toISOString().slice(0, 10);
      map.set(dt, { date: dt.slice(5), sales: 0, collections: 0 });
    }
    for (const inv of state.invoices) {
      if (inv.status !== "finalized") continue;
      const entry = map.get(inv.invoiceDate);
      if (entry) entry.sales += inv.grandTotal;
    }
    for (const pay of state.payments) {
      const entry = map.get(pay.paymentDate);
      if (entry) entry.collections += pay.amount;
    }
    return Array.from(map.values());
  }, [state.invoices, state.payments]);

  const lowStockRows = useMemo(() => {
    const byProd = new Map<string, number>();
    for (const b of state.batches) {
      if (activeBranchId !== "all" && b.branchId !== activeBranchId) continue;
      byProd.set(b.productId, (byProd.get(b.productId) || 0) + b.qtyAvailable);
    }
    return state.products
      .map((p) => ({ ...p, stock: byProd.get(p.id) || 0 }))
      .filter((p) => p.stock <= p.minStockLevel)
      .slice(0, 6);
  }, [state.products, state.batches, activeBranchId]);

  const kpiCards = [
    { label: "Total Sales Today", value: `₹${kpis.totalSalesToday.toLocaleString("en-IN")}`, icon: IndianRupee, color: "text-emerald-700 bg-emerald-50" },
    { label: "Monthly Sales", value: `₹${kpis.monthlySales.toLocaleString("en-IN")}`, icon: TrendingUp, color: "text-blue-700 bg-blue-50" },
    { label: "Retailer Customers", value: String(kpis.totalRetailerCustomers), icon: Users, color: "text-indigo-700 bg-indigo-50" },
    { label: "Outstanding Amount", value: `₹${kpis.outstandingAmount.toLocaleString("en-IN")}`, icon: Wallet, color: "text-rose-700 bg-rose-50" },
    { label: "Payments Received", value: `₹${kpis.paymentsReceived.toLocaleString("en-IN")}`, icon: IndianRupee, color: "text-teal-700 bg-teal-50" },
    { label: "Medicine Products", value: String(kpis.totalMedicineProducts), icon: Pill, color: "text-purple-700 bg-purple-50" },
    { label: "Total Stock Value", value: `₹${kpis.totalStockValue.toLocaleString("en-IN")}`, icon: Boxes, color: "text-slate-800 bg-slate-100" },
    { label: "Low Stock Products", value: String(kpis.lowStockProducts), icon: AlertTriangle, color: "text-amber-700 bg-amber-50" },
    { label: "Expiring Stock (90d)", value: String(kpis.expiringStock), icon: Clock, color: "text-orange-700 bg-orange-50" },
    { label: "Active Branches", value: String(kpis.activeBranches), icon: GitBranch, color: "text-cyan-700 bg-cyan-50" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-slate-900">Supplier Distribution Overview</h1>
          <p className="text-xs text-slate-500">
            Real-time wholesale billing, batch stock, collections, and multi-branch telemetry.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => navigate({ to: "/supplier/invoices" })} className="bg-[#00A86B] hover:bg-[#008f5a] text-white text-xs gap-1.5">
            <Plus className="h-3.5 w-3.5" /> New Sales Invoice
          </Button>
          <Button size="sm" variant="outline" onClick={() => navigate({ to: "/supplier/customers" })} className="text-xs gap-1.5">
            <Users className="h-3.5 w-3.5" /> Add Retailer Customer
          </Button>
        </div>
      </div>

      {/* 10 KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {kpiCards.map((c) => {
          const Icon = c.icon;
          return (
            <Card key={c.label} className="border-slate-200 shadow-2xs">
              <CardContent className="p-3.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-slate-500 truncate">{c.label}</div>
                  <div className="text-lg font-black text-slate-900 mt-0.5 truncate">{c.value}</div>
                </div>
                <div className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 ${c.color}`}>
                  <Icon className="h-4 w-4" />
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 7-day Sales & Collections Trend */}
        <Card className="lg:col-span-2 border-slate-200 shadow-2xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold text-slate-800">
              7-Day Sales vs Collections Trend
            </CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={salesTrendData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="sales" name="Invoiced Sales" fill="#003B6F" radius={[4, 4, 0, 0]} />
                <Bar dataKey="collections" name="Collections" fill="#00A86B" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        {/* Low Stock Alerts */}
        <Card className="border-slate-200 shadow-2xs">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4 text-amber-600" /> Low Stock Alerts
            </CardTitle>
            <Button size="sm" variant="ghost" className="text-xs h-7" onClick={() => navigate({ to: "/supplier/inventory" })}>
              View Stock
            </Button>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {lowStockRows.length === 0 ? (
              <div className="py-8 text-center text-slate-400">All products are above minimum stock levels.</div>
            ) : (
              lowStockRows.map((p) => (
                <div key={p.id} className="p-2 rounded-lg bg-amber-50/70 border border-amber-200 flex items-center justify-between">
                  <div className="min-w-0 pr-2">
                    <div className="font-bold text-slate-900 truncate">{p.medicineName}</div>
                    <div className="text-[10px] text-slate-500">Min: {p.minStockLevel}</div>
                  </div>
                  <Badge variant="outline" className="bg-white text-amber-800 border-amber-300 text-[10px]">
                    {p.stock} left
                  </Badge>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {/* Recent Invoices */}
      <Card className="border-slate-200 shadow-2xs">
        <CardHeader className="pb-2 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
            <FileSpreadsheet className="h-4 w-4 text-[#003B6F]" /> Recent Sales Invoices
          </CardTitle>
          <Button size="sm" variant="outline" className="text-xs h-7" onClick={() => navigate({ to: "/supplier/invoices" })}>
            Manage All
          </Button>
        </CardHeader>
        <CardContent>
          {state.invoices.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">
              No sales invoices recorded yet. Create your first invoice from Sales Invoices.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b text-slate-500 text-left">
                    <th className="py-2 pr-3">Invoice No.</th>
                    <th className="py-2 pr-3">Date</th>
                    <th className="py-2 pr-3">Retailer Customer</th>
                    <th className="py-2 pr-3 text-right">Grand Total</th>
                    <th className="py-2 pr-3 text-right">Balance Due</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {state.invoices.slice(0, 6).map((inv) => (
                    <tr key={inv.id}>
                      <td className="py-2 pr-3 font-mono font-bold">{inv.invoiceNumber}</td>
                      <td className="py-2 pr-3">{inv.invoiceDate}</td>
                      <td className="py-2 pr-3 font-semibold">{inv.customerName}</td>
                      <td className="py-2 pr-3 text-right font-bold">₹{inv.grandTotal.toFixed(2)}</td>
                      <td className="py-2 pr-3 text-right text-rose-700 font-semibold">₹{inv.balanceDue.toFixed(2)}</td>
                      <td className="py-2">
                        <Badge variant="outline" className="text-[10px] capitalize">{inv.paymentStatus}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
