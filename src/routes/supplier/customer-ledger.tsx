import { createFileRoute } from "@tanstack/react-router";
import { useState, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BookOpen, Download } from "lucide-react";
import { useSupplierErp } from "@/components/supplier/SupplierPortalLayout";
import { exportRowsToExcel } from "@/lib/supplier-erp-print";

export const Route = createFileRoute("/supplier/customer-ledger")({
  head: () => ({ meta: [{ title: "Customer Ledger · RSP MediBill ERP" }] }),
  component: SupplierCustomerLedgerPage,
});

function SupplierCustomerLedgerPage() {
  const { state } = useSupplierErp();
  const [customerId, setCustomerId] = useState<string>("all");

  const entries = useMemo(() => {
    return state.ledgerEntries.filter(
      (e) => e.ledgerType === "customer" && (customerId === "all" || e.partyId === customerId)
    );
  }, [state.ledgerEntries, customerId]);

  const handleExport = () => {
    exportRowsToExcel(
      "supplier_customer_ledger",
      "CustomerLedger",
      entries.map((e) => ({
        Date: e.entryDate,
        Customer: e.partyName,
        Reference: e.referenceNo || e.referenceId,
        Narration: e.narration,
        Debit: e.debitAmount,
        Credit: e.creditAmount,
        Balance: e.balanceAfter,
      }))
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-slate-900 flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-[#003B6F]" /> Customer Statement &amp; Ledger
          </h1>
          <p className="text-xs text-slate-500">Detailed debit/credit running balance across retailer accounts.</p>
        </div>
        <Button size="sm" variant="outline" onClick={handleExport} className="text-xs gap-1.5">
          <Download className="h-3.5 w-3.5" /> Export Excel
        </Button>
      </div>

      <Card className="border-slate-200">
        <CardHeader className="py-3 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-bold">Ledger Entries ({entries.length})</CardTitle>
          <Select value={customerId} onValueChange={setCustomerId}>
            <SelectTrigger className="h-8 text-xs w-60"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Retailer Customers</SelectItem>
              {state.customers.map((c) => <SelectItem key={c.id} value={c.id}>{c.shopName}</SelectItem>)}
            </SelectContent>
          </Select>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b text-slate-500 text-left">
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Retailer</th>
                <th className="py-2 pr-3">Reference</th>
                <th className="py-2 pr-3">Narration</th>
                <th className="py-2 pr-3 text-right">Debit</th>
                <th className="py-2 pr-3 text-right">Credit</th>
                <th className="py-2 text-right">Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {entries.length === 0 ? (
                <tr><td colSpan={7} className="py-6 text-center text-slate-400">No ledger entries recorded yet.</td></tr>
              ) : (
                entries.map((e) => (
                  <tr key={e.id}>
                    <td className="py-2 pr-3">{e.entryDate}</td>
                    <td className="py-2 pr-3 font-semibold">{e.partyName}</td>
                    <td className="py-2 pr-3 font-mono">{e.referenceNo || e.referenceId}</td>
                    <td className="py-2 pr-3 text-slate-600">{e.narration}</td>
                    <td className="py-2 pr-3 text-right text-rose-700">{e.debitAmount > 0 ? `₹${e.debitAmount.toFixed(2)}` : "—"}</td>
                    <td className="py-2 pr-3 text-right text-emerald-700">{e.creditAmount > 0 ? `₹${e.creditAmount.toFixed(2)}` : "—"}</td>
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
