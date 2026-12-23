import { createFileRoute, useNavigate, redirect } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Receipt, ShieldCheck, Zap, Phone, Eye, EyeOff, Layers, Pill, Lock, KeyRound, Loader2, CheckCircle2, Mail } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { login, getUser, getOrRestoreSession, type AuthUser, type Role } from "@/lib/auth";
import { loginSuperAdmin, listTenants, upsertTenantLocally, seedNewTenantStore, setActiveTenant, type Tenant } from "@/lib/tenant";
import { resolveDashboardRouteForEdition, isEditionSelectable, type ProductEditionId, type BusinessTypeId } from "@/lib/editions-plans";
import { actions, reloadStore } from "@/lib/store";
import { sb_shopAdminLogin, sb_shopAdminChangePassword, type ShopAdminSession } from "@/lib/shop-auth-supabase";
import { sb_shopUserLogin, type ShopUserSession } from "@/lib/employee-auth-supabase";
import { toast } from "sonner";
import { startOrResumeCatalogueSync } from "@/lib/catalogue-sync-triggers";
import { AppTitleBar } from "@/components/app/AppTitleBar";

export const Route = createFileRoute("/login")({
  beforeLoad: async () => {
    if (typeof window !== "undefined") {
      const u = await getOrRestoreSession();
      if (u) {
        const target = u.productEditionId === "rsp_medibill_erp" ? "/supplier/dashboard" : "/";
        throw redirect({ to: target });
      }
    }
  },
  head: () => ({
    meta: [
      { title: "Sign in · RSP MediBill" },
      { name: "description", content: "Secure pharmacy staff login for RSP MediBill." },
      { property: "og:title", content: "Sign in · RSP MediBill" },
      { property: "og:description", content: "Secure pharmacy staff login for RSP MediBill." },
    ],
  }),
  component: LoginPage,
});

function LoginPage() {
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(true);
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const navigate = useNavigate();

  // Mandatory First-Login Password Change State
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);
  const [pendingSession, setPendingSession] = useState<ShopAdminSession | ShopUserSession | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  // Forgot Password Dialog (Supports Supplier Self-Service Reset & Staff Guidance)
  const [forgotModalOpen, setForgotModalOpen] = useState(false);
  const [forgotMobile, setForgotMobile] = useState("");
  const [sendingReset, setSendingReset] = useState(false);
  const [resetFeedback, setResetFeedback] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getOrRestoreSession()
      .then((u) => {
        if (!active) return;
        if (u) {
          const target = u.productEditionId === "rsp_medibill_erp" ? "/supplier/dashboard" : "/";
          navigate({ to: target, replace: true });
        } else {
          setCheckingSession(false);
        }
      })
      .catch(() => {
        if (active) setCheckingSession(false);
      });
    return () => {
      active = false;
    };
  }, [navigate]);

  const completeShopAdminSession = (s: ShopAdminSession | ShopUserSession, rememberSession: boolean) => {
    const user = s.user;
    const userRole = (user.role as Role) || "Admin";
    const userName = (user as any).name || user.admin_name || "Staff";
    const empId = (user as any).employee_id || (userRole === "Admin" ? "ADMIN" : user.id);
    const matchedLocalTenant = listTenants().find((t) => t.id === user.tenant_id);
    const resolvedEdition = ((user as any).product_edition_id ||
      matchedLocalTenant?.productEditionId ||
      "rsp_medibill") as ProductEditionId;
    const resolvedBusinessType = ((user as any).business_type_id ||
      matchedLocalTenant?.businessTypeId ||
      (resolvedEdition === "rsp_medibill_erp" ? "supplier_distributor" : "retailer")) as BusinessTypeId;

    if (!isEditionSelectable(resolvedEdition)) {
      toast.error("This software edition (RSP MediBill Entrepreneur) is not yet available.");
      return;
    }

    const tenant: Tenant = {
      id: user.tenant_id,
      name: user.store_name,
      type: "Medical",
      storeKey: `rsp_store::${user.tenant_id}`,
      admin: {
        name: user.admin_name,
        phone: userRole === "Admin" ? user.phone : "",
        password: "",
      },
      features: {
        dashboard: true,
        billing: true,
        sales: true,
        purchase: true,
        inventory: true,
        medicines: true,
        customers: true,
        suppliers: true,
        employees: true,
        reports: true,
        gst: true,
        accounts: true,
        audit: true,
        barcode: true,
        qr: true,
        help: true,
        settings: true,
        backup: true,
        lowStockAlerts: true,
        expiryTracking: true,
        batchTracking: true,
        customerCapture: true,
        doctorField: true,
        helpAssistant: true,
      },
      active: true,
      createdAt: new Date().toISOString(),
      businessTypeId: resolvedBusinessType,
      productEditionId: resolvedEdition,
      planId: (user as any).plan_id || matchedLocalTenant?.planId,
      subscriptionStatus: (user as any).subscription_status || (user as any).account_status || matchedLocalTenant?.subscriptionStatus,
      subscriptionExpiresAt: (user as any).subscription_expiry_date || (user as any).demo_expiry_date || matchedLocalTenant?.subscriptionExpiresAt,
      accountStatus: (user as any).account_status || matchedLocalTenant?.accountStatus,
      demoExpiryDate: (user as any).demo_expiry_date || matchedLocalTenant?.demoExpiryDate,
      featureEntitlements: (user as any).feature_entitlements || matchedLocalTenant?.featureEntitlements,
    };

    upsertTenantLocally(tenant);
    seedNewTenantStore(tenant);
    setActiveTenant(user.tenant_id);
    reloadStore();

    const authUser: AuthUser = {
      id: empId,
      phone: user.phone,
      name: userName,
      role: userRole,
      store: user.store_name,
      tenantId: user.tenant_id,
      isMainAdmin: false,
      authUid: user.id || undefined,
      businessTypeId: resolvedBusinessType,
      productEditionId: resolvedEdition,
      companyId: (user as any).company_id || matchedLocalTenant?.companyId,
      accountStatus: (user as any).account_status,
      demoExpiryDate: (user as any).demo_expiry_date,
      subscriptionStatus: (user as any).subscription_status,
      subscriptionExpiryDate: (user as any).subscription_expiry_date,
      planId: (user as any).plan_id,
      maxUsers: (user as any).max_users,
      maxBranches: (user as any).max_branches,
      featureEntitlements: (user as any).feature_entitlements,
    };

    (rememberSession ? localStorage : sessionStorage).setItem("rsp_auth_user", JSON.stringify(authUser));
    if (rememberSession && typeof window !== "undefined" && window.electronAPI?.saveSession) {
      window.electronAPI.saveSession({
        user: authUser,
        tenantId: authUser.tenantId,
        timestamp: Date.now(),
      }).catch(console.error);
    }

    actions.logLogin({ id: authUser.id, name: authUser.name });
    if (resolvedEdition === "rsp_medibill") {
      startOrResumeCatalogueSync({ reason: "login", force: true }).catch(() => { });
    }
    toast.success(`Welcome, ${authUser.name} · ${authUser.role} (${authUser.store})`);
    if (resolvedEdition === "rsp_medibill_erp") {
      navigate({ to: "/supplier/dashboard" });
    } else {
      navigate({ to: "/" });
    }
  };

  const handleChangePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingSession) return;

    if (!newPassword) {
      return toast.error("Please enter a new password");
    }
    if (newPassword.length < 8) {
      return toast.error("New password must be at least 8 characters long");
    }
    if (
      !/[A-Z]/.test(newPassword) ||
      !/[a-z]/.test(newPassword) ||
      !/[0-9]/.test(newPassword) ||
      !/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(newPassword)
    ) {
      return toast.error("Password must contain uppercase, lowercase, number, and special character.");
    }
    if (newPassword !== confirmPassword) {
      return toast.error("Passwords do not match. Please re-enter.");
    }

    setChangingPassword(true);
    try {
      const cleanShopPhone = (pendingSession.user.phone || phone).trim().replace(/\D/g, "").slice(-10);
      const res = await sb_shopAdminChangePassword(newPassword, pendingSession.access_token, cleanShopPhone);
      if (!res.success) {
        toast.error(res.error || "Failed to update password");
        return;
      }

      const syncedSession = res.session
        ? {
          ...res.session,
          user: {
            ...pendingSession.user,
            ...res.session.user,
            phone: res.session.user.phone || pendingSession.user.phone,
            tenant_id: res.session.user.tenant_id || pendingSession.user.tenant_id,
            store_name: res.session.user.store_name || pendingSession.user.store_name,
            admin_name: res.session.user.admin_name || pendingSession.user.admin_name,
            must_change_password: false,
          },
        }
        : {
          ...pendingSession,
          user: {
            ...pendingSession.user,
            must_change_password: false,
          },
        };

      toast.success("Password changed successfully! Opening your shop...");
      setShowChangePasswordModal(false);
      completeShopAdminSession(syncedSession, remember);
    } catch (err: any) {
      toast.error(`Password update error: ${err.message}`);
    } finally {
      setChangingPassword(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      if (loginSuperAdmin(phone, password)) {
        setLoading(false);
        toast.success("Super admin console");
        navigate({ to: "/superadmin" });
        return;
      }

      // 1. Try unified Shop User authentication via Supabase Auth (Admin & Employees)
      const cleanPhone = phone.trim().replace(/\D/g, "").slice(-10);
      if (cleanPhone.length === 10) {
        try {
          const userRes = await sb_shopUserLogin(cleanPhone, password);
          if (userRes.success && userRes.session) {
            setLoading(false);
            const s = userRes.session;
            if (s.user.must_change_password) {
              setPendingSession(s);
              setShowChangePasswordModal(true);
              return;
            }
            completeShopAdminSession(s, remember);
            return;
          }
        } catch (_userErr) {
          // Fall back to sb_shopAdminLogin or local login
        }

        // Secondary fallback: dedicated shop-admin-login
        try {
          const shopAdminRes = await sb_shopAdminLogin(cleanPhone, password);
          if (shopAdminRes.success && shopAdminRes.session) {
            setLoading(false);
            const s = shopAdminRes.session;
            if (s.user.must_change_password) {
              setPendingSession(s);
              setShowChangePasswordModal(true);
              return;
            }
            completeShopAdminSession(s, remember);
            return;
          }
        } catch (_adminErr) {
          // Fall back to employee/local store login
        }
      }

      // 2. Fall back to local store / employee login (and dynamically provisioned ERP / Supplier logins)
      const u = await login(phone, password, remember);
      setLoading(false);
      if (u) {
        const matchedTenant = listTenants().find((t) => t.id === u.tenantId);
        const editionId = u.productEditionId || matchedTenant?.productEditionId || "rsp_medibill";
        if (!isEditionSelectable(editionId)) {
          toast.error("RSP MediBill Entrepreneur Edition is not available yet.");
          return;
        }
        actions.logLogin({ id: u.id, name: u.name });
        if (editionId === "rsp_medibill") {
          startOrResumeCatalogueSync({ reason: "login", force: true }).catch(() => { });
        }
        toast.success(`Welcome, ${u.name} · ${u.role}`);
        if (editionId === "rsp_medibill_erp") {
          navigate({ to: "/supplier/dashboard" });
        } else {
          navigate({ to: "/" });
        }
      } else {
        toast.error("Invalid phone number or password");
      }
    } catch {
      setLoading(false);
      toast.error("Invalid phone number or password");
    }
  };

  if (checkingSession) {
    return (
      <div className="min-h-screen flex flex-col bg-[#0A2540] text-white">
        <AppTitleBar />
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="flex flex-col items-center gap-4 text-center">
            <div className="h-16 w-16 overflow-hidden rounded-2xl bg-white p-2 shadow-2xl ring-4 ring-emerald-500/20">
              <img
                src="/rspmedibill-logo.jpeg"
                alt="RSP MediBill"
                className="h-full w-full object-contain animate-pulse"
              />
            </div>
            <div className="text-sm font-semibold text-white/90">Restoring authorized session...</div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC]">
      {/* 1. Custom Dark Blue Windows Title Bar */}
      <AppTitleBar />

      {/* 2. Login Page Body */}
      <div className="flex-1 grid lg:grid-cols-2">
        {/* Left Marketing Banner */}
        <div className="hidden lg:flex relative overflow-hidden bg-gradient-to-br from-[#003B6F] via-[#0A2540] to-[#061727] text-white p-12 flex-col justify-between">
          <div className="flex items-center gap-3 z-10">
            <div className="h-11 w-11 rounded-xl bg-white p-1.5 shadow-md flex items-center justify-center">
              <img src="/rspmedibill-logo.jpeg" alt="RSP MediBill" className="h-full w-full object-contain" />
            </div>
            <div>
              <div className="text-lg font-bold tracking-tight">RSP MediBill</div>
              <div className="text-xs text-white/70">Medical Billing · Inventory · Reports</div>
            </div>
          </div>

          <div className="relative z-10">
            <div className="absolute -top-16 -left-16 h-72 w-72 rounded-full bg-blue-500/10 blur-3xl" />
            <div className="absolute top-32 right-0 h-56 w-56 rounded-full bg-emerald-500/20 blur-3xl" />
            <div className="relative">
              <h1 className="text-4xl xl:text-5xl font-bold leading-tight tracking-tight text-white">
                Fast Medical Billing.<br />Smart Pharmacy POS.
              </h1>
              <p className="mt-4 text-white/80 max-w-md text-sm leading-relaxed">
                Streamlined keyboard-driven billing, live inventory tracking, GST invoice generation, and WhatsApp receipts.
              </p>
              <div className="mt-8 grid grid-cols-3 gap-3 max-w-md">
                {[
                  { icon: Zap, label: "Bill in 20s" },
                  { icon: Layers, label: "Live stock" },
                  { icon: ShieldCheck, label: "Audit trail" },
                ].map((f) => (
                  <div key={f.label} className="rounded-xl bg-white/10 backdrop-blur-sm p-4 border border-white/10">
                    <f.icon className="h-5 w-5 mb-2 text-emerald-400" />
                    <div className="text-xs font-semibold">{f.label}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="text-xs text-white/60 z-10">Version 1.0 · Developed by RSP Softwares</div>
        </div>

        {/* Right Form Area */}
        <div className="flex items-center justify-center p-6 sm:p-12">
          <div className="w-full max-w-md bg-white p-8 rounded-2xl shadow-xs border border-slate-200">
            <div className="mb-6 flex items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-white border border-slate-200 p-1 flex items-center justify-center shadow-xs">
                <img src="/rspmedibill-logo.jpeg" alt="RSP MediBill" className="h-full w-full object-contain" />
              </div>
              <div>
                <div className="font-bold text-slate-900 text-base">RSP MediBill</div>
                <div className="text-[11px] text-slate-500">Medical Billing Software</div>
              </div>
            </div>

            <h2 className="text-2xl font-bold tracking-tight text-slate-900">Sign in to continue</h2>
            <p className="text-xs text-slate-500 mt-1">
              Enter your registered phone number and password to access the billing counter.
            </p>

            <form onSubmit={submit} className="mt-6 space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="phone" className="text-xs font-semibold text-slate-700">Phone (User ID)</Label>
                <div className="relative">
                  <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <Input
                    id="phone"
                    className="pl-9 h-10 text-xs focus-visible:ring-emerald-500"
                    inputMode="tel"
                    autoComplete="username"
                    placeholder="10-digit mobile number"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="password" className="text-xs font-semibold text-slate-700">Password</Label>
                <div className="relative">
                  <Input
                    id="password"
                    type={show ? "text" : "password"}
                    autoComplete="current-password"
                    className="pr-10 h-10 text-xs focus-visible:ring-emerald-500"
                    placeholder="Enter password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShow((s) => !s)}
                    aria-label={show ? "Hide password" : "Show password"}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs pt-1">
                <label className="flex items-center gap-2 cursor-pointer select-none text-slate-600">
                  <Checkbox checked={remember} onCheckedChange={(v) => setRemember(v === true)} />
                  Remember me
                </label>
                <button
                  type="button"
                  className="text-emerald-600 hover:underline font-medium cursor-pointer"
                  onClick={() => {
                    setForgotMobile(phone.replace(/\D/g, "").slice(-10));
                    setResetFeedback(null);
                    setForgotModalOpen(true);
                  }}
                >
                  Forgot password?
                </button>
              </div>

              <Button
                type="submit"
                className="w-full h-10 text-sm font-semibold bg-[#00A86B] hover:bg-[#008f5b] text-white shadow-xs cursor-pointer mt-2"
                disabled={loading}
              >
                {loading ? "Signing in..." : "Login"}
              </Button>
            </form>

            <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
              <span>RSP MediBill v1.0</span>
              <span>Developed by RSP Softwares</span>
            </div>
          </div>
        </div>
      </div>

      {/* 3. Mandatory First-Login Password Change Modal */}
      <Dialog open={showChangePasswordModal} onOpenChange={() => { }}>
        <DialogContent className="max-w-md p-6 bg-white rounded-2xl shadow-2xl border border-slate-200">
          <DialogHeader>
            <div className="h-12 w-12 rounded-2xl bg-emerald-50 text-[#00A86B] flex items-center justify-center mb-3">
              <KeyRound className="h-6 w-6" />
            </div>
            <DialogTitle className="text-xl font-bold text-slate-900">Set Permanent Password</DialogTitle>
            <DialogDescription className="text-xs text-slate-500 leading-relaxed">
              Welcome to <strong>{pendingSession?.user.store_name}</strong>! As this is your first time logging in, please create a new permanent password to secure your pharmacy account.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleChangePasswordSubmit} className="space-y-4 pt-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-700">New Permanent Password</Label>
              <div className="relative">
                <Input
                  type={showNewPassword ? "text" : "password"}
                  placeholder="Min. 8 chars (letters, number & symbol)"
                  className="pr-10 text-xs"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((s) => !s)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-700">Confirm New Password</Label>
              <div className="relative">
                <Input
                  type={showConfirmPassword ? "text" : "password"}
                  placeholder="Re-enter your new password"
                  className="pr-10 text-xs"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((s) => !s)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="rounded-lg bg-slate-50 p-3 border border-slate-200 text-[11px] text-slate-600 space-y-1">
              <div className="font-semibold text-slate-700">Security Requirements:</div>
              <div className="flex items-center gap-1.5">
                <span className={newPassword.length >= 8 ? "text-emerald-600" : "text-slate-400"}>• At least 8 characters</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className={/[A-Z]/.test(newPassword) && /[a-z]/.test(newPassword) ? "text-emerald-600" : "text-slate-400"}>• Uppercase &amp; lowercase letters</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className={/[0-9]/.test(newPassword) && /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(newPassword) ? "text-emerald-600" : "text-slate-400"}>• At least one number and special symbol</span>
              </div>
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="submit"
                disabled={changingPassword}
                className="w-full bg-[#00A86B] hover:bg-[#008f5b] text-white font-semibold text-xs h-10 shadow-xs cursor-pointer"
              >
                {changingPassword ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    Securing Account...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4 mr-1.5" />
                    Update Password &amp; Open Shop
                  </>
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* 4. Password Reset Dialog (Supplier Self-Service & Shop Staff Guidance) */}
      <Dialog open={forgotModalOpen} onOpenChange={setForgotModalOpen}>
        <DialogContent className="max-w-md p-6 bg-white rounded-2xl shadow-2xl border border-slate-200">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Mail className="h-4.5 w-4.5 text-[#003B6F]" />
              Reset Account Password
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Supplier ERP owners can request an activation/reset link to their registered email.
              Retail pharmacy staff should contact their shop administrator or Super Admin.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1 text-xs">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Registered 10-Digit Mobile Number</Label>
              <Input
                value={forgotMobile}
                onChange={(e) => setForgotMobile(e.target.value.replace(/\D/g, "").slice(0, 10))}
                placeholder="e.g. 9876543210"
                className="h-9 text-xs font-mono"
              />
            </div>

            {resetFeedback && (
              <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px]">
                {resetFeedback}
              </div>
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" size="sm" onClick={() => setForgotModalOpen(false)}>
              Close
            </Button>
            <Button
              size="sm"
              disabled={sendingReset || forgotMobile.length !== 10}
              onClick={async () => {
                setSendingReset(true);
                try {
                  const appOrigin = typeof window !== "undefined" ? window.location.origin : "";
                  const { data } = await supabase.functions.invoke("supplier-onboarding-invite", {
                    body: { action: "request_reset", mobile: forgotMobile, app_origin: appOrigin },
                  });
                  setResetFeedback(
                    (data as any)?.message ||
                    "If a registered Supplier ERP email exists for this mobile number, a reset link has been sent."
                  );
                } catch {
                  setResetFeedback("If an eligible email is registered, a password reset link has been sent.");
                } finally {
                  setSendingReset(false);
                }
              }}
              className="bg-[#003B6F] hover:bg-[#002b52] text-white text-xs"
            >
              {sendingReset ? "Sending..." : "Send Supplier Reset Link"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
