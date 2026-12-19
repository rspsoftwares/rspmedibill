import { createFileRoute } from "@tanstack/react-router";
import { useState, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FileSpreadsheet, Plus, Printer, Trash2, XCircle, AlertTriangle } from "lucide-react";
import { useSupplierErp } from "@/components/supplier/SupplierPortalLayout";
import {
  applySupplierInvoiceAtomic,
  calculateSupplierInvoiceTotals,
  type SupplierInvoiceLineInput,
  type SupplierSalesInvoice,
} from "@/lib/supplier-erp-store";
import { rpcFinalizeSupplierInvoice } from "@/lib/supplier-erp-supabase";
import { printSupplierTaxInvoice } from "@/lib/supplier-erp-print";
import { toast } from "sonner";

export const Route = createFileRoute("/supplier/invoices")({
  head: () => ({ meta: [{ title: "Sales Invoices · RSP MediBill ERP" }] }),
  component: SupplierInvoicesPage,
});

function SupplierInvoicesPage() {
  const { state, user, activeBranchId, updateState } = useSupplierErp();
  const branchId = activeBranchId === "all" ? state.branches[0]?.id || "" : activeBranchId;
  const branch = state.branches.find((b) => b.id === branchId);

  const [customerId, setCustomerId] = useState(state.customers[0]?.id || "");
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState(() =>
    new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10)
  );
  const [additionalCharges, setAdditionalCharges] = useState("0");
  const [amountReceived, setAmountReceived] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "upi" | "bank_transfer" | "cheque">("upi");
  const [notes, setNotes] = useState("");

  // Line Builder
  const [selectedBatchId, setSelectedBatchId] = useState("");
  const [lineQty, setLineQty] = useState("1");
  const [lineFreeQty, setLineFreeQty] = useState("0");
  const [lineDiscPct, setLineDiscPct] = useState("0");
  const [lines, setLines] = useState<SupplierInvoiceLineInput[]>([]);

  const customer = state.customers.find((c) => c.id === customerId);
  const branchBatches = useMemo(
    () => state.batches.filter((b) => b.branchId === branchId && b.qtyAvailable > 0),
    [state.batches, branchId]
  );

  const previewCalc = useMemo(
    () =>
      calculateSupplierInvoiceTotals(
        lines,
        branch?.state || state.company.state,
        customer?.state || state.company.state,
        Number(additionalCharges) || 0
      ),
    [lines, branch?.state, state.company.state, customer?.state, additionalCharges]
  );

  const creditExceeded =
    customer && customer.creditLimit > 0 && customer.currentBalance + previewCalc.grandTotal > customer.creditLimit;

  const handleAddLine = () => {
    const batch = branchBatches.find((b) => b.id === selectedBatchId);
    if (!batch) return toast.error("Select a batch with available stock");
    const prod = state.products.find((p) => p.id === batch.productId);
    if (!prod) return;

    const q = Math.max(1, Number(lineQty) || 1);
    const fq = Math.max(0, Number(lineFreeQty) || 0);
    if (!state.company.allowNegativeStock && q + fq > batch.qtyAvailable) {
      return toast.error(`Only ${batch.qtyAvailable} units available in batch ${batch.batchNumber}`);
    }

    setLines((prev) => [
      ...prev,
      {
        productId: prod.id,
        batchId: batch.id,
        medicineName: prod.medicineName,
        hsnCode: prod.hsnCode,
        packSize: prod.packSize,
        batchNumber: batch.batchNumber,
        expiryDate: batch.expiryDate,
        qty: q,
        freeQty: fq,
        mrp: batch.mrp,
        sellingRate: batch.sellingRate,
        discountPercent: Number(lineDiscPct) || 0,
        gstPercent: batch.gstPercent,
      },
    ]);
    setSelectedBatchId("");
    setLineQty("1");
    setLineFreeQty("0");
  };

  const handleFinalizeInvoice = async () => {
    if (!customer) return toast.error("Select a retailer customer");
    if (!lines.length) return toast.error("Add at least one medicine batch to the invoice");
    const idempotencyKey = `IDEMP-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    try {
      let finalizedNumber = "";
      updateState((prev) => {
        const res = applySupplierInvoiceAtomic(prev, {
          branchId,
          customerId: customer.id,
          invoiceDate,
          dueDate,
          additionalCharges: Number(additionalCharges) || 0,
          amountReceived: Number(amountReceived) || 0,
          paymentMethod,
          notes: notes.trim() || undefined,
          idempotencyKey,
          actorName: user?.name || prev.company.ownerName,
          items: lines,
        });
        finalizedNumber = res.invoice.invoiceNumber;
        return res.state;
      });

      // Attempt server RPC sync if remote tables exist
      rpcFinalizeSupplierInvoice({
        companyId: state.company.id,
        branchId,
        customerId: customer.id,
        invoiceDate,
        dueDate,
        additionalCharges: Number(additionalCharges) || 0,
        amountReceived: Number(amountReceived) || 0,
        paymentMethod,
        notes: notes.trim() || undefined,
        idempotencyKey,
        items: lines,
      }).catch(() => {});

      toast.success(`Invoice ${finalizedNumber} finalized atomically.`);
      setLines([]);
      setAmountReceived("0");
      setAdditionalCharges("0");
      setNotes("");
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleCancelInvoice = (inv: SupplierSalesInvoice) => {
    if (inv.status === "cancelled") return;
    if (!confirm(`Cancel ${inv.invoiceNumber}? This restores batch quantities and reverses the customer ledger.`)) return;
    updateState((prev) => {
      const batchesClone = prev.batches.map((b) => ({ ...b }));
      for (const item of inv.items) {
        const batch = batchesClone.find((b) => b.id === item.batchId);
        if (batch) {
          batch.qtyAvailable += item.qty + item.freeQty;
          batch.status = "active";
        }
      }
      const cust = prev.customers.find((c) => c.id === inv.customerId);
      const newCustBal = Math.round(((cust?.currentBalance || 0) - inv.grandTotal) * 100) / 100;
      return {
        ...prev,
        batches: batchesClone,
        invoices: prev.invoices.map((x) =>
          x.id === inv.id ? { ...x, status: "cancelled", balanceDue: 0, cancelledAt: new Date().toISOString() } : x
        ),
        customers: prev.customers.map((c) => (c.id === inv.customerId ? { ...c, currentBalance: newCustBal } : c)),
        ledgerEntries: [
          {
            id: `SLE-${Date.now()}`,
            companyId: prev.company.id,
            branchId: inv.branchId,
            ledgerType: "customer",
            partyId: inv.customerId,
            partyName: inv.customerName,
            entryDate: new Date().toISOString().slice(0, 10),
            referenceType: "invoice_cancel",
            referenceId: inv.id,
            referenceNo: inv.invoiceNumber,
            debitAmount: 0,
            creditAmount: inv.grandTotal,
            balanceAfter: newCustBal,
            narration: `Cancelled Invoice ${inv.invoiceNumber}`,
            createdAt: new Date().toISOString(),
          },
          ...prev.ledgerEntries,
        ],
      };
    });
    toast.success(`Invoice ${inv.invoiceNumber} cancelled & stock restored.`);
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-black text-slate-900 flex items-center gap-2">
          <FileSpreadsheet className="h-5 w-5 text-[#00A86B]" /> Supplier B2B Sales Invoices
        </h1>
        <p className="text-xs text-slate-500">
          Transaction-safe wholesale invoicing with CGST/SGST or IGST tax engine, batch deduction & A4 Tax Invoice print.
        </p>
      </div>

      {/* Invoice Builder */}
      <Card className="border-slate-200">
        <CardHeader className="py-3 border-b border-slate-100">
          <CardTitle className="text-sm font-bold">Create Tax Invoice</CardTitle>
        </CardHeader>
        <CardContent className="pt-4 space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <Label className="text-xs font-semibold">Retailer Customer *</Label>
              <Select value={customerId} onValueChange={setCustomerId}>
                <SelectTrigger className="h-8 text-xs mt-1"><SelectValue placeholder="Choose retailer" /></SelectTrigger>
                <SelectContent>
                  {state.customers.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.shopName} ({c.state} · Bal ₹{c.currentBalance.toFixed(0)})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs font-semibold">Invoice Date</Label>
              <Input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} className="h-8 text-xs mt-1" />
            </div>
            <div>
              <Label className="text-xs font-semibold">Due Date</Label>
              <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="h-8 text-xs mt-1" />
            </div>
          </div>

          {creditExceeded && (
            <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
              <span>Warning: Credit limit ₹{customer?.creditLimit.toFixed(0)} will be exceeded after this invoice.</span>
            </div>
          )}

          {/* Add Batch Row */}
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-6 gap-2 items-end">
            <div className="sm:col-span-2">
              <Label className="text-[11px] font-semibold">Select Medicine Batch ({branch?.branchCode})</Label>
              <Select value={selectedBatchId} onValueChange={setSelectedBatchId}>
                <SelectTrigger className="h-8 text-xs bg-white mt-1"><SelectValue placeholder="Choose medicine batch" /></SelectTrigger>
                <SelectContent>
                  {branchBatches.map((b) => {
                    const p = state.products.find((pr) => pr.id === b.productId);
                    return (
                      <SelectItem key={b.id} value={b.id}>
                        {p?.medicineName} · {b.batchNumber} (Exp {b.expiryDate} · {b.qtyAvailable} avail · ₹{b.sellingRate})
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-[11px] font-semibold">Qty</Label>
              <Input type="number" min={1} value={lineQty} onChange={(e) => setLineQty(e.target.value)} className="h-8 text-xs bg-white mt-1" />
            </div>
            <div>
              <Label className="text-[11px] font-semibold">Free</Label>
              <Input type="number" min={0} value={lineFreeQty} onChange={(e) => setLineFreeQty(e.target.value)} className="h-8 text-xs bg-white mt-1" />
            </div>
            <div>
              <Label className="text-[11px] font-semibold">Disc %</Label>
              <Input type="number" min={0} max={100} value={lineDiscPct} onChange={(e) => setLineDiscPct(e.target.value)} className="h-8 text-xs bg-white mt-1" />
            </div>
            <Button type="button" size="sm" onClick={handleAddLine} className="h-8 bg-[#003B6F] text-white text-xs gap-1">
              <Plus className="h-3.5 w-3.5" /> Add Row
            </Button>
          </div>

          {lines.length > 0 && (
            <div className="overflow-x-auto border rounded-lg">
              <table className="w-full text-xs">
                <thead className="bg-slate-100 text-slate-600">
                  <tr>
                    <th className="p-2 text-left">Medicine</th>
                    <th className="p-2">Batch / Exp</th>
                    <th className="p-2 text-right">Qty+Free</th>
                    <th className="p-2 text-right">Rate</th>
                    <th className="p-2 text-right">Taxable</th>
                    <th className="p-2 text-right">GST</th>
                    <th className="p-2 text-right">Total</th>
                    <th className="p-2"></th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {previewCalc.lines.map((l, idx) => (
                    <tr key={l.id}>
                      <td className="p-2 font-semibold">{l.medicineName}</td>
                      <td className="p-2 text-center font-mono">{l.batchNumber} · {l.expiryDate}</td>
                      <td className="p-2 text-right">{l.qty}{l.freeQty ? `+${l.freeQty}` : ""}</td>
                      <td className="p-2 text-right">₹{l.sellingRate.toFixed(2)}</td>
                      <td className="p-2 text-right">₹{l.taxableAmount.toFixed(2)}</td>
                      <td className="p-2 text-right">₹{(l.cgstAmount + l.sgstAmount + l.igstAmount).toFixed(2)}</td>
                      <td className="p-2 text-right font-bold">₹{l.lineTotal.toFixed(2)}</td>
                      <td className="p-2 text-right">
                        <button type="button" onClick={() => setLines((p) => p.filter((_, i) => i !== idx))} className="text-rose-600">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2 border-t items-end">
            <div>
              <Label className="text-xs font-semibold">Additional Charges (₹)</Label>
              <Input type="number" min={0} value={additionalCharges} onChange={(e) => setAdditionalCharges(e.target.value)} className="h-8 text-xs mt-1" />
            </div>
            <div>
              <Label className="text-xs font-semibold">Amount Received Now (₹)</Label>
              <Input type="number" min={0} value={amountReceived} onChange={(e) => setAmountReceived(e.target.value)} className="h-8 text-xs mt-1" />
            </div>
            <div>
              <Label className="text-xs font-semibold">Payment Method</Label>
              <Select value={paymentMethod} onValueChange={(v) => setPaymentMethod(v as any)}>
                <SelectTrigger className="h-8 text-xs mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="upi">UPI</SelectItem>
                  <SelectItem value="cash">Cash</SelectItem>
                  <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                  <SelectItem value="cheque">Cheque</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="p-2.5 rounded-lg bg-[#003B6F] text-white flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase">
                Grand Total ({previewCalc.taxMode === "inter_state" ? "IGST" : "CGST+SGST"})
              </span>
              <span className="text-base font-black">₹{previewCalc.grandTotal.toFixed(2)}</span>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Input placeholder="Optional invoice remarks..." value={notes} onChange={(e) => setNotes(e.target.value)} className="h-9 text-xs max-w-sm" />
            <Button type="button" onClick={handleFinalizeInvoice} className="bg-[#00A86B] hover:bg-[#008f5a] text-white text-xs h-9 px-5 font-bold">
              Finalize Invoice
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Invoice Register */}
      <Card className="border-slate-200">
        <CardHeader className="py-3"><CardTitle className="text-sm font-bold">Finalized &amp; Historical Invoices</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b text-slate-500 text-left">
                <th className="py-2 pr-3">Invoice No.</th>
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Customer</th>
                <th className="py-2 pr-3">Tax Mode</th>
                <th className="py-2 pr-3 text-right">Grand Total</th>
                <th className="py-2 pr-3 text-right">Balance Due</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {state.invoices.length === 0 ? (
                <tr><td colSpan={8} className="py-6 text-center text-slate-400">No invoices finalized yet.</td></tr>
              ) : (
                state.invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-2 pr-3 font-mono font-bold">{inv.invoiceNumber}</td>
                    <td className="py-2 pr-3">{inv.invoiceDate}</td>
                    <td className="py-2 pr-3 font-semibold">{inv.customerName}</td>
                    <td className="py-2 pr-3 uppercase text-[10px]">{inv.taxMode.replace("_", " ")}</td>
                    <td className="py-2 pr-3 text-right font-bold">₹{inv.grandTotal.toFixed(2)}</td>
                    <td className="py-2 pr-3 text-right text-rose-700">₹{inv.balanceDue.toFixed(2)}</td>
                    <td className="py-2 pr-3">
                      <Badge variant="outline" className="text-[10px] capitalize">
                        {inv.status === "cancelled" ? "Cancelled" : inv.paymentStatus}
                      </Badge>
                    </td>
                    <td className="py-2 text-right flex justify-end gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-[11px] gap-1"
                        onClick={() =>
                          printSupplierTaxInvoice(
                            state.company,
                            state.branches.find((b) => b.id === inv.branchId),
                            inv
                          )
                        }
                      >
                        <Printer className="h-3 w-3" /> Print / PDF
                      </Button>
                      {inv.status === "finalized" && (
                        <Button size="sm" variant="ghost" className="h-7 text-[11px] text-rose-600" onClick={() => handleCancelInvoice(inv)}>
                          <XCircle className="h-3 w-3" />
                        </Button>
                      )}
                    </td>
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
