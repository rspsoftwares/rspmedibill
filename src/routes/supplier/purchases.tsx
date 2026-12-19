import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ShoppingBag, Plus } from "lucide-react";
import { useSupplierErp } from "@/components/supplier/SupplierPortalLayout";
import { assertErpWritable, type SupplierPurchase } from "@/lib/supplier-erp-store";
import { toast } from "sonner";

export const Route = createFileRoute("/supplier/purchases")({
  head: () => ({ meta: [{ title: "Purchase Management · RSP MediBill ERP" }] }),
  component: SupplierPurchasesPage,
});

function SupplierPurchasesPage() {
  const { state, activeBranchId, updateState } = useSupplierErp();
  const branchId = activeBranchId === "all" ? state.branches[0]?.id || "" : activeBranchId;

  const [vendorName, setVendorName] = useState("");
  const [vendorGstin, setVendorGstin] = useState("");
  const [billNumber, setBillNumber] = useState("");
  const [purchaseDate, setPurchaseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paymentMode, setPaymentMode] = useState("Credit");
  const [amountPaid, setAmountPaid] = useState("0");

  const [productId, setProductId] = useState(state.products[0]?.id || "");
  const [batchNumber, setBatchNumber] = useState("");
  const [expiryDate, setExpiryDate] = useState("2028-12-31");
  const [qty, setQty] = useState("100");
  const [freeQty, setFreeQty] = useState("0");
  const [purchaseRate, setPurchaseRate] = useState("65");
  const [sellingRate, setSellingRate] = useState("78");
  const [mrp, setMrp] = useState("100");

  const handleRecordPurchase = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      assertErpWritable(state);
      if (!branchId) return toast.error("Select an active branch");
      if (!vendorName.trim() || !billNumber.trim()) return toast.error("Vendor name and Bill number are required");
      const prod = state.products.find((p) => p.id === productId);
      if (!prod) return toast.error("Select a medicine product first (create one in Medicine Products)");
      if (!batchNumber.trim()) return toast.error("Batch number is required");

      const qNum = Number(qty) || 0;
      const fNum = Number(freeQty) || 0;
      const totalUnits = qNum + fNum;
      if (totalUnits <= 0) return toast.error("Total quantity must be positive");

      const rate = Number(purchaseRate) || 0;
      const sell = Number(sellingRate) || prod.sellingRate;
      const mrpNum = Number(mrp) || prod.mrp;
      const sub = Math.round(qNum * rate * 100) / 100;
      const tax = Math.round(sub * (prod.gstPercent / 100) * 100) / 100;
      const grandTotal = Math.round((sub + tax) * 100) / 100;
      const paid = Math.min(grandTotal, Math.max(0, Number(amountPaid) || 0));
      const due = Math.round((grandTotal - paid) * 100) / 100;
      const nowIso = new Date().toISOString();
      const upperBatch = batchNumber.trim().toUpperCase();

      updateState((prev) => {
        const batchesClone = prev.batches.map((b) => ({ ...b }));
        let batch = batchesClone.find(
          (b) => b.branchId === branchId && b.productId === prod.id && b.batchNumber === upperBatch
        );
        if (batch) {
          batch.qtyAvailable += totalUnits;
          batch.freeQtyAvailable += fNum;
          batch.purchaseRate = rate;
          batch.sellingRate = sell;
          batch.mrp = mrpNum;
          batch.expiryDate = expiryDate;
          batch.status = "active";
          batch.updatedAt = nowIso;
        } else {
          batch = {
            id: `SB-${Date.now().toString().slice(-6)}`,
            companyId: prev.company.id,
            branchId,
            productId: prod.id,
            batchNumber: upperBatch,
            expiryDate,
            qtyAvailable: totalUnits,
            freeQtyAvailable: fNum,
            purchaseRate: rate,
            sellingRate: sell,
            mrp: mrpNum,
            gstPercent: prod.gstPercent,
            status: "active",
            updatedAt: nowIso,
          };
          batchesClone.push(batch);
        }

        const purchase: SupplierPurchase = {
          id: `SPUR-${Date.now()}`,
          companyId: prev.company.id,
          branchId,
          vendorName: vendorName.trim(),
          vendorGstin: vendorGstin.trim().toUpperCase() || undefined,
          billNumber: billNumber.trim(),
          purchaseDate,
          subtotal: sub,
          taxAmount: tax,
          grandTotal,
          amountPaid: paid,
          balanceDue: due,
          paymentMode,
          items: [
            {
              id: `SPI-${Date.now()}`,
              productId: prod.id,
              batchId: batch.id,
              medicineName: prod.medicineName,
              batchNumber: upperBatch,
              expiryDate,
              qty: qNum,
              freeQty: fNum,
              purchaseRate: rate,
              sellingRate: sell,
              mrp: mrpNum,
              gstPercent: prod.gstPercent,
              lineTotal: grandTotal,
            },
          ],
          createdAt: nowIso,
        };

        return {
          ...prev,
          batches: batchesClone,
          purchases: [purchase, ...prev.purchases],
          stockMovements: [
            {
              id: `SSM-${Date.now()}`,
              companyId: prev.company.id,
              branchId,
              productId: prod.id,
              batchId: batch.id,
              batchNumber: upperBatch,
              movementType: "purchase",
              qtyChange: totalUnits,
              balanceAfter: batch.qtyAvailable,
              referenceId: purchase.id,
              referenceNo: billNumber.trim(),
              notes: `Inward purchase from ${vendorName.trim()}`,
              createdAt: nowIso,
            },
            ...prev.stockMovements,
          ],
          ledgerEntries: [
            {
              id: `SLE-${Date.now()}`,
              companyId: prev.company.id,
              branchId,
              ledgerType: "vendor",
              partyId: vendorName.trim(),
              partyName: vendorName.trim(),
              entryDate: purchaseDate,
              referenceType: "purchase",
              referenceId: purchase.id,
              referenceNo: billNumber.trim(),
              debitAmount: paid,
              creditAmount: grandTotal,
              balanceAfter: due,
              narration: `Purchase Bill ${billNumber.trim()}`,
              createdAt: nowIso,
            },
            ...prev.ledgerEntries,
          ],
        };
      });

      toast.success(`Purchase Bill ${billNumber} recorded & batch stock updated.`);
      setBillNumber("");
      setBatchNumber("");
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-black text-slate-900 flex items-center gap-2">
          <ShoppingBag className="h-5 w-5 text-[#003B6F]" /> Supplier Purchase Management
        </h1>
        <p className="text-xs text-slate-500">
          Record inward stock bills from manufacturers/stockists into branch batch inventory.
        </p>
      </div>

      <Card className="border-slate-200">
        <CardHeader className="py-3">
          <CardTitle className="text-sm font-bold flex items-center gap-1.5">
            <Plus className="h-4 w-4 text-[#00A86B]" /> New Inward Purchase Entry
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleRecordPurchase} className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <Label className="text-xs font-semibold">Manufacturer / Stockist *</Label>
              <Input value={vendorName} onChange={(e) => setVendorName(e.target.value)} className="h-8 text-xs mt-1" required />
            </div>
            <div>
              <Label className="text-xs font-semibold">Vendor GSTIN</Label>
              <Input value={vendorGstin} onChange={(e) => setVendorGstin(e.target.value)} className="h-8 text-xs mt-1 font-mono uppercase" />
            </div>
            <div>
              <Label className="text-xs font-semibold">Vendor Bill No. *</Label>
              <Input value={billNumber} onChange={(e) => setBillNumber(e.target.value)} className="h-8 text-xs mt-1 font-mono" required />
            </div>
            <div>
              <Label className="text-xs font-semibold">Purchase Date</Label>
              <Input type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} className="h-8 text-xs mt-1" />
            </div>
            <div className="sm:col-span-2">
              <Label className="text-xs font-semibold">Medicine Product *</Label>
              <Select value={productId} onValueChange={setProductId}>
                <SelectTrigger className="h-8 text-xs mt-1"><SelectValue placeholder="Choose medicine" /></SelectTrigger>
                <SelectContent>
                  {state.products.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.medicineName} ({p.packSize})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs font-semibold">Batch Number *</Label>
              <Input value={batchNumber} onChange={(e) => setBatchNumber(e.target.value)} className="h-8 text-xs mt-1 font-mono uppercase" required />
            </div>
            <div>
              <Label className="text-xs font-semibold">Expiry Date *</Label>
              <Input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} className="h-8 text-xs mt-1" required />
            </div>
            <div>
              <Label className="text-xs font-semibold">Qty *</Label>
              <Input type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} className="h-8 text-xs mt-1" required />
            </div>
            <div>
              <Label className="text-xs font-semibold">Free Qty</Label>
              <Input type="number" min={0} value={freeQty} onChange={(e) => setFreeQty(e.target.value)} className="h-8 text-xs mt-1" />
            </div>
            <div>
              <Label className="text-xs font-semibold">Purchase Rate (₹)</Label>
              <Input type="number" step="0.01" value={purchaseRate} onChange={(e) => setPurchaseRate(e.target.value)} className="h-8 text-xs mt-1" />
            </div>
            <div>
              <Label className="text-xs font-semibold">Selling Rate (₹)</Label>
              <Input type="number" step="0.01" value={sellingRate} onChange={(e) => setSellingRate(e.target.value)} className="h-8 text-xs mt-1" />
            </div>
            <div>
              <Label className="text-xs font-semibold">MRP (₹)</Label>
              <Input type="number" step="0.01" value={mrp} onChange={(e) => setMrp(e.target.value)} className="h-8 text-xs mt-1" />
            </div>
            <div>
              <Label className="text-xs font-semibold">Payment Mode</Label>
              <Input value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)} className="h-8 text-xs mt-1" />
            </div>
            <div>
              <Label className="text-xs font-semibold">Amount Paid (₹)</Label>
              <Input type="number" step="0.01" value={amountPaid} onChange={(e) => setAmountPaid(e.target.value)} className="h-8 text-xs mt-1" />
            </div>
            <div className="flex items-end">
              <Button type="submit" size="sm" className="w-full h-8 bg-[#00A86B] hover:bg-[#008f5a] text-white text-xs">
                Save Purchase &amp; Add Stock
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card className="border-slate-200">
        <CardHeader className="py-3"><CardTitle className="text-sm font-bold">Purchase Register</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b text-slate-500 text-left">
                <th className="py-2 pr-3">Bill No.</th>
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Vendor</th>
                <th className="py-2 pr-3 text-right">Total</th>
                <th className="py-2 text-right">Balance Due</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {state.purchases.length === 0 ? (
                <tr><td colSpan={5} className="py-6 text-center text-slate-400">No purchase entries recorded yet.</td></tr>
              ) : (
                state.purchases.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2 pr-3 font-mono font-bold">{p.billNumber}</td>
                    <td className="py-2 pr-3">{p.purchaseDate}</td>
                    <td className="py-2 pr-3 font-semibold">{p.vendorName}</td>
                    <td className="py-2 pr-3 text-right font-bold">₹{p.grandTotal.toFixed(2)}</td>
                    <td className="py-2 text-right text-rose-700">₹{p.balanceDue.toFixed(2)}</td>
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
