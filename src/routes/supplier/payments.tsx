import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { IndianRupee } from "lucide-react";
import { useSupplierErp } from "@/components/supplier/SupplierPortalLayout";
import { assertErpWritable, type SupplierPayment } from "@/lib/supplier-erp-store";
import { toast } from "sonner";

export const Route = createFileRoute("/supplier/payments")({
  head: () => ({ meta: [{ title: "Payments & Collections · RSP MediBill ERP" }] }),
  component: SupplierPaymentsPage,
});

function SupplierPaymentsPage() {
  const { state, activeBranchId, updateState } = useSupplierErp();
  const branchId = activeBranchId === "all" ? state.branches[0]?.id || "" : activeBranchId;

  const [customerId, setCustomerId] = useState(state.customers[0]?.id || "");
  const [amount, setAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "upi" | "bank_transfer" | "cheque" | "other">("upi");
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [referenceNumber, setReferenceNumber] = useState("");

  const handleRecordPayment = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      assertErpWritable(state);
      const cust = state.customers.find((c) => c.id === customerId);
      const payAmt = Number(amount) || 0;
      if (!cust) return toast.error("Select a customer");
      if (payAmt <= 0) return toast.error("Enter a positive payment amount");

      const nowIso = new Date().toISOString();
      const receiptNumber = `RCPT-${Date.now().toString().slice(-6)}`;
      const paymentId = `SPAY-${Date.now()}`;

      updateState((prev) => {
        let remaining = payAmt;
        const allocations: SupplierPayment["allocations"] = [];
        const updatedInvoices = prev.invoices.map((inv) => {
          if (inv.customerId === cust.id && inv.status === "finalized" && inv.balanceDue > 0 && remaining > 0) {
            const alloc = Math.min(remaining, inv.balanceDue);
            remaining = Math.round((remaining - alloc) * 100) / 100;
            const newRec = Math.round((inv.amountReceived + alloc) * 100) / 100;
            const newDue = Math.round(Math.max(0, inv.grandTotal - newRec) * 100) / 100;
            allocations.push({ invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, amount: alloc });
            return {
              ...inv,
              amountReceived: newRec,
              balanceDue: newDue,
              paymentStatus: (newDue <= 0 ? "paid" : "partial") as "paid" | "partial",
            };
          }
          return inv;
        });

        const newBal = Math.round((cust.currentBalance - payAmt) * 100) / 100;
        const payRec: SupplierPayment = {
          id: paymentId,
          companyId: prev.company.id,
          branchId,
          customerId: cust.id,
          customerName: cust.shopName,
          receiptNumber,
          paymentDate,
          paymentMethod,
          referenceNumber: referenceNumber.trim() || undefined,
          amount: payAmt,
          unallocatedAmount: remaining,
          allocations,
          createdAt: nowIso,
        };

        return {
          ...prev,
          invoices: updatedInvoices,
          customers: prev.customers.map((c) => (c.id === cust.id ? { ...c, currentBalance: newBal } : c)),
          payments: [payRec, ...prev.payments],
          ledgerEntries: [
            {
              id: `SLE-${Date.now()}`,
              companyId: prev.company.id,
              branchId,
              ledgerType: "customer",
              partyId: cust.id,
              partyName: cust.shopName,
              entryDate: paymentDate,
              referenceType: "payment",
              referenceId: paymentId,
              referenceNo: receiptNumber,
              debitAmount: 0,
              creditAmount: payAmt,
              balanceAfter: newBal,
              narration: `Receipt ${receiptNumber} (${paymentMethod.toUpperCase()})`,
              createdAt: nowIso,
            },
            ...prev.ledgerEntries,
          ],
        };
      });

      toast.success(`Payment receipt ${receiptNumber} saved & allocated.`);
      setAmount("");
      setReferenceNumber("");
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-black text-slate-900 flex items-center gap-2">
          <IndianRupee className="h-5 w-5 text-[#00A86B]" /> Payments &amp; Collections
        </h1>
        <p className="text-xs text-slate-500">Collect partial/full/advance payments and auto-allocate to open customer invoices.</p>
      </div>

      <Card className="border-slate-200">
        <CardHeader className="py-3"><CardTitle className="text-sm font-bold">Receive Retailer Payment</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={handleRecordPayment} className="grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs items-end">
            <div className="sm:col-span-2">
              <Label className="text-xs font-semibold">Retailer Customer *</Label>
              <Select value={customerId} onValueChange={setCustomerId}>
                <SelectTrigger className="h-8 text-xs mt-1"><SelectValue placeholder="Customer" /></SelectTrigger>
                <SelectContent>
                  {state.customers.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.shopName} (Due ₹{c.currentBalance.toFixed(2)})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs font-semibold">Amount (₹) *</Label>
              <Input type="number" step="0.01" min="1" value={amount} onChange={(e) => setAmount(e.target.value)} className="h-8 text-xs mt-1" required />
            </div>
            <div>
              <Label className="text-xs font-semibold">Method</Label>
              <Select value={paymentMethod} onValueChange={(v) => setPaymentMethod(v as any)}>
                <SelectTrigger className="h-8 text-xs mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="upi">UPI</SelectItem>
                  <SelectItem value="cash">Cash</SelectItem>
                  <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                  <SelectItem value="cheque">Cheque</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs font-semibold">UTR / Ref No.</Label>
              <Input value={referenceNumber} onChange={(e) => setReferenceNumber(e.target.value)} className="h-8 text-xs mt-1" />
            </div>
            <Button type="submit" size="sm" className="bg-[#00A86B] hover:bg-[#008f5a] text-white text-xs sm:col-span-5 w-fit">
              Record Payment &amp; Allocate
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card className="border-slate-200">
        <CardContent className="pt-4 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b text-slate-500 text-left">
                <th className="py-2 pr-3">Receipt No.</th>
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Customer</th>
                <th className="py-2 pr-3">Method / Ref</th>
                <th className="py-2 pr-3">Allocated To</th>
                <th className="py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {state.payments.length === 0 ? (
                <tr><td colSpan={6} className="py-6 text-center text-slate-400">No payments collected yet.</td></tr>
              ) : (
                state.payments.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2 pr-3 font-mono font-bold">{p.receiptNumber}</td>
                    <td className="py-2 pr-3">{p.paymentDate}</td>
                    <td className="py-2 pr-3 font-semibold">{p.customerName}</td>
                    <td className="py-2 pr-3 uppercase">{p.paymentMethod} {p.referenceNumber ? `· ${p.referenceNumber}` : ""}</td>
                    <td className="py-2 pr-3 text-[11px]">{p.allocations.map((a) => `${a.invoiceNumber} (₹${a.amount})`).join(", ") || "Advance"}</td>
                    <td className="py-2 text-right font-bold text-emerald-700">₹{p.amount.toFixed(2)}</td>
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
