import React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Menu,
  Search,
  Bell,
  ChevronDown,
  LogOut,
  ShieldCheck,
  ExternalLink,
  Settings,
} from "lucide-react";

interface AdminHeaderProps {
  sidebarOpen: boolean;
  setSidebarOpen: (v: boolean | ((prev: boolean) => boolean)) => void;
  onSignOut: () => void;
  unreadCount?: number;
  onToggleMobileMenu?: () => void;
}

export function AdminHeader({
  sidebarOpen,
  setSidebarOpen,
  onSignOut,
  unreadCount = 2,
  onToggleMobileMenu,
}: AdminHeaderProps) {
  const handleToggle = () => {
    if (typeof window !== "undefined" && window.innerWidth < 1024 && onToggleMobileMenu) {
      onToggleMobileMenu();
    } else {
      setSidebarOpen((prev) => !prev);
    }
  };

  return (
    <header className="sticky top-0 z-30 h-16 w-full min-w-0 bg-white border-b border-slate-200/90 px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-2 shadow-2xs select-none">
      {/* ── Left: Toggle & Global Search ──────────────────────────────────── */}
      <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0 max-w-md">
        <Button
          variant="ghost"
          size="icon"
          onClick={handleToggle}
          className="text-slate-600 hover:text-slate-900 shrink-0"
          title="Toggle Navigation Menu"
        >
          <Menu className="h-5 w-5" />
        </Button>

        {/* Global Search Bar with Ctrl+K shortcut */}
        <div className="relative w-full hidden sm:block">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            placeholder="Search shops, partners, installations..."
            className="pl-9 pr-14 text-xs h-9 bg-slate-50 border-slate-200/90 rounded-lg focus:bg-white focus:border-[#1677D2]"
          />
          <span className="absolute right-2.5 top-2 text-[10px] font-semibold text-slate-400 bg-white border border-slate-200 px-1.5 py-0.5 rounded-sm shadow-2xs">
            Ctrl + K
          </span>
        </div>
      </div>

      {/* ── Right: Partner portal link, Notifications & Admin Avatar ───────── */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        <a
          href="/partner"
          target="_blank"
          rel="noreferrer"
          className="hidden md:inline-flex items-center gap-1.5 text-xs font-semibold text-[#1677D2] bg-blue-50 hover:bg-blue-100 px-2.5 py-1.5 rounded-lg transition-colors border border-blue-200/60"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          Partner Portal
        </a>

        {/* Notifications Bell */}
        <Button
          variant="ghost"
          size="icon"
          className="relative text-slate-600 hover:text-slate-900 rounded-full h-9 w-9"
          title="Notifications"
        >
          <Bell className="h-4.5 w-4.5" />
          {unreadCount > 0 && (
            <span className="absolute top-1 right-1 h-4 min-w-4 px-1 rounded-full bg-[#EF4444] text-[10px] font-bold text-white flex items-center justify-center ring-2 ring-white">
              {unreadCount}
            </span>
          )}
        </Button>

        <div className="h-6 w-px bg-slate-200 mx-1 hidden sm:block" />

        {/* Administrator Profile Dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="flex items-center gap-2.5 p-1 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer text-left focus:outline-none">
              <div className="h-9 w-9 rounded-full bg-[#1677D2] text-white font-bold flex items-center justify-center text-sm shadow-2xs">
                A
              </div>
              <div className="hidden lg:flex flex-col leading-tight">
                <span className="text-xs font-bold text-[#0B2545]">Administrator</span>
                <span className="text-[10px] text-slate-500 font-medium">Super Admin</span>
              </div>
              <ChevronDown className="h-3.5 w-3.5 text-slate-400 hidden lg:block" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56 text-xs shadow-lg border-slate-200">
            <DropdownMenuLabel className="font-semibold text-slate-800">
              RSP MediBill Admin
              <p className="text-[10px] font-normal text-slate-500">Master Business Console</p>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <a href="/partner" target="_blank" className="flex items-center gap-2 cursor-pointer">
                <ExternalLink className="h-3.5 w-3.5 text-blue-600" />
                <span>Open Partner Portal</span>
              </a>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <a href="/superadmin" className="flex items-center gap-2 cursor-pointer">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                <span>Security &amp; Audit Logs</span>
              </a>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={onSignOut}
              className="text-rose-600 focus:text-rose-700 focus:bg-rose-50 flex items-center gap-2 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out of Console</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
