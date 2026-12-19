import { createFileRoute } from "@tanstack/react-router";
import { useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Truck, Download } from "lucide-react";
import { useSupplierErp } from "@/components/supplier/SupplierPortalLayout";
import { exportRowsToExcel } from "@/lib/supplier-erp-print";

export const Route = createFileRoute("/supplier/supplier-ledger")({
  head: () => ({ meta: [{ title: "Supplier Ledger · RSP MediBill ERP" }] }),
  component: SupplierVendorLedgerPage,
});

function SupplierVendorLedgerPage() {
  const { state } = useSupplierErp();
  const entries = useMemo(() => state.ledgerEntries.filter((e) => e.ledgerType === "vendor"), [state.ledgerEntries]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-black text-slate-900 flex items-center gap-2">
            <Truck className="h-5 w-5 text-[#003B6F]" /> Manufacturer / Supplier Ledger
          </h1>
          <p className="text-xs text-slate-500">Track payables and purchase bill settlements to pharma vendors.</p>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="text-xs gap-1.5"
          onClick={() =>
            exportRowsToExcel(
              "supplier_vendor_ledger",
              "VendorLedger",
              entries.map((e) => ({
                Date: e.entryDate,
                Vendor: e.partyName,
                Bill: e.referenceNo || e.referenceId,
                Paid: e.debitAmount,
                Billed: e.creditAmount,
                BalanceDue: e.balanceAfter,
              }))
            )
          }
        >
          <Download className="h-3.5 w-3.5" /> Export Excel
        </Button>
      </div>

      <Card className="border-slate-200">
        <CardHeader className="py-3"><CardTitle className="text-sm font-bold">Vendor Payables ({entries.length})</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b text-slate-500 text-left">
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Vendor</th>
                <th className="py-2 pr-3">Bill Ref</th>
                <th className="py-2 pr-3 text-right">Paid (Debit)</th>
                <th className="py-2 pr-3 text-right">Billed (Credit)</th>
                <th className="py-2 text-right">Payable Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {entries.length === 0 ? (
                <tr><td colSpan={6} className="py-6 text-center text-slate-400">No vendor ledger transactions yet.</td></tr>
              ) : (
                entries.map((e) => (
                  <tr key={e.id}>
                    <td className="py-2 pr-3">{e.entryDate}</td>
                    <td className="py-2 pr-3 font-semibold">{e.partyName}</td>
                    <td className="py-2 pr-3 font-mono">{e.referenceNo}</td>
                    <td className="py-2 pr-3 text-right text-emerald-700">₹{e.debitAmount.toFixed(2)}</td>
                    <td className="py-2 pr-3 text-right text-rose-700">₹{e.creditAmount.toFixed(2)}</td>
                    <td className="py-2 text-right font-bold">₹{e.balanceAfter.toFixed(2)}</td>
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
