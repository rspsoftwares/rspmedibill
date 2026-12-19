import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { UserCog, Plus } from "lucide-react";
import { useSupplierErp } from "@/components/supplier/SupplierPortalLayout";
import {
  assertErpWritable,
  rolePermissionsFor,
  type SupplierUserRole,
  type SupplierStaffUser,
} from "@/lib/supplier-erp-store";
import { toast } from "sonner";

export const Route = createFileRoute("/supplier/staff")({
  head: () => ({ meta: [{ title: "Staff & Permissions · RSP MediBill ERP" }] }),
  component: SupplierStaffPage,
});

function SupplierStaffPage() {
  const { state, updateState } = useSupplierErp();
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<SupplierUserRole>("branch_manager");
  const [branchId, setBranchId] = useState(state.branches[0]?.id || "all");

  const maxUsers = state.entitlements.maxUsers;

  const handleAddStaff = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      assertErpWritable(state);
      const activeUsers = state.staff.filter((s) => s.isActive).length;
      if (activeUsers >= maxUsers) {
        return toast.error(`User quota reached (${activeUsers}/${maxUsers} users allowed by plan).`);
      }
      if (!fullName.trim()) return toast.error("Full name is required");
      const cleanPhone = phone.replace(/\D/g, "").slice(-10);
      if (cleanPhone.length !== 10) return toast.error("Valid 10-digit mobile number required");

      const member: SupplierStaffUser = {
        id: `SU-${Date.now().toString().slice(-6)}`,
        companyId: state.company.id,
        branchId: branchId === "all" ? null : branchId,
        fullName: fullName.trim(),
        phone: cleanPhone,
        email: email.trim() || undefined,
        role,
        permissions: rolePermissionsFor(role),
        isActive: true,
        createdAt: new Date().toISOString(),
      };

      updateState((prev) => ({
        ...prev,
        staff: [...prev.staff, member],
      }));
      toast.success(`Added ${member.fullName} as ${role.replace("_", " ")}.`);
      setFullName("");
      setPhone("");
      setEmail("");
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-black text-slate-900 flex items-center gap-2">
          <UserCog className="h-5 w-5 text-[#003B6F]" /> Staff &amp; Role Permissions
        </h1>
        <p className="text-xs text-slate-500">
          Active Users: {state.staff.filter((s) => s.isActive).length} / {maxUsers} allowed by your plan.
        </p>
      </div>

      <Card className="border-slate-200">
        <CardHeader className="py-3"><CardTitle className="text-sm font-bold flex items-center gap-1.5"><Plus className="h-4 w-4 text-[#00A86B]" /> Assign Supplier Staff</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={handleAddStaff} className="grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs items-end">
            <div>
              <Label className="text-xs font-semibold">Full Name *</Label>
              <Input value={fullName} onChange={(e) => setFullName(e.target.value)} className="h-8 text-xs mt-1" required />
            </div>
            <div>
              <Label className="text-xs font-semibold">Mobile *</Label>
              <Input value={phone} maxLength={10} onChange={(e) => setPhone(e.target.value)} className="h-8 text-xs mt-1 font-mono" required />
            </div>
            <div>
              <Label className="text-xs font-semibold">Email</Label>
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="h-8 text-xs mt-1" />
            </div>
            <div>
              <Label className="text-xs font-semibold">Role</Label>
              <Select value={role} onValueChange={(v) => setRole(v as SupplierUserRole)}>
                <SelectTrigger className="h-8 text-xs mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="supplier_owner">Supplier Owner</SelectItem>
                  <SelectItem value="branch_manager">Branch Manager</SelectItem>
                  <SelectItem value="accountant">Accountant</SelectItem>
                  <SelectItem value="staff">Staff</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs font-semibold">Assigned Branch</Label>
              <Select value={branchId} onValueChange={setBranchId}>
                <SelectTrigger className="h-8 text-xs mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Branches</SelectItem>
                  {state.branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.branchCode} · {b.branchName}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <Button type="submit" size="sm" className="bg-[#00A86B] hover:bg-[#008f5a] text-white text-xs sm:col-span-5 w-fit">
              Add Staff Account
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card className="border-slate-200">
        <CardContent className="pt-4 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b text-slate-500 text-left">
                <th className="py-2 pr-3">Name</th>
                <th className="py-2 pr-3">Phone</th>
                <th className="py-2 pr-3">Role</th>
                <th className="py-2 pr-3">Branch Scope</th>
                <th className="py-2">Permissions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {state.staff.map((s) => {
                const br = state.branches.find((b) => b.id === s.branchId);
                return (
                  <tr key={s.id}>
                    <td className="py-2 pr-3 font-bold">{s.fullName}</td>
                    <td className="py-2 pr-3 font-mono">{s.phone}</td>
                    <td className="py-2 pr-3 capitalize"><Badge variant="outline" className="text-[10px]">{s.role.replace("_", " ")}</Badge></td>
                    <td className="py-2 pr-3">{br ? `${br.branchCode} · ${br.branchName}` : "All Branches"}</td>
                    <td className="py-2 text-[10px] text-slate-500">
                      {Object.entries(s.permissions).filter(([, v]) => v).map(([k]) => k).join(", ")}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
