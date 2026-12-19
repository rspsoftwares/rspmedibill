import React from "react";
import {
  LayoutDashboard,
  Building2,
  Users2,
  Clock,
  Wrench,
  CreditCard,
  Percent,
  Banknote,
  MapPin,
  Tag,
  Sliders,
  FileText,
  Bell,
  BarChart3,
  ShieldCheck,
  Settings,
  ChevronLeft,
  ChevronRight,
  LogOut,
  KeyRound,
  Sparkles,
  Box,
  Factory,
  FlaskConical,
  Scale,
  Search,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";

export type AdminTabKey =
  | "dashboard"
  | "clients"
  | "leads"
  | "partners"
  | "password_resets"
  | "demos"
  | "installations"
  | "subscriptions"
  | "commissions"
  | "withdrawals"
  | "locations"
  | "plans"
  | "settings"
  | "terms"
  | "notifications"
  | "reports"
  | "audit"
  | "admin_settings"
  | "medicine_catalogue"
  | "medicine_search"
  | "company_master"
  | "medicine_types"
  | "dosage_forms"
  | "strength_units";

interface AdminSidebarProps {
  currentTab: AdminTabKey;
  onSelectTab: (tab: AdminTabKey) => void;
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  onSignOut: () => void;
  isMobile?: boolean;
  onCloseMobile?: () => void;
  counts?: {
    clients?: number;
    partners?: number;
    leads?: number;
    newLeads?: number;
    pendingResets?: number;
    pendingDemos?: number;
    pendingWithdrawals?: number;
    pendingCommissions?: number;
    notifications?: number;
  };
}

export function AdminSidebar({
  currentTab,
  onSelectTab,
  isOpen,
  setIsOpen,
  onSignOut,
  isMobile = false,
  onCloseMobile,
  counts = {},
}: AdminSidebarProps) {
  const navSections = [
    {
      group: "OVERVIEW",
      items: [
        { id: "dashboard" as AdminTabKey, label: "Dashboard", icon: LayoutDashboard },
      ],
    },
    {
      group: "CLIENT MANAGEMENT",
      items: [
        { id: "clients" as AdminTabKey, label: "Clients (Shops)", icon: Building2, badge: counts.clients },
        {
          id: "demos" as AdminTabKey,
          label: "Demo Requests",
          icon: Clock,
          badge: counts.pendingDemos,
          badgeColor: "bg-[#EF4444] text-white",
        },
        { id: "installations" as AdminTabKey, label: "Installations (1-5)", icon: Wrench },
        { id: "subscriptions" as AdminTabKey, label: "Subscriptions & Pay", icon: CreditCard },
      ],
    },
    {
      group: "PARTNER MANAGEMENT",
      items: [
        { id: "partners" as AdminTabKey, label: "Referral Partners", icon: Users2, badge: counts.partners },
        {
          id: "leads" as AdminTabKey,
          label: "Partner Leads",
          icon: Sparkles,
          badge: counts.newLeads,
          badgeColor: "bg-[#08A66A] text-white",
        },
        {
          id: "password_resets" as AdminTabKey,
          label: "Password Resets",
          icon: KeyRound,
          badge: counts.pendingResets,
          badgeColor: "bg-amber-500 text-white",
        },
        {
          id: "commissions" as AdminTabKey,
          label: "Referral Commissions",
          icon: Percent,
          badge: counts.pendingCommissions,
          badgeColor: "bg-[#08A66A] text-white",
        },
        {
          id: "withdrawals" as AdminTabKey,
          label: "Withdrawal Requests",
          icon: Banknote,
          badge: counts.pendingWithdrawals,
          badgeColor: "bg-slate-700 text-slate-200",
        },
        { id: "locations" as AdminTabKey, label: "Working Locations", icon: MapPin },
      ],
    },
    {
      group: "CATALOG & MASTER DATA",
      items: [
        { id: "medicine_catalogue" as AdminTabKey, label: "Medicine Catalogue", icon: Box },
        { id: "medicine_search" as AdminTabKey, label: "Medicine Search Engine", icon: Search },
        { id: "company_master" as AdminTabKey, label: "Company Master", icon: Factory },
        { id: "medicine_types" as AdminTabKey, label: "Medicine Types", icon: FileText },
        { id: "dosage_forms" as AdminTabKey, label: "Dosage Forms", icon: FlaskConical },
        { id: "strength_units" as AdminTabKey, label: "Strength Units", icon: Scale },
      ],
    },
    {
      group: "ANALYTICS",
      items: [
        { id: "reports" as AdminTabKey, label: "Reports & Analytics", icon: BarChart3 },
      ],
    },
    {
      group: "SYSTEM ADMIN",
      items: [
        { id: "plans" as AdminTabKey, label: "Plans & Pricing", icon: Tag },
        { id: "settings" as AdminTabKey, label: "Referral Settings", icon: Sliders },
        { id: "terms" as AdminTabKey, label: "Terms & Conditions", icon: FileText },
        {
          id: "notifications" as AdminTabKey,
          label: "Notifications",
          icon: Bell,
          badge: counts.notifications,
          badgeColor: "bg-[#EF4444] text-white",
        },
        { id: "audit" as AdminTabKey, label: "Audit Logs", icon: ShieldCheck },
        { id: "admin_settings" as AdminTabKey, label: "Admin Settings", icon: Settings },
      ],
    },
  ];

  return (
    <aside
      className={`${
        isMobile
          ? "h-full w-full flex flex-col bg-white text-slate-800 select-none shadow-2xl border-r border-slate-200"
          : `fixed inset-y-0 left-0 z-40 flex flex-col bg-white text-slate-800 transition-all duration-300 select-none shadow-sm border-r border-slate-200 ${
              isOpen ? "w-64" : "w-20"
            }`
      }`}
    >
      {/* ── Fixed Brand Header ────────────────────────────────────────────── */}
      <div className="h-16 shrink-0 flex items-center justify-between px-4 border-b border-slate-200 bg-white">
        <div className="flex items-center gap-3 overflow-hidden">
          <div className="h-9 w-9 shrink-0 overflow-hidden rounded-xl bg-white p-1 shadow-xs border border-slate-200">
            <img
              src="/rspmedibill-logo.jpeg"
              alt="RSP MediBill"
              className="h-full w-full object-contain"
            />
          </div>
          {(isOpen || isMobile) && (
            <div className="leading-tight truncate">
              <span className="font-extrabold text-sm tracking-tight text-slate-900 block truncate">
                RSP MediBill
              </span>
              <span className="text-[10px] font-semibold text-[#00A86B] block truncate">
                Super Admin Portal
              </span>
            </div>
          )}
        </div>

        {isMobile ? (
          <button
            onClick={onCloseMobile}
            className="text-slate-400 hover:text-slate-700 p-1.5 rounded-md hover:bg-slate-100 transition-colors"
            title="Close Menu"
          >
            <X className="h-5 w-5" />
          </button>
        ) : (
          isOpen && (
            <button
              onClick={() => setIsOpen(false)}
              className="text-slate-400 hover:text-slate-700 p-1 rounded-md hover:bg-slate-100 transition-colors"
              title="Collapse Sidebar"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )
        )}
      </div>

      {/* ── Independently Scrollable Navigation Menu ──────────────────────── */}
      <div className="flex-1 overflow-y-auto py-3 px-3 space-y-5 scrollbar-thin scrollbar-thumb-slate-200">
        {!isOpen && !isMobile && (
          <div className="flex justify-center pb-2">
            <button
              onClick={() => setIsOpen(true)}
              className="text-slate-400 hover:text-slate-700 p-1 rounded-md hover:bg-slate-100 transition-colors"
              title="Expand Sidebar"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}

        {navSections.map((sec, idx) => (
          <div key={idx} className="space-y-1">
            {isOpen || isMobile ? (
              <div className="px-3 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {sec.group}
              </div>
            ) : (
              <div className="h-px bg-slate-200 my-2 mx-1" />
            )}

            <div className="space-y-0.5">
              {sec.items.map((item) => {
                const Icon = item.icon;
                const active = currentTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      onSelectTab(item.id);
                      if (isMobile && onCloseMobile) {
                        onCloseMobile();
                      }
                    }}
                    className={`group w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium transition-all duration-150 ${
                      active
                        ? "bg-[#00A86B]/10 text-[#00A86B] font-semibold border-l-2 border-[#00A86B] shadow-2xs"
                        : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                    } ${!isOpen && !isMobile ? "justify-center px-0 py-2.5" : ""}`}
                    title={!isOpen && !isMobile ? item.label : undefined}
                  >
                    <Icon className={`h-4 w-4 shrink-0 transition-colors ${active ? "text-[#00A86B]" : "text-slate-400 group-hover:text-slate-600"}`} />
                    {(isOpen || isMobile) && <span className="truncate flex-1 text-left">{item.label}</span>}
                    {(isOpen || isMobile) && item.badge !== undefined && (
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                          item.badgeColor || (active ? "bg-[#00A86B] text-white" : "bg-slate-100 text-slate-600")
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* ── Fixed Footer Profile / Logout ──────────────────────────────────── */}
      <div className="p-3 border-t border-slate-200 bg-slate-50/70 shrink-0">
        <button
          onClick={() => {
            onSignOut();
            if (isMobile && onCloseMobile) onCloseMobile();
          }}
          className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:text-rose-600 hover:bg-rose-50 transition-colors ${
            !isOpen && !isMobile ? "justify-center px-0" : ""
          }`}
          title="Sign Out"
        >
          <LogOut className="h-4 w-4 shrink-0" />
          {(isOpen || isMobile) && <span>Sign Out</span>}
        </button>
      </div>
    </aside>
  );
}
