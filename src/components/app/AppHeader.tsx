import { useEffect, useMemo, useState } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Calendar, Bell, UserCog, Settings2, Menu, AlertTriangle,
  PauseCircle, CalendarClock, ChevronDown, Lock, LogOut,
  LayoutGrid, Plus, Receipt, FileSpreadsheet, Camera, HelpCircle,
  Printer, Check, FileText, Store, Building2, User,
  PanelLeftClose, PanelLeftOpen, X
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover, PopoverContent, PopoverTrigger,
} from "@/components/ui/popover";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetTrigger, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { getUser, logout, updateStoredUser } from "@/lib/auth";
import { actions, useStore } from "@/lib/store";
import { TYPE_COPY, useFeatures, useTenant } from "@/lib/tenant";
import { toast } from "sonner";
import { SidebarNav, useCollapsed } from "./AppSidebar";
import { getRouteMeta } from "./MobileBottomNav";

export function AppHeader() {
  const [user, setUser] = useState<ReturnType<typeof getUser>>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [collapsed, setCollapsed] = useCollapsed();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  const tenant = useTenant();
  const copy = TYPE_COPY[tenant.type] ?? TYPE_COPY.Medical;
  const routeMeta = useMemo(() => getRouteMeta(pathname, copy.items), [pathname, copy.items]);
  const RouteIcon = routeMeta.icon;
  const medicines = useStore((s) => s.medicines);
  const employees = useStore((s) => s.employees);
  const held = useStore((s) => s.held);
  const printer = useStore((s) => s.printer);
  const features = useFeatures();

  useEffect(() => {
    const u = getUser();
    setUser(u);
  }, []);

  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  const notifications = useMemo(() => {
    const list: { type: "low" | "expiry" | "held"; title: string; sub: string }[] = [];
    if (features.lowStockAlerts) {
      medicines
        .filter((m) => m.stock < 15)
        .slice(0, 8)
        .forEach((m) =>
          list.push({
            type: "low",
            title: `Low stock • ${m.name}`,
            sub: `Only ${m.stock} left${m.batch ? ` • Batch ${m.batch}` : ""}`,
          })
        );
    }
    if (features.expiryTracking) {
      const now = new Date();
      medicines.forEach((m) => {
        if (!m.expiry) return;
        const [y, mo] = m.expiry.split("-").map(Number);
        if (!y) return;
        const exp = new Date(y, (mo || 1) - 1, 1);
        const days = Math.floor((exp.getTime() - now.getTime()) / 86400000);
        if (days <= 90 && days >= -30) {
          list.push({
            type: "expiry",
            title: `Expiring • ${m.name}`,
            sub: `Exp ${m.expiry} • Batch ${m.batch}`,
          });
        }
      });
    }
    held.forEach((h) =>
      list.push({
        type: "held",
        title: `Hold bill ${h.id}`,
        sub: `${h.customerName || "Walk-in"} • ${h.items.length} items`,
      })
    );
    return list.slice(0, 15);
  }, [medicines, held, features]);

  const initials = (user?.name ?? "N")
    .split(" ")
    .map((s) => s[0])
    .slice(0, 1)
    .join("") || "N";

  // Formatted date string (e.g. Sun, 25 Oct 2026)
  const formattedDate = useMemo(() => {
    try {
      const now = new Date();
      return now.toLocaleDateString("en-GB", {
        weekday: "short",
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    } catch {
      return "Sun, 25 Oct 2026";
    }
  }, []);

  const handlePasswordChange = () => {
    if (!newPassword || newPassword.length < 4) {
      toast.error("Password must be at least 4 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("Passwords do not match.");
      return;
    }

    if (user?.id) {
      const emp = employees.find((e) => e.id === user.id);
      if (emp) {
        actions.updateEmployee(emp.id, { password: newPassword });
      }
    }
    toast.success("Password changed successfully");
    setPasswordOpen(false);
    setNewPassword("");
    setConfirmPassword("");
  };

  return (
    <>
      <header className="h-13 lg:h-14 shrink-0 border-b border-[#082240] lg:border-slate-200 bg-[#0B2C52] lg:bg-white text-white lg:text-slate-800 flex items-center justify-between px-2.5 sm:px-3 md:px-4 select-none z-20">
        {/* Left Area: Mobile Hamburger Drawer + Brand (Mobile Navy) OR Collapse + Store Name (Desktop White) */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          {/* Desktop Sidebar Collapse/Expand Toggle */}
          <button
            type="button"
            onClick={() => setCollapsed(!collapsed)}
            title={collapsed ? "Expand sidebar (Ctrl+B)" : "Collapse sidebar (Ctrl+B)"}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="hidden lg:flex items-center justify-center h-9 w-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 hover:text-slate-900 text-slate-600 transition-colors shadow-2xs cursor-pointer outline-none"
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>

          {/* Mobile Menu Drawer */}
          <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
            <SheetTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Open navigation menu"
                className="lg:hidden h-9 w-9 text-white hover:bg-white/10 hover:text-white shrink-0"
              >
                <Menu className="h-5 w-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="p-0 w-72 max-w-[85vw] flex flex-col bg-[#F4F7FB] [&>button:first-child]:hidden">
              <SheetHeader className="sr-only">
                <SheetTitle>Navigation Menu</SheetTitle>
              </SheetHeader>
              <div className="px-3 py-3 border-b border-[#082240] bg-[#0B2C52] text-white flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="h-8 w-8 rounded-full bg-white p-1 flex items-center justify-center shrink-0">
                    <img src="/rspmedibill-logo.jpeg" alt="RSP MediBill" className="h-full w-full object-contain rounded-full" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-sm leading-tight truncate">RSP MediBill®</div>
                    <div className="text-[10.5px] text-slate-300 truncate">{tenant.name || user?.store || "Pharmacy"}</div>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => setMobileNavOpen(false)}
                  aria-label="Close navigation menu"
                  className="h-8 w-8 rounded-lg text-white/80 hover:text-white hover:bg-white/10 shrink-0"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <SidebarNav onNavigate={() => setMobileNavOpen(false)} />
              <div className="border-t border-slate-200 bg-white p-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false);
                    logout();
                    navigate({ to: "/login" });
                  }}
                  className="flex items-center gap-2.5 rounded-lg py-2.5 px-3 text-xs font-bold text-[#EF4444] hover:bg-red-50 transition-colors cursor-pointer outline-none w-full"
                >
                  <LogOut className="h-4 w-4 shrink-0" />
                  <span>Logout</span>
                </button>
              </div>
            </SheetContent>
          </Sheet>

          {/* Mobile Brand Mark on Navy Header */}
          <div className="flex lg:hidden items-center gap-2 min-w-0">
            <div className="h-8 w-8 rounded-full bg-white p-0.5 flex items-center justify-center shrink-0 shadow-xs">
              <img
                src="/rspmedibill-logo.jpeg"
                alt="RSP MediBill"
                className="h-full w-full object-contain rounded-full"
              />
            </div>
            <div className="leading-tight min-w-0">
              <div className="text-[13.5px] font-bold text-white tracking-tight truncate">
                RSP MediBill®
              </div>
              <div className="text-[9.5px] text-slate-200/85 truncate">
                Developed by RSP Softwares
              </div>
            </div>
          </div>

          {/* Desktop Logo & Shop Branding */}
          <div className="hidden lg:flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-lg bg-white border border-slate-200 p-1 flex items-center justify-center shrink-0 shadow-2xs">
              <img
                src="/rspmedibill-logo.jpeg"
                alt="RSP MediBill"
                className="h-full w-full object-contain"
              />
            </div>
            <div className="leading-tight">
              <div className="text-[15px] font-bold text-slate-900 tracking-tight flex items-center gap-1.5">
                <Store className="h-3 w-3 text-emerald-600 shrink-0" />
                <span className="text-slate-700">{tenant.name || user?.store || "Shiva Medical"}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Area: Date Picker, Notifications, Quick Actions, Profile */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {/* Date Selector Pill (Desktop) */}
          <button
            type="button"
            className="hidden lg:flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 shadow-2xs transition-colors cursor-pointer"
          >
            <Calendar className="h-3.5 w-3.5 text-slate-500" />
            <span>{formattedDate}</span>
            <ChevronDown className="h-3 w-3 text-slate-400 ml-0.5" />
          </button>

          {/* Notification Popover (Low Stock, Expiry, Hold Bills) */}
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="relative h-8.5 w-8.5 rounded-lg border border-white/15 lg:border-slate-200 bg-white/10 lg:bg-white hover:bg-white/20 lg:hover:bg-slate-50 flex items-center justify-center text-white lg:text-slate-600 shadow-2xs transition-colors cursor-pointer"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {notifications.length > 0 && (
                  <span className="absolute -top-1 -right-1 h-4 min-w-4 px-1 rounded-full bg-rose-600 text-white font-bold text-[9px] flex items-center justify-center shadow-xs">
                    {notifications.length > 9 ? "9+" : notifications.length}
                  </span>
                )}
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-[calc(100vw-1rem)] sm:w-80 p-0 shadow-lg bg-white border-slate-200">
              <div className="p-3 border-b border-slate-100 flex items-center justify-between bg-slate-50">
                <span className="font-semibold text-xs text-slate-900">Notifications</span>
                <Badge variant="secondary" className="text-[10px] font-mono px-1.5 py-0">
                  {notifications.length} alerts
                </Badge>
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                {notifications.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    No active notifications
                  </div>
                ) : (
                  notifications.map((n, idx) => (
                    <div key={idx} className="p-2.5 hover:bg-slate-50 flex items-start gap-2.5 text-xs transition-colors">
                      {n.type === "low" && <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />}
                      {n.type === "expiry" && <CalendarClock className="h-4 w-4 text-rose-500 shrink-0 mt-0.5" />}
                      {n.type === "held" && <PauseCircle className="h-4 w-4 text-blue-500 shrink-0 mt-0.5" />}
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-slate-800 truncate">{n.title}</div>
                        <div className="text-[11px] text-slate-500">{n.sub}</div>
                      </div>
                    </div>
                  ))
                )}
              </div>
              <div className="p-2 border-t border-slate-100 bg-slate-50 flex gap-2">
                <Button size="sm" variant="outline" className="flex-1 h-7 text-xs" onClick={() => navigate({ to: "/inventory" })}>
                  Inventory
                </Button>
                <Button size="sm" variant="outline" className="flex-1 h-7 text-xs" onClick={() => navigate({ to: "/" })}>
                  Billing
                </Button>
              </div>
            </PopoverContent>
          </Popover>

          {/* Quick Actions Dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="hidden md:flex items-center gap-1.5 h-8.5 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 shadow-2xs transition-colors cursor-pointer"
              >
                <LayoutGrid className="h-3.5 w-3.5 text-slate-500" />
                <span>Quick Actions</span>
                <ChevronDown className="h-3 w-3 text-slate-400" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56 text-xs bg-white border-slate-200 shadow-md">
              <DropdownMenuLabel className="text-[10px] text-slate-400 uppercase font-semibold">Shortcuts</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => navigate({ to: "/" })} className="cursor-pointer">
                <Receipt className="h-3.5 w-3.5 mr-2 text-emerald-600" /> New Bill (F2)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate({ to: "/medicines" })} className="cursor-pointer">
                <Plus className="h-3.5 w-3.5 mr-2 text-blue-600" /> Add Medicine
              </DropdownMenuItem>
              <DropdownMenuItem
                className="cursor-pointer"
                onClick={() => {
                  navigate({ to: "/medicines" });
                  setTimeout(() => window.dispatchEvent(new CustomEvent("rsp:open-import", { detail: { tab: "excel" } })), 100);
                }}
              >
                <FileSpreadsheet className="h-3.5 w-3.5 mr-2 text-teal-600" /> Import Excel
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-[10px] text-slate-400 uppercase font-semibold flex items-center justify-between">
                <span>Receipt Paper Size</span>
                <Badge variant="outline" className="text-[9px] font-mono px-1.5 py-0 uppercase bg-emerald-50 text-emerald-700 border-emerald-200">
                  {printer.paperSize || "80mm"}
                </Badge>
              </DropdownMenuLabel>
              <DropdownMenuItem
                className="flex items-center justify-between cursor-pointer"
                onClick={() => {
                  actions.updatePrinter({ paperSize: "80mm" });
                  toast.success("Receipt paper changed to 80mm thermal");
                }}
              >
                <div className="flex items-center">
                  <Printer className="h-3.5 w-3.5 mr-2 text-emerald-600" /> 80mm Thermal (Standard)
                </div>
                {printer.paperSize === "80mm" && <Check className="h-3.5 w-3.5 text-emerald-600 font-bold" />}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="flex items-center justify-between cursor-pointer"
                onClick={() => {
                  actions.updatePrinter({ paperSize: "58mm" });
                  toast.success("Receipt paper changed to 58mm thermal");
                }}
              >
                <div className="flex items-center">
                  <Printer className="h-3.5 w-3.5 mr-2 text-slate-600" /> 58mm Thermal (Mini)
                </div>
                {printer.paperSize === "58mm" && <Check className="h-3.5 w-3.5 text-emerald-600 font-bold" />}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* User Profile Dropdown (Avatar + Name + Role) */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex items-center gap-2 p-0.5 lg:pl-1 lg:pr-2 lg:py-1 rounded-full lg:rounded-lg hover:bg-white/10 lg:hover:bg-slate-50 transition-colors cursor-pointer outline-none border border-transparent lg:hover:border-slate-200"
              >
                <div className="h-8 w-8 lg:h-7 lg:w-7 rounded-full bg-[#1D4ED8] ring-2 ring-white/35 lg:ring-0 text-white flex items-center justify-center font-bold text-xs shadow-xs">
                  {initials}
                </div>
                <div className="text-left hidden lg:block leading-tight">
                  <div className="text-xs font-semibold text-slate-800 truncate max-w-[110px]">
                    {user?.name || "Nagabhusan"}
                  </div>
                  <div className="text-[10px] font-bold text-slate-400 uppercase tracking-tight">
                    {user?.role || "ADMIN"}
                  </div>
                </div>
                <ChevronDown className="hidden lg:block h-3 w-3 text-slate-400" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52 text-xs bg-white border-slate-200 shadow-md">
              <DropdownMenuLabel className="font-normal p-2.5">
                <div className="font-semibold text-slate-800">{user?.name || "Staff Member"}</div>
                <div className="text-[11px] text-slate-500">{user?.phone} • {user?.role || "Admin"}</div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="cursor-pointer" onClick={() => setPasswordOpen(true)}>
                <Lock className="h-3.5 w-3.5 mr-2 text-slate-500" /> Change Password
              </DropdownMenuItem>
              <DropdownMenuItem className="cursor-pointer" onClick={() => navigate({ to: "/settings" })}>
                <Settings2 className="h-3.5 w-3.5 mr-2 text-slate-500" /> Settings
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="cursor-pointer text-rose-600 focus:text-rose-600 focus:bg-rose-50"
                onClick={() => {
                  logout();
                  navigate({ to: "/login" });
                }}
              >
                <LogOut className="h-3.5 w-3.5 mr-2" /> Logout
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {/* Mobile Sub-Header Context Strip: Shop Name + Active Page Title + Date Pill */}
      <div className="lg:hidden shrink-0 bg-white border-b border-slate-200 px-3 py-1.5 flex items-center justify-between gap-2 select-none z-10">
        <div className="flex items-center gap-2 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-white border border-slate-200 p-0.5 flex items-center justify-center shrink-0 shadow-2xs">
            <img
              src="/rspmedibill-logo.jpeg"
              alt="Shop"
              className="h-full w-full object-contain"
            />
          </div>
          <div className="min-w-0 leading-tight">
            <div className="flex items-center gap-1 text-[13px] font-bold text-slate-900 truncate">
              <Store className="h-3 w-3 text-emerald-600 shrink-0" />
              <span className="truncate">{tenant.name || user?.store || "Shiva Medical"}</span>
            </div>
            <div className="flex items-center gap-1 text-[11px] font-medium text-slate-600 truncate">
              <RouteIcon className="h-3 w-3 text-slate-500 shrink-0" />
              <span className="truncate">{routeMeta.title}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 shrink-0">
          <Calendar className="h-3 w-3 text-slate-500 shrink-0" />
          <span className="whitespace-nowrap">{formattedDate}</span>
        </div>
      </div>

      {/* Change Password Dialog */}
      <Dialog open={passwordOpen} onOpenChange={setPasswordOpen}>
        <DialogContent className="sm:max-w-md bg-white text-slate-800">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900">Change Password</DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Update the login password for your employee account.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1">
              <Label className="text-xs">New Password</Label>
              <Input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimum 4 characters"
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Confirm Password</Label>
              <Input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="h-9 text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setPasswordOpen(false)}>Cancel</Button>
            <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700 text-white" onClick={handlePasswordChange}>
              Update Password
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
