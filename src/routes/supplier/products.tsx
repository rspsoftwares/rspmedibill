import { createFileRoute } from "@tanstack/react-router";
import { useState, useMemo } from "react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Pill, Plus, Search } from "lucide-react";
import { useSupplierErp } from "@/components/supplier/SupplierPortalLayout";
import { assertErpWritable, type SupplierProduct } from "@/lib/supplier-erp-store";
import { toast } from "sonner";

export const Route = createFileRoute("/supplier/products")({
  head: () => ({ meta: [{ title: "Medicine Products · RSP MediBill ERP" }] }),
  component: SupplierProductsPage,
});

function SupplierProductsPage() {
  const { state, updateState } = useSupplierErp();
  const [search, setSearch] = useState("");
  const [modalOpen, setModalOpen] = useState(false);

  const [medicineName, setMedicineName] = useState("");
  const [manufacturer, setManufacturer] = useState("");
  const [medicineType, setMedicineType] = useState("Tablet");
  const [composition, setComposition] = useState("");
  const [strength, setStrength] = useState("");
  const [dosageForm, setDosageForm] = useState("Strip");
  const [packSize, setPackSize] = useState("10 Tabs");
  const [hsnCode, setHsnCode] = useState("3004");
  const [gstPercent, setGstPercent] = useState("12");
  const [mrp, setMrp] = useState("100");
  const [purchaseRate, setPurchaseRate] = useState("65");
  const [sellingRate, setSellingRate] = useState("78");
  const [minStockLevel, setMinStockLevel] = useState("20");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.products.filter((p) =>
      !q ||
      p.medicineName.toLowerCase().includes(q) ||
      p.manufacturer.toLowerCase().includes(q) ||
      p.composition.toLowerCase().includes(q) ||
      p.hsnCode.includes(q) ||
      p.id.toLowerCase().includes(q)
    );
  }, [state.products, search]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      assertErpWritable(state);
      if (!medicineName.trim()) return toast.error("Medicine Name is required");
      const prod: SupplierProduct = {
        id: `SP-${Date.now().toString().slice(-6)}`,
        companyId: state.company.id,
        medicineName: medicineName.trim(),
        manufacturer: manufacturer.trim() || "Standard Pharma",
        medicineType,
        composition: composition.trim(),
        strength: strength.trim(),
        dosageForm,
        packSize,
        hsnCode: hsnCode.trim() || "3004",
        gstPercent: Number(gstPercent) || 12,
        mrp: Number(mrp) || 0,
        purchaseRate: Number(purchaseRate) || 0,
        sellingRate: Number(sellingRate) || 0,
        minStockLevel: Number(minStockLevel) || 20,
        status: "active",
        createdAt: new Date().toISOString(),
      };

      updateState((prev) => ({
        ...prev,
        products: [prod, ...prev.products],
      }));
      toast.success(`Added ${prod.medicineName} (${prod.id})`);
      setMedicineName("");
      setComposition("");
      setModalOpen(false);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-slate-900 flex items-center gap-2">
            <Pill className="h-5 w-5 text-[#00A86B]" /> Supplier Medicine Products
          </h1>
          <p className="text-xs text-slate-500">
            Company-level distributor product catalogue isolated from retail shop inventory.
          </p>
        </div>
        <Button size="sm" onClick={() => setModalOpen(true)} className="bg-[#00A86B] hover:bg-[#008f5a] text-white text-xs gap-1.5">
          <Plus className="h-4 w-4" /> Add Medicine Product
        </Button>
      </div>

      <Card className="border-slate-200">
        <CardHeader className="py-3">
          <div className="relative max-w-md">
            <Search className="h-3.5 w-3.5 absolute left-3 top-2.5 text-slate-400" />
            <Input
              placeholder="Search medicine name, composition, manufacturer or HSN..."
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
                  <th className="py-2 pr-3">ID</th>
                  <th className="py-2 pr-3">Medicine / Strength / Pack</th>
                  <th className="py-2 pr-3">Manufacturer</th>
                  <th className="py-2 pr-3">HSN · GST</th>
                  <th className="py-2 pr-3 text-right">MRP</th>
                  <th className="py-2 pr-3 text-right">Purchase Rate</th>
                  <th className="py-2 pr-3 text-right">Selling Rate</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-400">
                      No products added yet.
                    </td>
                  </tr>
                ) : (
                  filtered.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2 pr-3 font-mono font-bold">{p.id}</td>
                      <td className="py-2 pr-3">
                        <div className="font-bold text-slate-900">{p.medicineName}</div>
                        <div className="text-[10px] text-slate-500">
                          {p.medicineType} · {p.strength || "Std"} · {p.packSize}
                        </div>
                      </td>
                      <td className="py-2 pr-3">{p.manufacturer}</td>
                      <td className="py-2 pr-3 font-mono">{p.hsnCode} · {p.gstPercent}%</td>
                      <td className="py-2 pr-3 text-right">₹{p.mrp.toFixed(2)}</td>
                      <td className="py-2 pr-3 text-right">₹{p.purchaseRate.toFixed(2)}</td>
                      <td className="py-2 pr-3 text-right font-bold text-[#003B6F]">₹{p.sellingRate.toFixed(2)}</td>
                      <td className="py-2">
                        <Badge className="bg-emerald-100 text-emerald-800 border-0 text-[10px] capitalize">{p.status}</Badge>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-xl text-xs">
          <DialogHeader>
            <DialogTitle className="text-base font-bold">Add Medicine Product</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <Label className="text-xs font-semibold">Medicine Name *</Label>
                <Input value={medicineName} onChange={(e) => setMedicineName(e.target.value)} className="h-8 text-xs mt-1" required />
              </div>
              <div>
                <Label className="text-xs font-semibold">Manufacturer</Label>
                <Input value={manufacturer} onChange={(e) => setManufacturer(e.target.value)} className="h-8 text-xs mt-1" />
              </div>
              <div>
                <Label className="text-xs font-semibold">Medicine Type</Label>
                <Input value={medicineType} onChange={(e) => setMedicineType(e.target.value)} className="h-8 text-xs mt-1" />
              </div>
              <div>
                <Label className="text-xs font-semibold">Composition</Label>
                <Input value={composition} onChange={(e) => setComposition(e.target.value)} className="h-8 text-xs mt-1" />
              </div>
              <div>
                <Label className="text-xs font-semibold">Strength & Dosage</Label>
                <Input value={strength} onChange={(e) => setStrength(e.target.value)} placeholder="e.g. 625 mg" className="h-8 text-xs mt-1" />
              </div>
              <div>
                <Label className="text-xs font-semibold">Pack Size</Label>
                <Input value={packSize} onChange={(e) => setPackSize(e.target.value)} className="h-8 text-xs mt-1" />
              </div>
              <div>
                <Label className="text-xs font-semibold">HSN Code</Label>
                <Input value={hsnCode} onChange={(e) => setHsnCode(e.target.value)} className="h-8 text-xs mt-1 font-mono" />
              </div>
              <div>
                <Label className="text-xs font-semibold">GST %</Label>
                <Input type="number" step="0.5" value={gstPercent} onChange={(e) => setGstPercent(e.target.value)} className="h-8 text-xs mt-1" />
              </div>
              <div>
                <Label className="text-xs font-semibold">MRP (₹)</Label>
                <Input type="number" step="0.01" value={mrp} onChange={(e) => setMrp(e.target.value)} className="h-8 text-xs mt-1" />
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
                <Label className="text-xs font-semibold">Min Stock Alert Level</Label>
                <Input type="number" value={minStockLevel} onChange={(e) => setMinStockLevel(e.target.value)} className="h-8 text-xs mt-1" />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setModalOpen(false)}>Cancel</Button>
              <Button type="submit" size="sm" className="bg-[#00A86B] hover:bg-[#008f5a] text-white">Save Product</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
