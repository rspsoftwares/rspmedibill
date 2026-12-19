import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Settings } from "lucide-react";
import { useSupplierErp } from "@/components/supplier/SupplierPortalLayout";
import { assertErpWritable } from "@/lib/supplier-erp-store";
import { toast } from "sonner";

export const Route = createFileRoute("/supplier/settings")({
  head: () => ({ meta: [{ title: "ERP Settings · RSP MediBill ERP" }] }),
  component: SupplierSettingsPage,
});

function SupplierSettingsPage() {
  const { state, updateState } = useSupplierErp();
  const [companyName, setCompanyName] = useState(state.company.companyName);
  const [gstin, setGstin] = useState(state.company.gstin || "");
  const [drugLicenseNo, setDrugLicenseNo] = useState(state.company.drugLicenseNo || "");
  const [invoicePrefix, setInvoicePrefix] = useState(state.company.invoicePrefix || "INV");
  const [bankDetails, setBankDetails] = useState(state.company.bankDetails || "");
  const [upiId, setUpiId] = useState(state.company.upiId || "");
  const [terms, setTerms] = useState(state.company.termsAndConditions || "");
  const [allowNegativeStock, setAllowNegativeStock] = useState(state.company.allowNegativeStock);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      assertErpWritable(state);
      updateState((prev) => ({
        ...prev,
        company: {
          ...prev.company,
          companyName: companyName.trim() || prev.company.companyName,
          gstin: gstin.trim().toUpperCase(),
          drugLicenseNo: drugLicenseNo.trim(),
          invoicePrefix: invoicePrefix.trim().toUpperCase() || "INV",
          bankDetails: bankDetails.trim(),
          upiId: upiId.trim(),
          termsAndConditions: terms,
          allowNegativeStock,
          updatedAt: new Date().toISOString(),
        },
      }));
      toast.success("Supplier ERP settings saved.");
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-black text-slate-900 flex items-center gap-2">
          <Settings className="h-5 w-5 text-[#003B6F]" /> Company &amp; Subscription Settings
        </h1>
        <p className="text-xs text-slate-500">Manage statutory tax info, invoice numbering, bank details, and active plan entitlements.</p>
      </div>

      <Card className="border-slate-200">
        <CardHeader className="py-3"><CardTitle className="text-sm font-bold">Active Software Edition &amp; Entitlements</CardTitle></CardHeader>
        <CardContent className="text-xs grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div><div className="text-slate-500">Edition</div><div className="font-bold">{state.entitlements.editionName}</div></div>
          <div><div className="text-slate-500">Plan</div><div className="font-mono font-bold">{state.entitlements.planId}</div></div>
          <div><div className="text-slate-500">Status</div><Badge className="bg-emerald-100 text-emerald-800 border-0 text-[10px]">{state.entitlements.status}</Badge></div>
          <div><div className="text-slate-500">Limits</div><div className="font-semibold">{state.entitlements.maxBranches} Branches · {state.entitlements.maxUsers} Users</div></div>
        </CardContent>
      </Card>

      <Card className="border-slate-200">
        <CardHeader className="py-3"><CardTitle className="text-sm font-bold">Company &amp; Billing Configuration</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-3 text-xs max-w-2xl">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><Label className="text-xs font-semibold">Company Name</Label><Input value={companyName} onChange={(e) => setCompanyName(e.target.value)} className="h-8 text-xs mt-1" /></div>
              <div><Label className="text-xs font-semibold">Invoice Number Prefix</Label><Input value={invoicePrefix} onChange={(e) => setInvoicePrefix(e.target.value)} className="h-8 text-xs mt-1 font-mono uppercase" /></div>
              <div><Label className="text-xs font-semibold">GSTIN</Label><Input value={gstin} onChange={(e) => setGstin(e.target.value)} className="h-8 text-xs mt-1 font-mono uppercase" /></div>
              <div><Label className="text-xs font-semibold">Drug License No.</Label><Input value={drugLicenseNo} onChange={(e) => setDrugLicenseNo(e.target.value)} className="h-8 text-xs mt-1 font-mono" /></div>
              <div><Label className="text-xs font-semibold">Bank Account Details</Label><Input value={bankDetails} onChange={(e) => setBankDetails(e.target.value)} placeholder="Bank, A/C, IFSC" className="h-8 text-xs mt-1" /></div>
              <div><Label className="text-xs font-semibold">UPI ID</Label><Input value={upiId} onChange={(e) => setUpiId(e.target.value)} className="h-8 text-xs mt-1" /></div>
            </div>
            <div><Label className="text-xs font-semibold">Invoice Terms &amp; Conditions</Label><Input value={terms} onChange={(e) => setTerms(e.target.value)} className="h-8 text-xs mt-1" /></div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={allowNegativeStock} onChange={(e) => setAllowNegativeStock(e.target.checked)} />
              <span>Explicitly permit negative batch stock (disabled by default for safety)</span>
            </label>
            <Button type="submit" size="sm" className="bg-[#00A86B] hover:bg-[#008f5a] text-white text-xs">Save Settings</Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
