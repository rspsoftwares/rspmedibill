import { createFileRoute } from "@tanstack/react-router";
import { useState, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BarChart3, Download, Printer } from "lucide-react";
import { useSupplierErp } from "@/components/supplier/SupplierPortalLayout";
import { exportRowsToExcel } from "@/lib/supplier-erp-print";

export const Route = createFileRoute("/supplier/reports")({
  head: () => ({ meta: [{ title: "Reports · RSP MediBill ERP" }] }),
  component: SupplierReportsPage,
});

function SupplierReportsPage() {
  const { state, activeBranchId } = useSupplierErp();
  const [tab, setTab] = useState("sales");

  const activeInvoices = useMemo(
    () =>
      state.invoices.filter(
        (i) => i.status === "finalized" && (activeBranchId === "all" || i.branchId === activeBranchId)
      ),
    [state.invoices, activeBranchId]
  );

  const productSales = useMemo(() => {
    const map = new Map<string, { name: string; qty: number; freeQty: number; netAmount: number }>();
    for (const inv of activeInvoices) {
      for (const l of inv.items) {
        const cur = map.get(l.productId) || { name: l.medicineName, qty: 0, freeQty: 0, netAmount: 0 };
        cur.qty += l.qty;
        cur.freeQty += l.freeQty;
        cur.netAmount += l.lineTotal;
        map.set(l.productId, cur);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.netAmount - a.netAmount);
  }, [activeInvoices]);

  const branchSales = useMemo(() => {
    return state.branches.map((b) => {
      const invs = state.invoices.filter((i) => i.status === "finalized" && i.branchId === b.id);
      return {
        branchCode: b.branchCode,
        branchName: b.branchName,
        invoiceCount: invs.length,
        totalSales: invs.reduce((s, i) => s + i.grandTotal, 0),
        collected: invs.reduce((s, i) => s + i.amountReceived, 0),
        outstanding: invs.reduce((s, i) => s + i.balanceDue, 0),
      };
    });
  }, [state.branches, state.invoices]);

  const expiringBatches = useMemo(() => {
    const horizon = new Date(Date.now() + 90 * 86400_000).toISOString().slice(0, 10);
    return state.batches
      .filter((b) => b.qtyAvailable > 0 && b.expiryDate <= horizon)
      .map((b) => ({
        medicineName: state.products.find((p) => p.id === b.productId)?.medicineName || b.productId,
        branch: state.branches.find((br) => br.id === b.branchId)?.branchCode || b.branchId,
        batchNumber: b.batchNumber,
        expiryDate: b.expiryDate,
        qtyAvailable: b.qtyAvailable,
      }));
  }, [state.batches, state.products, state.branches]);

  const handleExportActive = () => {
    if (tab === "sales") {
      exportRowsToExcel(
        "supplier_sales_report",
        "SalesReport",
        activeInvoices.map((i) => ({
          InvoiceNo: i.invoiceNumber,
          Date: i.invoiceDate,
          Customer: i.customerName,
          Taxable: i.taxableValue,
          GST: i.cgstTotal + i.sgstTotal + i.igstTotal,
          GrandTotal: i.grandTotal,
          Received: i.amountReceived,
          BalanceDue: i.balanceDue,
        }))
      );
    } else if (tab === "outstanding") {
      exportRowsToExcel(
        "supplier_outstanding_report",
        "Outstanding",
        state.customers.map((c) => ({
          CustomerID: c.id,
          ShopName: c.shopName,
          Mobile: c.mobile,
          CreditLimit: c.creditLimit,
          OutstandingBalance: c.currentBalance,
        }))
      );
    } else if (tab === "products") {
      exportRowsToExcel("supplier_product_sales", "ProductSales", productSales);
    } else if (tab === "branches") {
      exportRowsToExcel("supplier_branch_sales", "BranchSales", branchSales);
    } else {
      exportRowsToExcel("supplier_batch_expiry_report", "ExpiringBatches", expiringBatches);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-slate-900 flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-[#003B6F]" /> Analytics &amp; Business Reports
          </h1>
          <p className="text-xs text-slate-500">
            Daily, monthly, retailer-wise, product-wise, branch-wise, outstanding, collection, and expiry reports.
          </p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => window.print()} className="text-xs gap-1.5">
            <Printer className="h-3.5 w-3.5" /> Print PDF
          </Button>
          <Button size="sm" onClick={handleExportActive} className="bg-[#00A86B] hover:bg-[#008f5a] text-white text-xs gap-1.5">
            <Download className="h-3.5 w-3.5" /> Export Excel
          </Button>
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab} className="space-y-3">
        <TabsList className="flex flex-wrap h-auto gap-1 bg-white border border-slate-200 p-1">
          <TabsTrigger value="sales" className="text-xs">Sales &amp; Invoices</TabsTrigger>
          <TabsTrigger value="outstanding" className="text-xs">Outstanding &amp; Collections</TabsTrigger>
          <TabsTrigger value="products" className="text-xs">Product-wise Sales</TabsTrigger>
          <TabsTrigger value="branches" className="text-xs">Branch-wise Consolidated</TabsTrigger>
          <TabsTrigger value="expiry" className="text-xs">Stock, Low-Stock &amp; Expiry</TabsTrigger>
        </TabsList>

        <TabsContent value="sales">
          <Card className="border-slate-200"><CardContent className="pt-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Invoice</th><th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Customer</th><th className="py-2 pr-3 text-right">Total</th><th className="py-2 text-right">Balance</th></tr></thead>
              <tbody className="divide-y">
                {activeInvoices.map((i) => (
                  <tr key={i.id}><td className="py-2 pr-3 font-mono font-bold">{i.invoiceNumber}</td><td className="py-2 pr-3">{i.invoiceDate}</td><td className="py-2 pr-3">{i.customerName}</td><td className="py-2 pr-3 text-right font-bold">₹{i.grandTotal.toFixed(2)}</td><td className="py-2 text-right text-rose-700">₹{i.balanceDue.toFixed(2)}</td></tr>
                ))}
              </tbody>
            </table>
          </CardContent></Card>
        </TabsContent>

        <TabsContent value="outstanding">
          <Card className="border-slate-200"><CardContent className="pt-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Retailer</th><th className="py-2 pr-3">Mobile</th><th className="py-2 pr-3 text-right">Credit Limit</th><th className="py-2 text-right">Current Due</th></tr></thead>
              <tbody className="divide-y">
                {state.customers.map((c) => (
                  <tr key={c.id}><td className="py-2 pr-3 font-bold">{c.shopName}</td><td className="py-2 pr-3 font-mono">{c.mobile}</td><td className="py-2 pr-3 text-right">₹{c.creditLimit.toFixed(0)}</td><td className="py-2 text-right font-bold text-rose-700">₹{c.currentBalance.toFixed(2)}</td></tr>
                ))}
              </tbody>
            </table>
          </CardContent></Card>
        </TabsContent>

        <TabsContent value="products">
          <Card className="border-slate-200"><CardContent className="pt-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Product</th><th className="py-2 pr-3 text-right">Qty Sold</th><th className="py-2 pr-3 text-right">Free Qty</th><th className="py-2 text-right">Net Revenue</th></tr></thead>
              <tbody className="divide-y">
                {productSales.map((p) => (
                  <tr key={p.name}><td className="py-2 pr-3 font-bold">{p.name}</td><td className="py-2 pr-3 text-right">{p.qty}</td><td className="py-2 pr-3 text-right">{p.freeQty}</td><td className="py-2 text-right font-bold">₹{p.netAmount.toFixed(2)}</td></tr>
                ))}
              </tbody>
            </table>
          </CardContent></Card>
        </TabsContent>

        <TabsContent value="branches">
          <Card className="border-slate-200"><CardContent className="pt-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Branch</th><th className="py-2 pr-3 text-right">Invoices</th><th className="py-2 pr-3 text-right">Total Sales</th><th className="py-2 pr-3 text-right">Collected</th><th className="py-2 text-right">Outstanding</th></tr></thead>
              <tbody className="divide-y">
                {branchSales.map((b) => (
                  <tr key={b.branchCode}><td className="py-2 pr-3 font-bold">{b.branchCode} · {b.branchName}</td><td className="py-2 pr-3 text-right">{b.invoiceCount}</td><td className="py-2 pr-3 text-right font-bold">₹{b.totalSales.toFixed(2)}</td><td className="py-2 pr-3 text-right text-emerald-700">₹{b.collected.toFixed(2)}</td><td className="py-2 text-right text-rose-700">₹{b.outstanding.toFixed(2)}</td></tr>
                ))}
              </tbody>
            </table>
          </CardContent></Card>
        </TabsContent>

        <TabsContent value="expiry">
          <Card className="border-slate-200"><CardHeader className="py-3"><CardTitle className="text-sm font-bold">Batches Expiring Within 90 Days</CardTitle></CardHeader><CardContent className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Medicine</th><th className="py-2 pr-3">Branch</th><th className="py-2 pr-3">Batch</th><th className="py-2 pr-3">Expiry</th><th className="py-2 text-right">Qty</th></tr></thead>
              <tbody className="divide-y">
                {expiringBatches.length === 0 ? (
                  <tr><td colSpan={5} className="py-6 text-center text-slate-400">No batches expiring within 90 days.</td></tr>
                ) : (
                  expiringBatches.map((b, i) => (
                    <tr key={i}><td className="py-2 pr-3 font-bold">{b.medicineName}</td><td className="py-2 pr-3">{b.branch}</td><td className="py-2 pr-3 font-mono">{b.batchNumber}</td><td className="py-2 pr-3 text-rose-700 font-semibold">{b.expiryDate}</td><td className="py-2 text-right font-bold">{b.qtyAvailable}</td></tr>
                  ))
                )}
              </tbody>
            </table>
          </CardContent></Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
