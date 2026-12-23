import React, { createContext, useContext, useEffect, useState, useCallback } from "react";
import { useNavigate, useLocation } from "@tanstack/react-router";
import {
  LayoutDashboard,
  Users,
  Pill,
  Boxes,
  ShoppingBag,
  FileSpreadsheet,
  RotateCcw,
  IndianRupee,
  BookOpen,
  Truck,
  GitBranch,
  UserCog,
  BarChart3,
  Receipt,
  Settings,
  History,
  Menu,
  X,
  LogOut,
  ShieldAlert,
  Building2,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getUser, logout, type AuthUser } from "@/lib/auth";
import { getActiveTenant, listTenants } from "@/lib/tenant";
import {
  loadSupplierErpState,
  saveSupplierErpState,
  type SupplierErpState,
} from "@/lib/supplier-erp-store";
import { syncSupplierCompanyFromSupabase } from "@/lib/supplier-erp-supabase";
import { evaluateSubscriptionAccess } from "@/lib/editions-plans";

export interface SupplierContextValue {
  state: SupplierErpState;
  user: AuthUser | null;
  activeBranchId: string;
  setActiveBranchId: (id: string) => void;
  updateState: (updater: (prev: SupplierErpState) => SupplierErpState) => void;
  refreshRemote: () => Promise<void>;
}

const SupplierContext = createContext<SupplierContextValue | null>(null);

export function useSupplierErp(): SupplierContextValue {
  const ctx = useContext(SupplierContext);
  if (!ctx) {
    throw new Error("useSupplierErp must be used inside SupplierPortalLayout");
  }
  return ctx;
}

const NAV_ITEMS = [
  { to: "/supplier/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { to: "/supplier/customers", label: "Retailer Customers", icon: Users },
  { to: "/supplier/products", label: "Medicine Products", icon: Pill },
  { to: "/supplier/inventory", label: "Inventory / Stock", icon: Boxes },
  { to: "/supplier/purchases", label: "Purchase Management", icon: ShoppingBag },
  { to: "/supplier/invoices", label: "Sales Invoices", icon: FileSpreadsheet },
  { to: "/supplier/returns", label: "Sales Returns", icon: RotateCcw },
  { to: "/supplier/payments", label: "Payments / Collections", icon: IndianRupee },
  { to: "/supplier/customer-ledger", label: "Customer Ledger", icon: BookOpen },
  { to: "/supplier/supplier-ledger", label: "Supplier Ledger", icon: Truck },
  { to: "/supplier/branches", label: "Branch Management", icon: GitBranch, entitlement: "multiBranch" },
  { to: "/supplier/staff", label: "Staff & Permissions", icon: UserCog },
  { to: "/supplier/reports", label: "Reports", icon: BarChart3, entitlement: "advancedReports" },
  { to: "/supplier/gst-reports", label: "GST Reports", icon: Receipt, entitlement: "gstReports" },
  { to: "/supplier/settings", label: "Settings", icon: Settings },
  { to: "/supplier/audit", label: "Audit History", icon: History, entitlement: "auditLogs" },
] as const;

export function SupplierPortalLayout({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [accessCheckTime, setAccessCheckTime] = useState(() => Date.now());

  const authUser = getUser();
  const activeTenant = getActiveTenant();
  const tenant =
    listTenants().find((t) => t.id === (authUser?.tenantId || activeTenant.id)) || activeTenant;

  const resolvedCompanyId =
    authUser?.companyId || tenant.companyId || `SUP-${tenant.id}`;

  const [state, setState] = useState<SupplierErpState>(() => {
    const fallback = {
      companyId: resolvedCompanyId,
      tenantId: tenant.id,
      companyName: tenant.name || "RSP Pharma Distributors",
      ownerName: tenant.admin?.name || authUser?.name || "Owner",
      mobile: tenant.admin?.phone || authUser?.phone || "",
      planId: authUser?.planId || tenant.planId || "standard_monthly",
      status: authUser?.subscriptionStatus || authUser?.accountStatus || tenant.subscriptionStatus || "active",
      expiryDate: (() => {
        const expiry = authUser?.subscriptionExpiryDate || authUser?.demoExpiryDate || tenant.subscriptionExpiresAt;
        return expiry && /^\d{4}-\d{2}-\d{2}$/.test(expiry) ? `${expiry}T23:59:59.999Z` : expiry;
      })(),
      maxUsers: authUser?.maxUsers,
      maxBranches: authUser?.maxBranches,
      featureEntitlements: authUser?.featureEntitlements || tenant.featureEntitlements,
    };
    const saved = loadSupplierErpState(resolvedCompanyId, fallback);
    if (!authUser?.featureEntitlements && !authUser?.accountStatus) return saved;
    return {
      ...saved,
      entitlements: evaluateSubscriptionAccess({
        businessTypeId: "supplier_distributor",
        editionId: "rsp_medibill_erp",
        planId: fallback.planId,
        status: fallback.status,
        expiryDate: fallback.expiryDate,
        maxUsers: fallback.maxUsers,
        maxBranches: fallback.maxBranches,
        featureEntitlements: fallback.featureEntitlements,
      }),
    };
  });

  const [activeBranchId, setActiveBranchId] = useState<string>(
    () => authUser?.branchId || state.branches[0]?.id || "all"
  );

  const routeEntitlement = NAV_ITEMS.find((item) =>
    location.pathname === item.to || location.pathname.startsWith(item.to + "/")
  )?.entitlement;
  const routeFeatureEnabled = !routeEntitlement || state.entitlements.featureEntitlements[routeEntitlement];
  const expiryTimestamp = state.entitlements.expiryDate ? Date.parse(state.entitlements.expiryDate) : Number.NaN;
  const supplierAccessWritable = state.entitlements.writable &&
    (!Number.isFinite(expiryTimestamp) || expiryTimestamp >= accessCheckTime);

  useEffect(() => {
    const timer = window.setInterval(() => setAccessCheckTime(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!routeFeatureEnabled) navigate({ to: "/supplier/dashboard", replace: true });
  }, [navigate, routeFeatureEnabled]);

  const refreshRemote = useCallback(async () => {
    const remote = await syncSupplierCompanyFromSupabase(tenant.id);
    if (remote && remote.company) {
      setState((prev) => {
        const merged: SupplierErpState = {
          ...prev,
          company: remote.company || prev.company,
          branches: remote.branches?.length ? remote.branches : prev.branches,
          customers: remote.customers?.length ? remote.customers : prev.customers,
          products: remote.products?.length ? remote.products : prev.products,
          batches: remote.batches?.length ? remote.batches : prev.batches,
        };
        saveSupplierErpState(merged);
        return merged;
      });
    }
  }, [tenant.id]);

  useEffect(() => {
    refreshRemote().catch(() => {});
  }, [refreshRemote]);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  const updateState = useCallback(
    (updater: (prev: SupplierErpState) => SupplierErpState) => {
      setState((prev) => {
        const next = updater(prev);
        saveSupplierErpState(next);
        return next;
      });
    },
    []
  );

  const handleLogout = () => {
    logout();
    navigate({ to: "/login", replace: true });
  };

  const navContent = (
    <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-0.5">
      {NAV_ITEMS.filter((item) => !item.entitlement || state.entitlements.featureEntitlements[item.entitlement]).map((item) => {
        const active =
          location.pathname === item.to || location.pathname.startsWith(item.to + "/");
        const Icon = item.icon;
        return (
          <button
            key={item.to}
            onClick={() => navigate({ to: item.to })}
            className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              active
                ? "bg-[#00A86B] text-white font-semibold shadow-2xs"
                : "text-slate-300 hover:bg-white/10 hover:text-white"
            }`}
          >
            <Icon className="h-4 w-4 shrink-0" />
            {sidebarOpen && <span className="truncate">{item.label}</span>}
          </button>
        );
      })}
    </nav>
  );

  return (
    <SupplierContext.Provider
      value={{
        state,
        user: authUser,
        activeBranchId,
        setActiveBranchId,
        updateState,
        refreshRemote,
      }}
    >
      <div className="min-h-screen flex bg-[#F4F7FA] text-slate-900 overflow-x-hidden">
        {/* Desktop Sidebar */}
        <aside
          className={`hidden md:flex flex-col bg-[#0A2540] text-white shrink-0 transition-all duration-200 ${
            sidebarOpen ? "w-60" : "w-16"
          }`}
        >
          <div className="h-14 px-3 flex items-center justify-between border-b border-white/10">
            {sidebarOpen ? (
              <div className="min-w-0">
                <div className="text-sm font-black tracking-tight text-white truncate">
                  RSP MediBill ERP
                </div>
                <div className="text-[10px] text-emerald-300 font-semibold truncate">
                  Supplier &amp; Distributor
                </div>
              </div>
            ) : (
              <Building2 className="h-5 w-5 text-emerald-400 mx-auto" />
            )}
            <button
              onClick={() => setSidebarOpen((v) => !v)}
              className="p-1 rounded hover:bg-white/10 text-slate-300 cursor-pointer"
              aria-label="Toggle sidebar"
            >
              {sidebarOpen ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
          </div>
          {navContent}
          <div className="p-2 border-t border-white/10">
            <button
              onClick={handleLogout}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium text-rose-200 hover:bg-rose-500/20 cursor-pointer"
            >
              <LogOut className="h-4 w-4 shrink-0" />
              {sidebarOpen && <span>Sign Out</span>}
            </button>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 md:hidden flex">
            <div
              className="fixed inset-0 bg-black/50"
              onClick={() => setMobileMenuOpen(false)}
            />
            <aside className="relative z-10 w-64 max-w-[82vw] bg-[#0A2540] text-white flex flex-col h-full">
              <div className="h-14 px-4 flex items-center justify-between border-b border-white/10">
                <div>
                  <div className="text-sm font-black">RSP MediBill ERP</div>
                  <div className="text-[10px] text-emerald-300">Supplier Edition</div>
                </div>
                <button
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-1 rounded hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {navContent}
              <div className="p-3 border-t border-white/10">
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={handleLogout}
                  className="w-full text-xs gap-1.5"
                >
                  <LogOut className="h-3.5 w-3.5" /> Sign Out
                </Button>
              </div>
            </aside>
          </div>
        )}

        {/* Main Workspace */}
        <div className="flex-1 flex flex-col min-w-0">
          <header className="h-14 bg-white border-b border-slate-200 px-3 sm:px-6 flex items-center justify-between gap-3 sticky top-0 z-30">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                onClick={() => setMobileMenuOpen(true)}
                className="md:hidden p-1.5 rounded-lg border border-slate-200 text-slate-700"
                aria-label="Open menu"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-sm text-slate-900 truncate">
                    {state.company.companyName}
                  </span>
                  <Badge className="hidden sm:inline-flex bg-[#003B6F] text-white text-[10px] h-5">
                    ERP · {state.company.id}
                  </Badge>
                </div>
                <div className="text-[10px] text-slate-500 truncate">
                  GSTIN: {state.company.gstin || "Pending"} · DL: {state.company.drugLicenseNo || "Pending"}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Select value={activeBranchId} onValueChange={setActiveBranchId}>
                <SelectTrigger className="h-8 text-xs w-[145px] sm:w-[210px] bg-slate-50">
                  <SelectValue placeholder="Branch" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Active Branches</SelectItem>
                  {state.branches.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.branchCode} · {b.branchName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Badge
                variant="outline"
                className="hidden sm:inline-flex text-[10px] bg-emerald-50 text-emerald-700 border-emerald-200 capitalize"
              >
                {(authUser?.supplierRole || "supplier_owner").replace("_", " ")}
              </Badge>
            </div>
          </header>

          {!state.entitlements.writable && (
            <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-900 flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0" />
              <span>{state.entitlements.blockedReason}</span>
            </div>
          )}

          <main className="flex-1 p-3 sm:p-6 max-w-[1440px] w-full mx-auto">
            {!supplierAccessWritable ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950">
                {state.entitlements.blockedReason || "Supplier ERP access is currently restricted."}
              </div>
            ) : routeFeatureEnabled ? children : null}
          </main>
        </div>
      </div>
    </SupplierContext.Provider>
  );
}
