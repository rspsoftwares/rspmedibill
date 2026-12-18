import { useEffect, useState } from "react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  LayoutDashboard,
  Receipt,
  ShoppingCart,
  PackageSearch,
  LayoutGrid,
  LogOut,
  ExternalLink,
  X,
} from "lucide-react";
import { CAN, getUser, logout, type Role } from "@/lib/auth";
import { TYPE_COPY, useFeatures, useTenant } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { NAV_GROUPS, ALL_NAV } from "./AppSidebar";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";

export function getRouteMeta(pathname: string, itemsLabel = "Medicines") {
  if (pathname === "/live-order") {
    return { title: "Live Order", icon: ExternalLink };
  }
  const match = ALL_NAV.find((item) => item.to === pathname);
  if (match) {
    const useItemsLabel = "itemsLabel" in match && Boolean(match.itemsLabel);
    return {
      title: useItemsLabel ? itemsLabel : match.label || "RSP MediBill",
      icon: match.icon,
    };
  }
  return { title: "RSP MediBill", icon: Receipt };
}

type PrimaryTab = {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  cap: keyof (typeof CAN)["Admin"];
  feat: string;
};

const PRIMARY_TABS: PrimaryTab[] = [
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard, cap: "dashboard", feat: "dashboard" },
  { to: "/", label: "Billing / POS", icon: Receipt, cap: "billing", feat: "billing" },
  { to: "/sales", label: "Sales", icon: ShoppingCart, cap: "sales", feat: "sales" },
  { to: "/inventory", label: "Inventory", icon: PackageSearch, cap: "inventory", feat: "inventory" },
];

export function MobileBottomNav() {
  const [moreOpen, setMoreOpen] = useState(false);
  const [role, setRole] = useState<Role>("Cashier");
  const navigate = useNavigate();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const features = useFeatures();
  const tenant = useTenant();
  const copy = TYPE_COPY[tenant.type] ?? TYPE_COPY.Medical;

  useEffect(() => {
    setRole(getUser()?.role ?? "Cashier");
  }, []);

  // Close drawer automatically whenever route changes
  useEffect(() => {
    setMoreOpen(false);
  }, [path]);

  const visibleTabs = PRIMARY_TABS.filter(
    (tab) => CAN[role]?.[tab.cap] && (features as any)?.[tab.feat] !== false,
  );
  const primaryPaths = new Set(visibleTabs.map((t) => t.to));
  const isMoreActive = !primaryPaths.has(path) && path !== "/login";

  return (
    <>
      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 shadow-[0_-2px_10px_rgba(15,23,42,0.08)] px-1.5 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]"
      >
        <div className="flex items-stretch justify-around gap-1 max-w-lg mx-auto">
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const active = path === tab.to;
            return (
              <Link
                key={tab.to}
                to={tab.to}
                className={cn(
                  "flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-xl text-[10.5px] font-medium transition-all select-none",
                  active
                    ? "bg-[#00A86B] text-white font-semibold shadow-xs"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/80",
                )}
              >
                <Icon className={cn("h-4 w-4 shrink-0", active ? "text-white" : "text-slate-600")} />
                <span className="truncate max-w-full leading-tight">{tab.label}</span>
              </Link>
            );
          })}

          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-expanded={moreOpen}
            aria-label="More navigation options"
            className={cn(
              "flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-xl text-[10.5px] font-medium transition-all select-none cursor-pointer",
              isMoreActive || moreOpen
                ? "bg-[#00A86B] text-white font-semibold shadow-xs"
                : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/80",
            )}
          >
            <LayoutGrid className={cn("h-4 w-4 shrink-0", isMoreActive || moreOpen ? "text-white" : "text-slate-600")} />
            <span className="truncate max-w-full leading-tight">More</span>
          </button>
        </div>
      </nav>

      {/* Bottom Sheet Drawer for Remaining Navigation Options */}
      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent
          side="bottom"
          className="lg:hidden p-0 max-h-[82dvh] rounded-t-2xl flex flex-col bg-[#F4F7FB] border-t border-slate-200 [&>button:first-child]:hidden"
        >
          <SheetHeader className="px-4 py-3 border-b border-slate-200 bg-white rounded-t-2xl flex-row items-center justify-between space-y-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="h-7 w-7 rounded-lg bg-[#0B2C52] text-white flex items-center justify-center shrink-0">
                <LayoutGrid className="h-3.5 w-3.5" />
              </div>
              <div className="text-left min-w-0">
                <SheetTitle className="text-sm font-bold text-slate-900 truncate">All Modules</SheetTitle>
                <p className="text-[11px] text-slate-500 truncate">{tenant.name || "Pharmacy"}</p>
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setMoreOpen(false)}
              aria-label="Close navigation sheet"
              className="h-8 w-8 rounded-full text-slate-500 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </Button>
          </SheetHeader>

          <div className="flex-1 overflow-y-auto p-3 space-y-4">
            {NAV_GROUPS.map((group) => {
              const items = group.items.filter(
                (item) => item.to && CAN[role]?.[item.cap] && (features as any)?.[item.feat] !== false,
              );
              if (items.length === 0) return null;
              const GrpIcon = group.icon;

              return (
                <div key={group.id} className="space-y-2">
                  <div className="flex items-center gap-2 px-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    <span className={cn("h-4 w-4 rounded flex items-center justify-center", group.badgeBg)}>
                      <GrpIcon className="h-2.5 w-2.5" />
                    </span>
                    <span>{group.title}</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {items.map((item) => {
                      const Icon = item.icon;
                      const label = item.itemsLabel ? copy.items : item.label!;
                      const active = path === item.to;
                      return (
                        <Link
                          key={item.to}
                          to={item.to!}
                          onClick={() => setMoreOpen(false)}
                          className={cn(
                            "flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-xs font-medium transition-all",
                            active
                              ? "bg-[#00A86B] border-[#00A86B] text-white font-semibold shadow-xs"
                              : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50 active:scale-[0.98]",
                          )}
                        >
                          <Icon className={cn("h-4 w-4 shrink-0", active ? "text-white" : "text-slate-500")} />
                          <span className="truncate">{label}</span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            {/* Live Order & Quick Exit */}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  navigate({ to: "/live-order" });
                }}
                className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <ExternalLink className="h-4 w-4 text-sky-600 shrink-0" />
                <span>Live Order</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  logout();
                  navigate({ to: "/login" });
                }}
                className="flex items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-bold text-rose-600 hover:bg-rose-100"
              >
                <LogOut className="h-4 w-4 shrink-0" />
                <span>Logout</span>
              </button>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
