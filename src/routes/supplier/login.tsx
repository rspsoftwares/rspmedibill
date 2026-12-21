import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/lib/supabase";
import { setActiveTenant } from "@/lib/tenant";
import { reloadStore } from "@/lib/store";
import type { AuthUser } from "@/lib/auth";
import { toast } from "sonner";
import { KeyRound, Loader2, Phone, ShieldCheck, Truck } from "lucide-react";

export const Route = createFileRoute("/supplier/login")({
  head: () => ({ meta: [{ title: "Supplier ERP Sign in · RSP MediBill" }] }),
  component: SupplierLoginPage,
});

interface SupplierLoginPayload {
  success: boolean;
  must_change_password?: boolean;
  session?: { access_token: string; refresh_token: string };
  user?: {
    id: string;
    auth_user_id: string;
    tenant_id: string;
    company_id: string;
    phone: string;
    admin_name: string;
    store_name: string;
    role: string;
    product_edition_id: "rsp_medibill_erp";
    business_type_id: "supplier_distributor";
    must_change_password: boolean;
  };
  error?: string;
}

function SupplierLoginPage() {
  const navigate = useNavigate();
  const [mobile, setMobile] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [mustChange, setMustChange] = useState(false);
  const [session, setSession] = useState<{ access_token: string; refresh_token: string } | null>(null);
  const [supplierUser, setSupplierUser] = useState<SupplierLoginPayload["user"]>(undefined);

  const finishLogin = (activeSupplierUser = supplierUser) => {
    if (!activeSupplierUser) return;
    const user: AuthUser = {
      id: activeSupplierUser.auth_user_id,
      phone: activeSupplierUser.phone,
      name: activeSupplierUser.admin_name,
      role: "Admin",
      store: activeSupplierUser.store_name,
      tenantId: activeSupplierUser.tenant_id,
      isMainAdmin: false,
      authUid: activeSupplierUser.auth_user_id,
      businessTypeId: "supplier_distributor",
      productEditionId: "rsp_medibill_erp",
      supplierRole: "supplier_owner",
      companyId: activeSupplierUser.company_id,
    };
    localStorage.setItem("rsp_auth_user", JSON.stringify(user));
    setActiveTenant(activeSupplierUser.tenant_id);
    reloadStore();
    navigate({ to: "/supplier/dashboard", replace: true });
  };

  const handleLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    setPending(true);
    try {
      const { data, error } = await supabase.functions.invoke("supplier-erp-login", {
        body: { action: "login", mobile: mobile.trim(), password },
      });
      const result = data as SupplierLoginPayload | null;
      if (error || !result?.success || !result.session || !result.user) {
        toast.error("Invalid Supplier mobile number or password.");
        return;
      }
      const { error: sessionError } = await supabase.auth.setSession(result.session);
      if (sessionError) {
        toast.error("Could not establish your Supplier session. Please try again.");
        return;
      }
      setSession(result.session);
      setSupplierUser(result.user);
      if (result.must_change_password || result.user.must_change_password) {
        setMustChange(true);
        toast.info("Set a permanent password before opening Supplier ERP.");
        return;
      }
      finishLogin(result.user);
    } catch {
      toast.error("Supplier sign-in is temporarily unavailable.");
    } finally {
      setPending(false);
    }
  };

  const handleFirstPassword = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!session) return;
    if (newPassword.length < 10 || !/[A-Z]/.test(newPassword) || !/[a-z]/.test(newPassword) || !/[0-9]/.test(newPassword) || !/[^A-Za-z0-9]/.test(newPassword)) {
      toast.error("Use at least 10 characters with uppercase, lowercase, number, and symbol.");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("Passwords do not match.");
      return;
    }
    setPending(true);
    try {
      const { data, error } = await supabase.functions.invoke("supplier-change-password", {
        headers: { Authorization: `Bearer ${session.access_token}` },
        body: { action: "change_first_password", new_password: newPassword },
      });
      if (error || !data?.success) {
        toast.error(data?.error || error?.message || "Could not set your permanent password.");
        return;
      }
      setMustChange(false);
      toast.success("Permanent password set. Opening Supplier ERP.");
      finishLogin();
    } catch {
      toast.error("Password update is temporarily unavailable. Your ERP access remains blocked; retry this step.");
    } finally {
      setPending(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#F5F7FA] flex items-center justify-center p-4">
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden">
        <header className="bg-[#003B6F] p-6 text-white">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-xl bg-white text-[#003B6F] flex items-center justify-center"><Truck className="h-6 w-6" /></div>
            <div><h1 className="text-lg font-bold">RSP MediBill ERP</h1><p className="text-xs text-white/75">Supplier / Distributor sign in</p></div>
          </div>
        </header>
        <div className="p-6">
          {mustChange ? (
            <form className="space-y-4" onSubmit={handleFirstPassword}>
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                <ShieldCheck className="inline h-4 w-4 mr-1" /> First sign-in requires a permanent password before ERP access.
              </div>
              <div className="space-y-2"><Label htmlFor="supplier-new-password">Permanent password</Label><Input id="supplier-new-password" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required /></div>
              <div className="space-y-2"><Label htmlFor="supplier-confirm-password">Confirm password</Label><Input id="supplier-confirm-password" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required /></div>
              <Button className="w-full bg-[#003B6F] hover:bg-[#002b52]" disabled={pending}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4 mr-2" />}
                Set permanent password
              </Button>
            </form>
          ) : (
            <form className="space-y-4" onSubmit={handleLogin}>
              <div className="space-y-2"><Label htmlFor="supplier-mobile">Registered mobile number</Label><div className="relative"><Phone className="absolute left-3 top-3 h-4 w-4 text-slate-400" /><Input id="supplier-mobile" className="pl-9" autoComplete="tel" inputMode="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} required /></div></div>
              <div className="space-y-2"><Label htmlFor="supplier-password">Temporary or permanent password</Label><Input id="supplier-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></div>
              <Button className="w-full bg-[#003B6F] hover:bg-[#002b52]" disabled={pending}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Sign in to Supplier ERP"}
              </Button>
              <p className="text-center text-xs text-slate-500">Use the mobile number and one-time password provided by your Super Admin.</p>
            </form>
          )}
        </div>
      </section>
    </main>
  );
}
