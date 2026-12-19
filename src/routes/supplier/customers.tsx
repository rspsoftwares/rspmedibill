import { createFileRoute } from "@tanstack/react-router";
import { useState, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Users, Plus, Search, Link2, CheckCircle2 } from "lucide-react";
import { useSupplierErp } from "@/components/supplier/SupplierPortalLayout";
import { assertErpWritable, type SupplierRetailerCustomer } from "@/lib/supplier-erp-store";
import { lookupRegisteredRetailers, type RegisteredRetailerDirectoryItem } from "@/lib/supplier-erp-supabase";
import { toast } from "sonner";

export const Route = createFileRoute("/supplier/customers")({
  head: () => ({ meta: [{ title: "Retailer Customers · RSP MediBill ERP" }] }),
  component: SupplierCustomersPage,
});

function SupplierCustomersPage() {
  const { state, activeBranchId, updateState } = useSupplierErp();
  const [search, setSearch] = useState("");
  const [modalOpen, setModalOpen] = useState(false);

  // Registered Retailer lookup
  const [lookupQuery, setLookupQuery] = useState("");
  const [lookupResults, setLookupResults] = useState<RegisteredRetailerDirectoryItem[]>([]);
  const [searchingDir, setSearchingDir] = useState(false);

  // Form fields
  const [customerType, setCustomerType] = useState<"registered_retailer" | "external_retailer">("external_retailer");
  const [linkedTenantId, setLinkedTenantId] = useState("");
  const [shopName, setShopName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [contactPerson, setContactPerson] = useState("");
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [gstin, setGstin] = useState("");
  const [drugLicenseNo, setDrugLicenseNo] = useState("");
  const [address, setAddress] = useState("");
  const [district, setDistrict] = useState("");
  const [custState, setCustState] = useState(state.company.state || "Karnataka");
  const [pincode, setPincode] = useState("");
  const [openingBalance, setOpeningBalance] = useState("0");
  const [creditLimit, setCreditLimit] = useState("50000");
  const [paymentTerms, setPaymentTerms] = useState("Credit - 30 Days");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.customers.filter((c) =>
      !q ||
      c.shopName.toLowerCase().includes(q) ||
      c.ownerName.toLowerCase().includes(q) ||
      c.id.toLowerCase().includes(q) ||
      c.mobile.includes(q) ||
      (c.gstin || "").toLowerCase().includes(q) ||
      (c.linkedTenantId || "").toLowerCase().includes(q)
    );
  }, [state.customers, search]);

  const handleLookupRetailer = async () => {
    if (lookupQuery.trim().length < 2) {
      return toast.error("Enter Shop ID, Name, GSTIN, or Mobile (min 2 chars)");
    }
    setSearchingDir(true);
    try {
      const items = await lookupRegisteredRetailers(lookupQuery);
      setLookupResults(items);
      if (items.length === 0) toast.info("No verified registered retailer matched.");
    } finally {
      setSearchingDir(false);
    }
  };

  const applyRegisteredRetailer = (r: RegisteredRetailerDirectoryItem) => {
    setCustomerType("registered_retailer");
    setLinkedTenantId(r.tenant_id);
    setShopName(r.shop_name);
    setOwnerName(r.owner_name);
    setMobile(r.mobile);
    setEmail(r.email || "");
    setGstin(r.gstin || "");
    setDrugLicenseNo(r.drug_license_no || "");
    setAddress(r.address || "");
    setDistrict(r.district || r.city || "");
    setCustState(r.state || state.company.state);
    setPincode(r.pincode || "");
    toast.success(`Linked registered retailer ${r.shop_name} (${r.tenant_id})`);
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      assertErpWritable(state);
      if (!shopName.trim()) return toast.error("Retailer Shop Name is required");
      if (!ownerName.trim()) return toast.error("Owner Name is required");
      const cleanMobile = mobile.replace(/\D/g, "").slice(-10);
      if (cleanMobile.length !== 10) return toast.error("Valid 10-digit mobile number required");

      const id = `RC-${Date.now().toString().slice(-6)}`;
      const openBal = Number(openingBalance) || 0;
      const newCust: SupplierRetailerCustomer = {
        id,
        companyId: state.company.id,
        branchId: activeBranchId === "all" ? state.branches[0]?.id : activeBranchId,
        customerType,
        linkedTenantId: linkedTenantId || undefined,
        shopName: shopName.trim(),
        ownerName: ownerName.trim(),
        contactPerson: contactPerson.trim() || ownerName.trim(),
        mobile: cleanMobile,
        email: email.trim() || undefined,
        gstin: gstin.trim().toUpperCase() || undefined,
        drugLicenseNo: drugLicenseNo.trim() || undefined,
        address: address.trim() || undefined,
        district: district.trim() || undefined,
        state: custState.trim() || "Karnataka",
        pincode: pincode.trim() || undefined,
        openingBalance: openBal,
        currentBalance: openBal,
        creditLimit: Number(creditLimit) || 0,
        paymentTerms,
        status: "active",
        createdAt: new Date().toISOString(),
      };

      updateState((prev) => ({
        ...prev,
        customers: [newCust, ...prev.customers],
        ledgerEntries: openBal > 0
          ? [
              {
                id: `SLE-${Date.now()}`,
                companyId: prev.company.id,
                branchId: newCust.branchId,
                ledgerType: "customer",
                partyId: newCust.id,
                partyName: newCust.shopName,
                entryDate: new Date().toISOString().slice(0, 10),
                referenceType: "opening_balance",
                referenceId: newCust.id,
                debitAmount: openBal,
                creditAmount: 0,
                balanceAfter: openBal,
                narration: "Opening Balance",
                createdAt: new Date().toISOString(),
              },
              ...prev.ledgerEntries,
            ]
          : prev.ledgerEntries,
      }));

      toast.success(`Retailer Customer ${newCust.shopName} (${newCust.id}) added.`);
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
            <Users className="h-5 w-5 text-[#00A86B]" /> Retailer Customers
          </h1>
          <p className="text-xs text-slate-500">
            Link registered RSP MediBill retail pharmacies or register external B2B retailer accounts.
          </p>
        </div>
        <Button size="sm" onClick={() => setModalOpen(true)} className="bg-[#00A86B] hover:bg-[#008f5a] text-white text-xs gap-1.5">
          <Plus className="h-4 w-4" /> Add Retailer Customer
        </Button>
      </div>

      <Card className="border-slate-200">
        <CardHeader className="py-3">
          <div className="relative max-w-md">
            <Search className="h-3.5 w-3.5 absolute left-3 top-2.5 text-slate-400" />
            <Input
              placeholder="Search by Customer ID, Shop ID, Name, GSTIN or Mobile..."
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
                  <th className="py-2 pr-3">Cust ID</th>
                  <th className="py-2 pr-3">Shop / Type</th>
                  <th className="py-2 pr-3">Owner & Mobile</th>
                  <th className="py-2 pr-3">GSTIN / State</th>
                  <th className="py-2 pr-3 text-right">Credit Limit</th>
                  <th className="py-2 pr-3 text-right">Outstanding</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-400">
                      No retailer customers found. Click "Add Retailer Customer" to add one.
                    </td>
                  </tr>
                ) : (
                  filtered.map((c) => (
                    <tr key={c.id}>
                      <td className="py-2 pr-3 font-mono font-bold">{c.id}</td>
                      <td className="py-2 pr-3">
                        <div className="font-bold text-slate-900">{c.shopName}</div>
                        <Badge variant="outline" className="text-[9px] mt-0.5">
                          {c.customerType === "registered_retailer"
                            ? `Registered (${c.linkedTenantId || "Linked"})`
                            : "External Retailer"}
                        </Badge>
                      </td>
                      <td className="py-2 pr-3">
                        <div>{c.ownerName}</div>
                        <div className="text-[11px] text-slate-500 font-mono">{c.mobile}</div>
                      </td>
                      <td className="py-2 pr-3">
                        <div className="font-mono text-[11px]">{c.gstin || "Unregistered"}</div>
                        <div className="text-[10px] text-slate-500">{c.state}</div>
                      </td>
                      <td className="py-2 pr-3 text-right">₹{c.creditLimit.toFixed(0)}</td>
                      <td className="py-2 pr-3 text-right font-bold text-rose-700">₹{c.currentBalance.toFixed(2)}</td>
                      <td className="py-2">
                        <Badge className="bg-emerald-100 text-emerald-800 border-0 text-[10px] capitalize">{c.status}</Badge>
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
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto text-xs">
          <DialogHeader>
            <DialogTitle className="text-base font-bold">Add Retailer Customer</DialogTitle>
          </DialogHeader>

          {/* Lookup Registered RSP MediBill Retailer */}
          <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl space-y-2">
            <Label className="text-xs font-bold text-[#003B6F] flex items-center gap-1.5">
              <Link2 className="h-3.5 w-3.5" /> Link Registered RSP MediBill Retailer (Optional)
            </Label>
            <div className="flex gap-2">
              <Input
                placeholder="Search Shop ID (e.g. T908675), Shop Name, GSTIN, or Mobile..."
                value={lookupQuery}
                onChange={(e) => setLookupQuery(e.target.value)}
                className="h-8 text-xs bg-white"
              />
              <Button type="button" size="sm" onClick={handleLookupRetailer} disabled={searchingDir} className="h-8 text-xs">
                {searchingDir ? "Searching..." : "Search Directory"}
              </Button>
            </div>
            {lookupResults.length > 0 && (
              <div className="max-h-32 overflow-y-auto space-y-1 pt-1">
                {lookupResults.map((r) => (
                  <button
                    key={r.tenant_id}
                    type="button"
                    onClick={() => applyRegisteredRetailer(r)}
                    className="w-full text-left p-2 rounded bg-white border border-blue-100 hover:border-blue-400 flex items-center justify-between cursor-pointer"
                  >
                    <div>
                      <span className="font-bold">{r.shop_name}</span> ({r.tenant_id}) · {r.mobile}
                    </div>
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <form onSubmit={handleCreate} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs font-semibold">Shop Name *</Label>
                <Input value={shopName} onChange={(e) => setShopName(e.target.value)} className="h-8 text-xs mt-1" required />
              </div>
              <div>
                <Label className="text-xs font-semibold">Owner Name *</Label>
                <Input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} className="h-8 text-xs mt-1" required />
              </div>
              <div>
                <Label className="text-xs font-semibold">Mobile *</Label>
                <Input value={mobile} onChange={(e) => setMobile(e.target.value)} maxLength={10} className="h-8 text-xs mt-1 font-mono" required />
              </div>
              <div>
                <Label className="text-xs font-semibold">GSTIN</Label>
                <Input value={gstin} onChange={(e) => setGstin(e.target.value)} className="h-8 text-xs mt-1 font-mono uppercase" />
              </div>
              <div>
                <Label className="text-xs font-semibold">Drug License No.</Label>
                <Input value={drugLicenseNo} onChange={(e) => setDrugLicenseNo(e.target.value)} className="h-8 text-xs mt-1 font-mono" />
              </div>
              <div>
                <Label className="text-xs font-semibold">State *</Label>
                <Input value={custState} onChange={(e) => setCustState(e.target.value)} className="h-8 text-xs mt-1" required />
              </div>
              <div>
                <Label className="text-xs font-semibold">Opening Balance (₹)</Label>
                <Input type="number" value={openingBalance} onChange={(e) => setOpeningBalance(e.target.value)} className="h-8 text-xs mt-1" />
              </div>
              <div>
                <Label className="text-xs font-semibold">Credit Limit (₹)</Label>
                <Input type="number" value={creditLimit} onChange={(e) => setCreditLimit(e.target.value)} className="h-8 text-xs mt-1" />
              </div>
              <div className="sm:col-span-2">
                <Label className="text-xs font-semibold">Address</Label>
                <Input value={address} onChange={(e) => setAddress(e.target.value)} className="h-8 text-xs mt-1" />
              </div>
              <div>
                <Label className="text-xs font-semibold">District</Label>
                <Input value={district} onChange={(e) => setDistrict(e.target.value)} className="h-8 text-xs mt-1" />
              </div>
              <div>
                <Label className="text-xs font-semibold">Payment Terms</Label>
                <Input value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)} className="h-8 text-xs mt-1" />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setModalOpen(false)}>Cancel</Button>
              <Button type="submit" size="sm" className="bg-[#00A86B] hover:bg-[#008f5a] text-white">Save Customer</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
