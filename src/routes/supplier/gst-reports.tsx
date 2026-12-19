import { createFileRoute } from "@tanstack/react-router";
import { useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Receipt, Download } from "lucide-react";
import { useSupplierErp } from "@/components/supplier/SupplierPortalLayout";
import { buildSupplierGstReport } from "@/lib/supplier-erp-store";
import { exportRowsToExcel } from "@/lib/supplier-erp-print";

export const Route = createFileRoute("/supplier/gst-reports")({
  head: () => ({ meta: [{ title: "GST & HSN Reports · RSP MediBill ERP" }] }),
  component: SupplierGstReportsPage,
});

function SupplierGstReportsPage() {
  const { state, activeBranchId } = useSupplierErp();
  const branchInvoices = useMemo(
    () =>
      state.invoices.filter(
        (i) => activeBranchId === "all" || i.branchId === activeBranchId
      ),
    [state.invoices, activeBranchId]
  );

  const gstSummary = useMemo(() => buildSupplierGstReport(branchInvoices), [branchInvoices]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-black text-slate-900 flex items-center gap-2">
            <Receipt className="h-5 w-5 text-[#00A86B]" /> GST &amp; HSN Tax Reports
          </h1>
          <p className="text-xs text-slate-500">B2B GSTR-1 invoice tax liability and HSN-wise breakup (CGST, SGST, IGST).</p>
        </div>
        <Button
          size="sm"
          className="bg-[#00A86B] hover:bg-[#008f5a] text-white text-xs gap-1.5"
          onClick={() => exportRowsToExcel("supplier_hsn_gst_summary", "HSNSummary", gstSummary.hsnSummary)}
        >
          <Download className="h-3.5 w-3.5" /> Export HSN Excel
        </Button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: "Taxable Value", value: `₹${gstSummary.totalTaxable.toFixed(2)}` },
          { label: "CGST", value: `₹${gstSummary.totalCgst.toFixed(2)}` },
          { label: "SGST", value: `₹${gstSummary.totalSgst.toFixed(2)}` },
          { label: "IGST", value: `₹${gstSummary.totalIgst.toFixed(2)}` },
          { label: "Invoice Value", value: `₹${gstSummary.totalGrand.toFixed(2)}` },
        ].map((card) => (
          <Card key={card.label} className="border-slate-200">
            <CardContent className="p-3.5">
              <div className="text-[11px] font-semibold text-slate-500">{card.label}</div>
              <div className="text-base font-black text-slate-900 mt-0.5">{card.value}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="border-slate-200">
        <CardHeader className="py-3"><CardTitle className="text-sm font-bold">HSN-Wise GST Summary</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b text-slate-500 text-left">
                <th className="py-2 pr-3">HSN Code</th>
                <th className="py-2 pr-3 text-right">GST %</th>
                <th className="py-2 pr-3 text-right">Qty</th>
                <th className="py-2 pr-3 text-right">Taxable Value</th>
                <th className="py-2 pr-3 text-right">CGST</th>
                <th className="py-2 pr-3 text-right">SGST</th>
                <th className="py-2 pr-3 text-right">IGST</th>
                <th className="py-2 text-right">Total Value</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {gstSummary.hsnSummary.length === 0 ? (
                <tr><td colSpan={8} className="py-6 text-center text-slate-400">No finalized invoices to compute GST summary.</td></tr>
              ) : (
                gstSummary.hsnSummary.map((h) => (
                  <tr key={`${h.hsnCode}-${h.gstPercent}`}>
                    <td className="py-2 pr-3 font-mono font-bold">{h.hsnCode}</td>
                    <td className="py-2 pr-3 text-right">{h.gstPercent}%</td>
                    <td className="py-2 pr-3 text-right">{h.qty}</td>
                    <td className="py-2 pr-3 text-right">₹{h.taxableValue.toFixed(2)}</td>
                    <td className="py-2 pr-3 text-right">₹{h.cgstAmount.toFixed(2)}</td>
                    <td className="py-2 pr-3 text-right">₹{h.sgstAmount.toFixed(2)}</td>
                    <td className="py-2 pr-3 text-right">₹{h.igstAmount.toFixed(2)}</td>
                    <td className="py-2 text-right font-bold">₹{h.totalValue.toFixed(2)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
