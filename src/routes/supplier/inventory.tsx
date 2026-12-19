import { createFileRoute } from "@tanstack/react-router";
import { useState, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Boxes, ArrowLeftRight, Search } from "lucide-react";
import { useSupplierErp } from "@/components/supplier/SupplierPortalLayout";
import { applySupplierBranchTransfer } from "@/lib/supplier-erp-store";
import { toast } from "sonner";

export const Route = createFileRoute("/supplier/inventory")({
  head: () => ({ meta: [{ title: "Branch Batch Inventory · RSP MediBill ERP" }] }),
  component: SupplierInventoryPage,
});

function SupplierInventoryPage() {
  const { state, activeBranchId, updateState } = useSupplierErp();
  const [search, setSearch] = useState("");
  const [transferOpen, setTransferOpen] = useState(false);
  const [selectedBatchId, setSelectedBatchId] = useState("");
  const [toBranchId, setToBranchId] = useState("");
  const [transferQty, setTransferQty] = useState("1");
  const [transferNotes, setTransferNotes] = useState("");

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.batches
      .filter((b) => activeBranchId === "all" || b.branchId === activeBranchId)
      .map((b) => {
        const prod = state.products.find((p) => p.id === b.productId);
        const branch = state.branches.find((br) => br.id === b.branchId);
        return { ...b, medicineName: prod?.medicineName || b.productId, branchName: branch?.branchName || b.branchId };
      })
      .filter((r) => !q || r.medicineName.toLowerCase().includes(q) || r.batchNumber.toLowerCase().includes(q));
  }, [state.batches, state.products, state.branches, activeBranchId, search]);

  const handleTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    const srcBatch = state.batches.find((b) => b.id === selectedBatchId);
    if (!srcBatch) return toast.error("Select a source batch");
    try {
      let transferNo = "";
      updateState((prev) => {
        const res = applySupplierBranchTransfer(prev, {
          fromBranchId: srcBatch.branchId,
          toBranchId,
          batchId: srcBatch.id,
          qty: Number(transferQty) || 0,
          notes: transferNotes.trim() || undefined,
        });
        transferNo = res.transfer.transferNo;
        return res.state;
      });
      toast.success(`Inter-branch transfer ${transferNo} completed.`);
      setTransferOpen(false);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-slate-900 flex items-center gap-2">
            <Boxes className="h-5 w-5 text-[#003B6F]" /> Branch Batch Inventory
          </h1>
          <p className="text-xs text-slate-500">
            Track branch-wise stock, expiry dates, and atomic inter-branch stock transfers.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => setTransferOpen(true)} className="text-xs gap-1.5">
          <ArrowLeftRight className="h-3.5 w-3.5" /> Inter-Branch Stock Transfer
        </Button>
      </div>

      <Card className="border-slate-200">
        <CardHeader className="py-3">
          <div className="relative max-w-md">
            <Search className="h-3.5 w-3.5 absolute left-3 top-2.5 text-slate-400" />
            <Input
              placeholder="Search medicine or batch number..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8 h-8 text-xs"
            />
          </div>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-slate-500 text-left">
                  <th className="py-2 pr-3">Medicine</th>
                  <th className="py-2 pr-3">Branch</th>
                  <th className="py-2 pr-3">Batch No.</th>
                  <th className="py-2 pr-3">Expiry</th>
                  <th className="py-2 pr-3 text-right">Qty</th>
                  <th className="py-2 pr-3 text-right">MRP</th>
                  <th className="py-2 pr-3 text-right">Selling Rate</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-400">
                      No batch inventory yet. Record a Supplier Purchase to add stock batches.
                    </td>
                  </tr>
                ) : (
                  rows.map((b) => (
                    <tr key={b.id}>
                      <td className="py-2 pr-3 font-bold text-slate-900">{b.medicineName}</td>
                      <td className="py-2 pr-3 text-slate-600">{b.branchName}</td>
                      <td className="py-2 pr-3 font-mono">{b.batchNumber}</td>
                      <td className="py-2 pr-3">{b.expiryDate}</td>
                      <td className="py-2 pr-3 text-right font-bold">{b.qtyAvailable}</td>
                      <td className="py-2 pr-3 text-right">₹{b.mrp.toFixed(2)}</td>
                      <td className="py-2 pr-3 text-right">₹{b.sellingRate.toFixed(2)}</td>
                      <td className="py-2">
                        <Badge variant="outline" className="text-[10px] capitalize">{b.status}</Badge>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {state.stockMovements.length > 0 && (
        <Card className="border-slate-200">
          <CardHeader className="py-3">
            <CardTitle className="text-sm font-bold">Recent Stock Movements</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-slate-500 text-left">
                  <th className="py-1.5 pr-3">Type</th>
                  <th className="py-1.5 pr-3">Batch</th>
                  <th className="py-1.5 pr-3 text-right">Change</th>
                  <th className="py-1.5 pr-3 text-right">Balance</th>
                  <th className="py-1.5">Reference / Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {state.stockMovements.slice(0, 12).map((m) => (
                  <tr key={m.id}>
                    <td className="py-1.5 pr-3 capitalize font-semibold">{m.movementType.replace("_", " ")}</td>
                    <td className="py-1.5 pr-3 font-mono">{m.batchNumber}</td>
                    <td className={`py-1.5 pr-3 text-right font-bold ${m.qtyChange < 0 ? "text-rose-700" : "text-emerald-700"}`}>
                      {m.qtyChange > 0 ? `+${m.qtyChange}` : m.qtyChange}
                    </td>
                    <td className="py-1.5 pr-3 text-right">{m.balanceAfter}</td>
                    <td className="py-1.5 text-slate-600">{m.referenceNo || m.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      <Dialog open={transferOpen} onOpenChange={setTransferOpen}>
        <DialogContent className="max-w-md text-xs">
          <DialogHeader>
            <DialogTitle className="text-base font-bold">Inter-Branch Stock Transfer</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleTransfer} className="space-y-3">
            <div>
              <Label className="text-xs font-semibold">Source Batch *</Label>
              <Select value={selectedBatchId} onValueChange={setSelectedBatchId}>
                <SelectTrigger className="h-8 text-xs mt-1"><SelectValue placeholder="Choose batch" /></SelectTrigger>
                <SelectContent>
                  {state.batches.filter((b) => b.qtyAvailable > 0).map((b) => {
                    const p = state.products.find((pr) => pr.id === b.productId);
                    const br = state.branches.find((x) => x.id === b.branchId);
                    return (
                      <SelectItem key={b.id} value={b.id}>
                        {p?.medicineName} · {b.batchNumber} ({br?.branchCode}: {b.qtyAvailable} qty)
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs font-semibold">Destination Branch *</Label>
              <Select value={toBranchId} onValueChange={setToBranchId}>
                <SelectTrigger className="h-8 text-xs mt-1"><SelectValue placeholder="Choose destination" /></SelectTrigger>
                <SelectContent>
                  {state.branches.map((b) => (
                    <SelectItem key={b.id} value={b.id}>{b.branchCode} · {b.branchName}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs font-semibold">Transfer Quantity *</Label>
              <Input type="number" min={1} value={transferQty} onChange={(e) => setTransferQty(e.target.value)} className="h-8 text-xs mt-1" required />
            </div>
            <div>
              <Label className="text-xs font-semibold">Notes</Label>
              <Input value={transferNotes} onChange={(e) => setTransferNotes(e.target.value)} className="h-8 text-xs mt-1" />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setTransferOpen(false)}>Cancel</Button>
              <Button type="submit" size="sm" className="bg-[#003B6F] text-white">Transfer Stock</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
