import {
  Link, useRouterState, useNavigate
} from "@tanstack/react-router";
import {
  Boxes,
  LayoutDashboard, Receipt, ShoppingCart, PackageSearch, Pill, Users, Truck,
  UserCog, BarChart3, Settings, DatabaseBackup, LogOut, FileSpreadsheet,
  Layers, Percent, ShieldCheck, History, Wallet, RotateCcw, SlidersHorizontal,
  ScanBarcode, QrCode, CreditCard, ClipboardCheck, ClipboardList, ChevronDown, ChevronUp, HelpCircle,
  Search, Printer,
} from "lucide-react";
import { useState, useEffect } from "react";
import { logout, getUser, CAN, type Role } from "@/lib/auth";
import { useFeatures, useTenant, TYPE_COPY } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export type NavItem = {
  to?: string;
  label?: string;
  icon: any;
  badgeBg?: string;
  badgeText?: string;
  highlight?: boolean;
  f2?: boolean;
  cap: keyof (typeof CAN)["Admin"];
  feat: string;
  itemsLabel?: boolean;
};

export type NavGroup = {
  id: string;
  title: string;
  icon: any;
  badgeBg: string;
  items: NavItem[];
};

export const NAV_GROUPS: NavGroup[] = [
  {
    id: "sales_billing",
    title: "Sales & Billing",
    icon: ShoppingCart,
    badgeBg: "bg-[#10B981] text-white",
    items: [
      { to: "/sales", label: "Sales", icon: ShoppingCart, cap: "sales", feat: "sales" },
      { to: "/sales-returns", label: "Sales Returns", icon: RotateCcw, cap: "sales", feat: "sales" },
      { to: "/payments", label: "Payments", icon: Wallet, cap: "billing", feat: "billing" },
      { to: "/customers", label: "Customers", icon: Users, cap: "customers", feat: "customers" },
    ],
  },
  {
    id: "inventory_medicines",
    title: "Inventory & Medicines",
    icon: PackageSearch,
    badgeBg: "bg-[#0284C7] text-white",
    items: [
      { to: "/medicines", label: "Medicines", icon: Pill, cap: "medicines", feat: "medicines", itemsLabel: true },
      { to: "/medicine-search", label: "Medicine Search", icon: Search, cap: "medicines", feat: "medicines" },
      { to: "/inventory", label: "Inventory", icon: PackageSearch, cap: "inventory", feat: "inventory" },
      { to: "/stock-adjustments", label: "Stock Adjustment", icon: SlidersHorizontal, cap: "inventory", feat: "inventory" },
      { to: "/stock-audit-history", label: "Stock Audit History", icon: History, cap: "inventory", feat: "inventory" },
      { to: "/audit-inventory", label: "Audit Inventory", icon: ClipboardCheck, cap: "inventory", feat: "inventory" },
      { to: "/rack-management", label: "Rack Management", icon: Boxes, cap: "inventory", feat: "inventory" },
      { to: "/barcode", label: "Barcode", icon: ScanBarcode, cap: "barcode", feat: "barcode" },
      { to: "/qr", label: "QR Code", icon: QrCode, cap: "qr", feat: "qr" },
    ],
  },
  {
    id: "purchases_suppliers",
    title: "Purchases & Suppliers",
    icon: Truck,
    badgeBg: "bg-[#7C3AED] text-white",
    items: [
      { to: "/purchase", label: "Purchase", icon: Truck, cap: "purchase", feat: "purchase" },
      { to: "/purchase-returns", label: "Purchase Returns", icon: RotateCcw, cap: "purchase", feat: "purchase" },
      { to: "/suppliers", label: "Suppliers", icon: Users, cap: "suppliers", feat: "suppliers" },
    ],
  },
  {
    id: "reports_accounts",
    title: "Reports & Accounts",
    icon: BarChart3,
    badgeBg: "bg-[#F59E0B] text-white",
    items: [
      { to: "/reports", label: "Reports", icon: BarChart3, cap: "reports", feat: "reports" },
      { to: "/accounts", label: "Accounts", icon: Wallet, cap: "accounts", feat: "accounts" },
      { to: "/loans", label: "Loans", icon: CreditCard, cap: "employees", feat: "employees" },
      { to: "/gst", label: "GST", icon: Percent, cap: "gst", feat: "gst" },
      { to: "/audit", label: "Audit Log", icon: ShieldCheck, cap: "audit", feat: "audit" },
    ],
  },
  {
    id: "administration",
    title: "Administration",
    icon: Settings,
    badgeBg: "bg-[#475569] text-white",
    items: [
      { to: "/employees", label: "Employees", icon: UserCog, cap: "employees", feat: "employees" },
      { to: "/help", label: "Help & Guide", icon: HelpCircle, cap: "dashboard", feat: "help" },
      { to: "/settings", label: "Settings", icon: Settings, cap: "settings", feat: "settings" },
      { to: "/printing-settings", label: "Printing Settings", icon: Printer, cap: "settings", feat: "settings" },
      { to: "/backup", label: "Backup", icon: DatabaseBackup, cap: "backup", feat: "backup" },
    ],
  },
];

// Flat list for backward compatibility
export const ALL_NAV = [
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard, cap: "dashboard" as const, feat: "dashboard" as const },
  { to: "/", label: "Billing / POS", icon: Receipt, highlight: true, f2: true, cap: "billing" as const, feat: "billing" as const },
  { to: "/reception-desk", label: "Reception Desk", icon: ClipboardList, cap: "billing" as const, feat: "billing" as const },
  { to: "/supplier", label: "supplier", icon: ClipboardList, cap: "billing" as const, feat: "billing" as const },

  ...NAV_GROUPS.flatMap((g) => g.items.filter((i) => i.to)).map((i) => ({
    to: i.to!,
    label: i.label,
    icon: i.icon,
    highlight: i.highlight,
    cap: i.cap,
    feat: i.feat,
    itemsLabel: i.itemsLabel,
  })),
];

export const NAV = ALL_NAV;

const COLLAPSE_KEY = "rsp_sidebar_collapsed";

let globalCollapsed = false;
if (typeof window !== "undefined") {
  const saved = localStorage.getItem(COLLAPSE_KEY);
  if (saved !== null) {
    globalCollapsed = saved === "1";
  }
}

const collapseListeners = new Set<(v: boolean) => void>();

export function setSidebarCollapsed(v: boolean) {
  globalCollapsed = v;
  if (typeof window !== "undefined") {
    localStorage.setItem(COLLAPSE_KEY, v ? "1" : "0");
  }
  collapseListeners.forEach((listener) => listener(v));
}

export function toggleSidebar() {
  setSidebarCollapsed(!globalCollapsed);
}

if (typeof window !== "undefined") {
  window.addEventListener("rsp:toggle-sidebar", () => {
    toggleSidebar();
  });
}

function useRole(): Role {
  const [role, setRole] = useState<Role>("Cashier");
  useEffect(() => { const u = getUser(); if (u) setRole(u.role); }, []);
  return role;
}

export function useCollapsed(): [boolean, (v: boolean) => void] {
  const [collapsed, set] = useState(globalCollapsed);

  useEffect(() => {
    collapseListeners.add(set);
    return () => {
      collapseListeners.delete(set);
    };
  }, []);

  return [collapsed, setSidebarCollapsed];
}

export function SidebarNav({ onNavigate, collapsed }: { onNavigate?: () => void; collapsed?: boolean }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const role = useRole();
  const features = useFeatures();
  const tenant = useTenant();
  const copy = TYPE_COPY[tenant.type];

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    sales_billing: true,
    inventory_medicines: true,
    purchases_suppliers: true,
    reports_accounts: true,
    administration: false,
  });

  const toggleGroup = (id: string) => {
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Keep active group open when navigating
  useEffect(() => {
    for (const grp of NAV_GROUPS) {
      if (grp.items.some((i) => i.to === path)) {
        setOpenGroups((prev) => ({ ...prev, [grp.id]: true }));
        break;
      }
    }
  }, [path]);

  const canDashboard = CAN[role]?.dashboard && features?.dashboard !== false;
  const canBilling = CAN[role]?.billing && features?.billing !== false;
  const isDashboardActive = path === "/dashboard";
  const isBillingActive = path === "/";
  const isReceptionActive = path === "/reception-desk";

  return (
    <TooltipProvider delayDuration={150}>
      <nav
        className={cn(
          "flex-1 overflow-y-auto space-y-1 py-3 text-slate-700 select-none",
          collapsed ? "px-2" : "px-3"
        )}
      >
        {/* 1. Dashboard */}
        {canDashboard && (
          <div className="mb-1.5">
            {collapsed ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Link
                    to="/dashboard"
                    onClick={onNavigate}
                    className={cn(
                      "flex items-center justify-center rounded-xl p-2.5 text-xs font-semibold select-none transition-all outline-none",
                      isDashboardActive
                        ? "bg-[#00A86B] text-white shadow-xs"
                        : "text-slate-700 hover:bg-slate-200/60 hover:text-slate-900"
                    )}
                  >
                    <LayoutDashboard className={cn("h-4 w-4 shrink-0", isDashboardActive ? "text-white" : "text-slate-600")} />
                  </Link>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={10} className="bg-slate-900 text-white font-medium text-xs">
                  Dashboard
                </TooltipContent>
              </Tooltip>
            ) : (
              <Link
                to="/dashboard"
                onClick={onNavigate}
                className={cn(
                  "flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold select-none transition-all outline-none",
                  isDashboardActive
                    ? "bg-[#00A86B] text-white shadow-xs"
                    : "text-slate-700 hover:bg-slate-200/60 hover:text-slate-900"
                )}
              >
                <LayoutDashboard className={cn("h-4 w-4 shrink-0", isDashboardActive ? "text-white" : "text-slate-600")} />
                <span className="truncate">Dashboard</span>
              </Link>
            )}
          </div>
        )}

        {/* 2. Billing / POS (Active item highlighted in green with rounded corners) */}
        {canBilling && (
          <div className="mb-2">
            {collapsed ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Link
                    to="/"
                    onClick={onNavigate}
                    className={cn(
                      "flex items-center justify-center rounded-xl p-2.5 text-xs font-semibold select-none transition-all outline-none",
                      isBillingActive
                        ? "bg-[#00A86B] text-white shadow-xs"
                        : "text-slate-700 hover:bg-slate-200/60 hover:text-slate-900"
                    )}
                  >
                    <Receipt className={cn("h-4 w-4 shrink-0", isBillingActive ? "text-white" : "text-slate-600")} />
                  </Link>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={10} className="bg-slate-900 text-white font-medium text-xs flex items-center gap-1.5">
                  <span>Billing / POS</span>
                  <span className="bg-emerald-500/20 text-emerald-300 px-1 rounded text-[10px] font-bold">F2</span>
                </TooltipContent>
              </Tooltip>
            ) : (
              <Link
                to="/"
                onClick={onNavigate}
                className={cn(
                  "flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold select-none transition-all outline-none",
                  isBillingActive
                    ? "bg-[#00A86B] text-white shadow-xs"
                    : "text-slate-700 hover:bg-slate-200/60 hover:text-slate-900"
                )}
              >
                <Receipt className={cn("h-4 w-4 shrink-0", isBillingActive ? "text-white" : "text-slate-600")} />
                <span className="truncate">Billing / POS</span>
                <span
                  className={cn(
                    "ml-auto rounded px-1.5 py-0.5 text-[10px] font-bold tracking-tight",
                    isBillingActive
                      ? "bg-white/20 text-white"
                      : "bg-emerald-600/10 text-emerald-700"
                  )}
                >
                  F2
                </span>
              </Link>
            )}
          </div>
        )}

        {/* 2b. Reception Desk (Immediately below Billing / POS) */}
        {canBilling && (
          <div className="mb-2">
            {collapsed ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Link
                    to="/reception-desk"
                    onClick={onNavigate}
                    className={cn(
                      "flex items-center justify-center rounded-xl p-2.5 text-xs font-semibold select-none transition-all outline-none",
                      isReceptionActive
                        ? "bg-[#00A86B] text-white shadow-xs"
                        : "text-slate-700 hover:bg-slate-200/60 hover:text-slate-900"
                    )}
                  >
                    <ClipboardList className={cn("h-4 w-4 shrink-0", isReceptionActive ? "text-white" : "text-slate-600")} />
                  </Link>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={10} className="bg-slate-900 text-white font-medium text-xs">
                  Reception Desk
                </TooltipContent>
              </Tooltip>
            ) : (
              <Link
                to="/reception-desk"
                onClick={onNavigate}
                className={cn(
                  "flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold select-none transition-all outline-none",
                  isReceptionActive
                    ? "bg-[#00A86B] text-white shadow-xs"
                    : "text-slate-700 hover:bg-slate-200/60 hover:text-slate-900"
                )}
              >
                <ClipboardList className={cn("h-4 w-4 shrink-0", isReceptionActive ? "text-white" : "text-slate-600")} />
                <span className="truncate">Reception Desk</span>
              </Link>
            )}
          </div>
        )}

        {/* 3. Expandable Groups */}
        {NAV_GROUPS.map((grp) => {
          const visibleItems = grp.items.filter(
            (i) => CAN[role]?.[i.cap] && (features as any)?.[i.feat] !== false
          );
          if (visibleItems.length === 0) return null;

          const isOpen = openGroups[grp.id] ?? false;
          const GrpIcon = grp.icon;

          if (collapsed) {
            return (
              <div key={grp.id} className="pt-2 border-t border-slate-200/60 first:border-t-0 space-y-1">
                {visibleItems.map((item) => {
                  const active = item.to ? path === item.to : false;
                  const Icon = item.icon;
                  const label = item.itemsLabel ? copy.items : item.label!;

                  return (
                    <Tooltip key={item.to}>
                      <TooltipTrigger asChild>
                        <Link
                          to={item.to!}
                          onClick={onNavigate}
                          className={cn(
                            "flex items-center justify-center rounded-lg p-2 text-xs font-medium transition-colors select-none outline-none",
                            active
                              ? "bg-[#00A86B] text-white shadow-xs font-semibold"
                              : "text-slate-700 hover:bg-slate-200/60 hover:text-slate-900"
                          )}
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                        </Link>
                      </TooltipTrigger>
                      <TooltipContent side="right" sideOffset={10} className="bg-slate-900 text-white font-medium text-xs">
                        {label}
                      </TooltipContent>
                    </Tooltip>
                  );
                })}
              </div>
            );
          }

          return (
            <div key={grp.id} className="space-y-0.5 pt-0.5">
              {/* Group Header Button */}
              <button
                type="button"
                onClick={() => toggleGroup(grp.id)}
                className="w-full flex items-center justify-between px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-200/50 rounded-lg select-none transition-colors cursor-pointer outline-none"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <div className={cn("grid place-items-center h-5.5 w-5.5 rounded-md text-[11px] shadow-2xs shrink-0", grp.badgeBg)}>
                    <GrpIcon className="h-3 w-3" />
                  </div>
                  <span className="truncate">{grp.title}</span>
                </div>
                {isOpen ? (
                  <ChevronUp className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                )}
              </button>

              {/* Collapsible Content */}
              {isOpen && (
                <div className="space-y-0.5 pl-3 border-l-2 border-slate-200/80 ml-3 py-0.5">
                  {visibleItems.map((item) => {
                    const active = item.to ? path === item.to : false;
                    const Icon = item.icon;
                    const label = item.itemsLabel ? copy.items : item.label!;

                    return (
                      <Link
                        key={item.to}
                        to={item.to!}
                        onClick={onNavigate}
                        title={label}
                        className={cn(
                          "flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium select-none transition-colors outline-none",
                          active
                            ? "bg-[#00A86B] text-white font-semibold shadow-2xs"
                            : "text-slate-600 hover:text-slate-900 hover:bg-slate-200/50"
                        )}
                      >
                        <Icon className={cn("h-3.5 w-3.5 shrink-0", active ? "text-white" : "text-slate-500")} />
                        <span className="truncate">{label}</span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>
    </TooltipProvider>
  );
}

export function AppSidebar() {
  const navigate = useNavigate();
  const [collapsed] = useCollapsed();

  return (
    <aside
      className={cn(
        "hidden lg:flex shrink-0 flex-col border-r border-slate-200 bg-[#F4F7FB] transition-all duration-200 select-none overflow-hidden",
        collapsed ? "w-16" : "w-60",
      )}
    >
      {/* Sidebar Navigation Items (redundant toggle button removed as it's now in AppHeader) */}
      <SidebarNav collapsed={collapsed} />

      {/* Logout at Bottom (Red icon & red text matching reference) */}
      <TooltipProvider delayDuration={150}>
        {collapsed ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => { logout(); navigate({ to: "/login" }); }}
                aria-label="Logout"
                className="flex items-center justify-center border-t border-slate-200 py-3 text-xs font-bold text-[#EF4444] hover:text-[#DC2626] hover:bg-red-50/80 transition-colors select-none cursor-pointer outline-none w-full"
              >
                <LogOut className="h-4 w-4 shrink-0 text-[#EF4444]" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={10} className="bg-red-950 text-red-200 font-semibold text-xs border border-red-800">
              Logout
            </TooltipContent>
          </Tooltip>
        ) : (
          <button
            type="button"
            onClick={() => { logout(); navigate({ to: "/login" }); }}
            className="flex items-center gap-2.5 border-t border-slate-200 py-3 px-4 text-xs font-bold text-[#EF4444] hover:text-[#DC2626] hover:bg-red-50/80 transition-colors select-none cursor-pointer outline-none w-full"
          >
            <LogOut className="h-4 w-4 shrink-0 text-[#EF4444]" />
            <span>Logout</span>
          </button>
        )}
      </TooltipProvider>
    </aside>
  );
}

export function SidebarBrand({ collapsed, onToggle }: { collapsed?: boolean; onToggle?: () => void }) {
  const tenant = useTenant();

  return (
    <div className={cn("flex items-center gap-2.5 h-14 border-b border-slate-200 bg-white", collapsed ? "justify-center px-0" : "px-3")}>
      <div className="h-9 w-9 overflow-hidden rounded-lg bg-white border border-slate-200 p-1 flex items-center justify-center shrink-0 shadow-2xs">
        <img
          src="/MEDIBILL.png"
          alt="RSP MediBill"
          className="h-full w-full object-contain"
        />
      </div>
      {!collapsed && (
        <div className="leading-tight min-w-0 flex-1">
          <div className="text-xs font-bold text-slate-900 truncate">
            RSP MediBill
          </div>
          <div className="text-[11px] text-slate-500 font-medium truncate">{tenant.name || "Shiva Medical"}</div>
        </div>
      )}
    </div>
  );
}
