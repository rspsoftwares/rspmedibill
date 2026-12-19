import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RotateCcw } from "lucide-react";
import { useSupplierErp } from "@/components/supplier/SupplierPortalLayout";
import { assertErpWritable, type SupplierSalesReturn } from "@/lib/supplier-erp-store";
import { toast } from "sonner";

export const Route = createFileRoute("/supplier/returns")({
  head: () => ({ meta: [{ title: "Sales Returns · RSP MediBill ERP" }] }),
  component: SupplierReturnsPage,
});

function SupplierReturnsPage() {
  const { state, activeBranchId, updateState } = useSupplierErp();
  const branchId = activeBranchId === "all" ? state.branches[0]?.id || "" : activeBranchId;

  const [customerId, setCustomerId] = useState(state.customers[0]?.id || "");
  const [batchId, setBatchId] = useState(state.batches[0]?.id || "");
  const [qty, setQty] = useState("1");
  const [reason, setReason] = useState("Damaged / Near Expiry Return");

  const handleCreateReturn = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      assertErpWritable(state);
      const cust = state.customers.find((c) => c.id === customerId);
      const batch = state.batches.find((b) => b.id === batchId);
      const prod = batch ? state.products.find((p) => p.id === batch.productId) : null;
      if (!cust || !batch || !prod) return toast.error("Select a customer and medicine batch");

      const q = Math.max(1, Number(qty) || 1);
      const sub = Math.round(q * batch.sellingRate * 100) / 100;
      const tax = Math.round(sub * (batch.gstPercent / 100) * 100) / 100;
      const grand = Math.round((sub + tax) * 100) / 100;
      const nowIso = new Date().toISOString();
      const retNo = `SR-${Date.now().toString().slice(-6)}`;

      const sr: SupplierSalesReturn = {
        id: `SRET-${Date.now()}`,
        companyId: state.company.id,
        branchId,
        customerId: cust.id,
        customerName: cust.shopName,
        returnNumber: retNo,
        returnDate: nowIso.slice(0, 10),
        reason,
        subtotal: sub,
        taxAmount: tax,
        grandTotal: grand,
        items: [
          {
            id: `SSRI-${Date.now()}`,
            productId: prod.id,
            batchId: batch.id,
            medicineName: prod.medicineName,
            batchNumber: batch.batchNumber,
            qty: q,
            rate: batch.sellingRate,
            gstPercent: batch.gstPercent,
            lineTotal: grand,
          },
        ],
        createdAt: nowIso,
      };

      const newCustBal = Math.round((cust.currentBalance - grand) * 100) / 100;

      updateState((prev) => ({
        ...prev,
        batches: prev.batches.map((b) =>
          b.id === batch.id ? { ...b, qtyAvailable: b.qtyAvailable + q, status: "active", updatedAt: nowIso } : b
        ),
        customers: prev.customers.map((c) =>
          c.id === cust.id ? { ...c, currentBalance: newCustBal } : c
        ),
        salesReturns: [sr, ...prev.salesReturns],
        stockMovements: [
          {
            id: `SSM-${Date.now()}`,
            companyId: prev.company.id,
            branchId,
            productId: prod.id,
            batchId: batch.id,
            batchNumber: batch.batchNumber,
            movementType: "sales_return",
            qtyChange: q,
            balanceAfter: batch.qtyAvailable + q,
            referenceId: sr.id,
            referenceNo: retNo,
            notes: reason,
            createdAt: nowIso,
          },
          ...prev.stockMovements,
        ],
        ledgerEntries: [
          {
            id: `SLE-${Date.now()}`,
            companyId: prev.company.id,
            branchId,
            ledgerType: "customer",
            partyId: cust.id,
            partyName: cust.shopName,
            entryDate: sr.returnDate,
            referenceType: "sales_return",
            referenceId: sr.id,
            referenceNo: retNo,
            debitAmount: 0,
            creditAmount: grand,
            balanceAfter: newCustBal,
            narration: `Sales Return / Credit Note ${retNo}`,
            createdAt: nowIso,
          },
          ...prev.ledgerEntries,
        ],
      }));

      toast.success(`Credit Note ${retNo} recorded (₹${grand.toFixed(2)}) & stock restored.`);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-black text-slate-900 flex items-center gap-2">
          <RotateCcw className="h-5 w-5 text-[#003B6F]" /> Sales Returns &amp; Credit Notes
        </h1>
        <p className="text-xs text-slate-500">Issue compliant credit notes and restock returned batches atomically.</p>
      </div>

      <Card className="border-slate-200">
        <CardHeader className="py-3"><CardTitle className="text-sm font-bold">Record Sales Return</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={handleCreateReturn} className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs items-end">
            <div>
              <Label className="text-xs font-semibold">Retailer Customer</Label>
              <Select value={customerId} onValueChange={setCustomerId}>
                <SelectTrigger className="h-8 text-xs mt-1"><SelectValue placeholder="Customer" /></SelectTrigger>
                <SelectContent>
                  {state.customers.map((c) => <SelectItem key={c.id} value={c.id}>{c.shopName}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs font-semibold">Returned Batch</Label>
              <Select value={batchId} onValueChange={setBatchId}>
                <SelectTrigger className="h-8 text-xs mt-1"><SelectValue placeholder="Batch" /></SelectTrigger>
                <SelectContent>
                  {state.batches.map((b) => {
                    const p = state.products.find((x) => x.id === b.productId);
                    return <SelectItem key={b.id} value={b.id}>{p?.medicineName} · {b.batchNumber}</SelectItem>;
                  })}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs font-semibold">Qty</Label>
              <Input type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} className="h-8 text-xs mt-1" />
            </div>
            <div>
              <Label className="text-xs font-semibold">Reason</Label>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} className="h-8 text-xs mt-1" />
            </div>
            <Button type="submit" size="sm" className="bg-[#003B6F] text-white text-xs sm:col-span-4 w-fit">
              Issue Credit Note &amp; Restock
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card className="border-slate-200">
        <CardContent className="pt-4 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b text-slate-500 text-left">
                <th className="py-2 pr-3">Return No.</th>
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Customer</th>
                <th className="py-2 pr-3">Reason</th>
                <th className="py-2 text-right">Credit Total</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {state.salesReturns.length === 0 ? (
                <tr><td colSpan={5} className="py-6 text-center text-slate-400">No sales returns recorded yet.</td></tr>
              ) : (
                state.salesReturns.map((sr) => (
                  <tr key={sr.id}>
                    <td className="py-2 pr-3 font-mono font-bold">{sr.returnNumber}</td>
                    <td className="py-2 pr-3">{sr.returnDate}</td>
                    <td className="py-2 pr-3 font-semibold">{sr.customerName}</td>
                    <td className="py-2 pr-3 text-slate-600">{sr.reason}</td>
                    <td className="py-2 text-right font-bold text-emerald-700">₹{sr.grandTotal.toFixed(2)}</td>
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
