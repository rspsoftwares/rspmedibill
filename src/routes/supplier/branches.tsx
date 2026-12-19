import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { GitBranch, Plus } from "lucide-react";
import { useSupplierErp } from "@/components/supplier/SupplierPortalLayout";
import { assertErpWritable, type SupplierBranch } from "@/lib/supplier-erp-store";
import { toast } from "sonner";

export const Route = createFileRoute("/supplier/branches")({
  head: () => ({ meta: [{ title: "Branch Management · RSP MediBill ERP" }] }),
  component: SupplierBranchesPage,
});

function SupplierBranchesPage() {
  const { state, updateState } = useSupplierErp();
  const [branchCode, setBranchCode] = useState("");
  const [branchName, setBranchName] = useState("");
  const [city, setCity] = useState("");
  const [brState, setBrState] = useState(state.company.state || "Karnataka");
  const [phone, setPhone] = useState("");
  const [gstin, setGstin] = useState(state.company.gstin || "");

  const maxBranches = state.entitlements.maxBranches;

  const handleCreateBranch = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      assertErpWritable(state);
      const activeCount = state.branches.filter((b) => b.status === "active").length;
      if (activeCount >= maxBranches) {
        return toast.error(`Plan limit reached (${activeCount}/${maxBranches} branches allowed).`);
      }
      if (!branchCode.trim() || !branchName.trim()) {
        return toast.error("Branch code and branch name are required");
      }

      const codeUpper = branchCode.trim().toUpperCase();
      if (state.branches.some((b) => b.branchCode === codeUpper)) {
        return toast.error(`Branch code ${codeUpper} already exists`);
      }

      const branch: SupplierBranch = {
        id: `BR-${codeUpper}-${Date.now().toString().slice(-4)}`,
        companyId: state.company.id,
        branchCode: codeUpper,
        branchName: branchName.trim(),
        isHeadOffice: false,
        city: city.trim() || undefined,
        state: brState.trim() || "Karnataka",
        phone: phone.trim() || undefined,
        gstin: gstin.trim().toUpperCase() || undefined,
        status: "active",
        createdAt: new Date().toISOString(),
      };

      updateState((prev) => ({
        ...prev,
        branches: [...prev.branches, branch],
        invoiceCounterByBranch: { ...prev.invoiceCounterByBranch, [branch.id]: 0 },
      }));
      toast.success(`Branch ${branch.branchName} (${branch.branchCode}) created.`);
      setBranchCode("");
      setBranchName("");
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-black text-slate-900 flex items-center gap-2">
            <GitBranch className="h-5 w-5 text-[#00A86B]" /> Branch Management
          </h1>
          <p className="text-xs text-slate-500">
            Active branches: {state.branches.filter((b) => b.status === "active").length} / {maxBranches} allowed by your plan ({state.entitlements.planId}).
          </p>
        </div>
      </div>

      <Card className="border-slate-200">
        <CardHeader className="py-3"><CardTitle className="text-sm font-bold flex items-center gap-1.5"><Plus className="h-4 w-4 text-[#00A86B]" /> Add Branch</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={handleCreateBranch} className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs items-end">
            <div>
              <Label className="text-xs font-semibold">Branch Code *</Label>
              <Input placeholder="e.g. BLR02" value={branchCode} onChange={(e) => setBranchCode(e.target.value)} className="h-8 text-xs mt-1 font-mono uppercase" required />
            </div>
            <div>
              <Label className="text-xs font-semibold">Branch Name *</Label>
              <Input placeholder="e.g. Hubballi Depot" value={branchName} onChange={(e) => setBranchName(e.target.value)} className="h-8 text-xs mt-1" required />
            </div>
            <div>
              <Label className="text-xs font-semibold">City</Label>
              <Input value={city} onChange={(e) => setCity(e.target.value)} className="h-8 text-xs mt-1" />
            </div>
            <div>
              <Label className="text-xs font-semibold">State *</Label>
              <Input value={brState} onChange={(e) => setBrState(e.target.value)} className="h-8 text-xs mt-1" required />
            </div>
            <div>
              <Label className="text-xs font-semibold">Phone</Label>
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} className="h-8 text-xs mt-1" />
            </div>
            <div>
              <Label className="text-xs font-semibold">Branch GSTIN</Label>
              <Input value={gstin} onChange={(e) => setGstin(e.target.value)} className="h-8 text-xs mt-1 font-mono uppercase" />
            </div>
            <Button type="submit" size="sm" className="bg-[#00A86B] hover:bg-[#008f5a] text-white text-xs sm:col-span-3 w-fit">
              Create Branch
            </Button>
          </form>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {state.branches.map((b) => (
          <Card key={b.id} className="border-slate-200">
            <CardContent className="p-4 text-xs flex items-start justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-sm text-slate-900">{b.branchName}</span>
                  <Badge variant="outline" className="font-mono text-[10px]">{b.branchCode}</Badge>
                  {b.isHeadOffice && <Badge className="bg-[#003B6F] text-white text-[9px]">HQ</Badge>}
                </div>
                <div className="text-slate-500 mt-1">{b.city ? `${b.city}, ` : ""}{b.state}</div>
                <div className="text-slate-400 text-[11px] font-mono mt-0.5">GSTIN: {b.gstin || "Same as Company"}</div>
              </div>
              <Badge className="bg-emerald-100 text-emerald-800 border-0 text-[10px]">{b.status}</Badge>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
