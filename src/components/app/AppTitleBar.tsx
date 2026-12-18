import { useState, useEffect } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Minus, Square, Copy, X, Receipt, RefreshCw, Terminal, LogOut,
  Printer, Search, Pill, Truck, ZoomIn, ZoomOut, Maximize2, FileText,
  HelpCircle, ExternalLink, ShieldCheck, Info
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

import { cn } from "@/lib/utils";
import type { ElectronAPI } from "@/types/electron";

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export function AppTitleBar() {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [isMaximized, setIsMaximized] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const isElectron = typeof window !== "undefined" && Boolean(window.electronAPI?.isElectron);

  useEffect(() => {
    if (!isElectron || !window.electronAPI) return;

    window.electronAPI.isMaximized().then(setIsMaximized).catch(() => { });

    window.electronAPI.onMaximizeChange((max) => {
      setIsMaximized(max);
    });
  }, [isElectron]);

  const handleDoubleClick = () => {
    if (isElectron && window.electronAPI) {
      window.electronAPI.maximizeWindow();
    }
  };

  const handleNewBill = () => {
    navigate({ to: "/" });
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent("rsp:shortcut-f2"));
      const el = document.getElementById("medicine-search-input") as HTMLInputElement | null;
      if (el) el.focus();
    }, 60);
  };

  const handleSearchMedicines = () => {
    navigate({ to: "/" });
    setTimeout(() => {
      const el = document.getElementById("medicine-search-input") as HTMLInputElement | null;
      if (el) {
        el.focus();
        el.select();
      }
    }, 60);
  };

  const handleOpenLiveOrder = () => {
    if (pathname === "/login") {
      return;
    }
    if (pathname && pathname !== "/live-order") {
      try {
        sessionStorage.setItem("rsp_live_order_return_to", pathname);
      } catch { }
    }
    navigate({ to: "/live-order" });
  };

  const menuItemClass =
    "cursor-pointer flex items-center px-2.5 py-1.5 rounded text-xs font-medium text-slate-200 hover:bg-[#003B6F] hover:text-white focus:bg-[#003B6F] focus:text-white outline-none transition-colors";
  const menuTriggerClass =
    "px-2 py-0.5 rounded text-[11px] font-medium text-white/90 hover:text-white hover:bg-white/10 data-[state=open]:bg-white/15 data-[state=open]:text-white transition-colors cursor-pointer outline-none";
  const dropdownContentClass =
    "w-56 text-xs bg-[#002244] border border-[#003B6F] text-slate-100 shadow-2xl p-1 rounded-lg z-50";

  return (
    <>
      <header
        className={cn(
          "h-8.5 w-full bg-[#003B6F] text-white items-center justify-between select-none px-2 text-xs z-50 shrink-0 border-b border-[#002B52]",
          isElectron ? "flex" : "hidden lg:flex",
        )}
        style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
        onDoubleClick={handleDoubleClick}
      >
        {/* Left Section: Branding & Top Menus */}
        <div
          className="flex items-center gap-1.5 min-w-0"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          {/* Brand Title: RSP MediBill bold + Developed by RSP Softwares */}
          <div className="flex items-center gap-1.5 pr-2 font-medium text-white/95 text-[11.5px] tracking-tight shrink-0 border-r border-white/15">
            <span className="font-bold text-white text-[12.5px] tracking-tight">RSP MediBill</span>
            <span className="text-white/40">|</span>
            <span className="text-white/80 hidden sm:inline text-[11px] font-normal">
              Developed by RSP Softwares
            </span>
          </div>

          {/* Menus */}
          <div className="flex items-center gap-0.5">
            {/* Menu 1: RSP MediBill */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className={menuTriggerClass}>
                  RSP MediBill
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className={dropdownContentClass}>
                <DropdownMenuLabel className="px-2.5 py-1 text-[10px] text-slate-400 uppercase tracking-wider font-semibold">
                  RSP MediBill v1.0
                </DropdownMenuLabel>
                <DropdownMenuItem className={menuItemClass} onClick={() => setAboutOpen(true)}>
                  <Info className="h-3.5 w-3.5 mr-2 text-sky-400 shrink-0" /> About RSP MediBill
                </DropdownMenuItem>
                <DropdownMenuSeparator className="bg-white/10 my-1" />
                <DropdownMenuItem
                  className={menuItemClass}
                  onClick={() => {
                    if (window.electronAPI) window.electronAPI.reload();
                    else window.location.reload();
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5 mr-2 text-emerald-400 shrink-0" /> Reload
                  <span className="ml-auto text-[10px] text-slate-400">Ctrl+R</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  className={menuItemClass}
                  onClick={() => {
                    if (window.electronAPI) window.electronAPI.toggleDevTools();
                  }}
                >
                  <Terminal className="h-3.5 w-3.5 mr-2 text-amber-400 shrink-0" /> Developer Tools
                  <span className="ml-auto text-[10px] text-slate-400">F12</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator className="bg-white/10 my-1" />
                <DropdownMenuItem
                  className="cursor-pointer flex items-center px-2.5 py-1.5 rounded text-xs font-medium text-red-300 hover:bg-red-950/80 hover:text-red-200 focus:bg-red-950/80 focus:text-red-200 outline-none transition-colors"
                  onClick={() => {
                    if (window.electronAPI) window.electronAPI.exit();
                  }}
                >
                  <LogOut className="h-3.5 w-3.5 mr-2 shrink-0" /> Exit
                  <span className="ml-auto text-[10px] text-red-400">Ctrl+Q</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Menu 2: Billing */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className={menuTriggerClass}>
                  Billing
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className={dropdownContentClass}>
                <DropdownMenuItem className={menuItemClass} onClick={handleNewBill}>
                  <Receipt className="h-3.5 w-3.5 mr-2 text-emerald-400 shrink-0" /> New Bill
                  <span className="ml-auto text-[10px] text-slate-400">F2</span>
                </DropdownMenuItem>
                <DropdownMenuItem className={menuItemClass} onClick={handleSearchMedicines}>
                  <Search className="h-3.5 w-3.5 mr-2 text-sky-400 shrink-0" /> Search Medicines
                  <span className="ml-auto text-[10px] text-slate-400">F3</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator className="bg-white/10 my-1" />
                <DropdownMenuItem
                  className={menuItemClass}
                  onClick={() => {
                    if (window.electronAPI) window.electronAPI.print();
                    else window.print();
                  }}
                >
                  <Printer className="h-3.5 w-3.5 mr-2 text-teal-400 shrink-0" /> Print Bill
                  <span className="ml-auto text-[10px] text-slate-400">Ctrl+P</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Menu 3: View */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className={menuTriggerClass}>
                  View
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className={dropdownContentClass}>
                <DropdownMenuItem
                  className={menuItemClass}
                  onClick={() => {
                    window.dispatchEvent(new CustomEvent("rsp:toggle-sidebar"));
                  }}
                >
                  <FileText className="h-3.5 w-3.5 mr-2 text-sky-400 shrink-0" /> Toggle Sidebar
                  <span className="ml-auto text-[10px] text-slate-400">Ctrl+B</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator className="bg-white/10 my-1" />
                <DropdownMenuItem
                  className={menuItemClass}
                  onClick={() => {
                    if (document.fullscreenElement) document.exitFullscreen();
                    else document.documentElement.requestFullscreen();
                  }}
                >
                  <Maximize2 className="h-3.5 w-3.5 mr-2 text-purple-400 shrink-0" /> Toggle Fullscreen
                  <span className="ml-auto text-[10px] text-slate-400">F11</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Menu 4: Help */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className={menuTriggerClass}>
                  Help
                </button>


              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className={dropdownContentClass}>
                <DropdownMenuItem
                  className={menuItemClass}
                  onClick={() => {
                    if (window.electronAPI) window.electronAPI.openLogFolder();
                  }}
                >
                  <FileText className="h-3.5 w-3.5 mr-2 text-amber-400 shrink-0" /> Diagnostic Logs
                </DropdownMenuItem>
                <DropdownMenuItem
                  className={menuItemClass}
                  onClick={() => {
                    if (window.electronAPI) window.electronAPI.openExternal("https://rspsoftwares.com");
                    else window.open("https://rspsoftwares.com", "_blank");
                  }}
                >
                  <ExternalLink className="h-3.5 w-3.5 mr-2 text-sky-400 shrink-0" /> Support & Website
                </DropdownMenuItem>
                <DropdownMenuSeparator className="bg-white/10 my-1" />
                <DropdownMenuItem className={menuItemClass} onClick={() => setAboutOpen(true)}>
                  <HelpCircle className="h-3.5 w-3.5 mr-2 text-emerald-400 shrink-0" /> About
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <button
              type="button"
              onClick={handleOpenLiveOrder}
              className={
                pathname === "/live-order"
                  ? "px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 cursor-pointer outline-none transition-colors whitespace-nowrap shrink-0"
                  : `${menuTriggerClass} whitespace-nowrap shrink-0`
              }
              title="Open Live Order inside RSP MediBill"
            >
              Live Order
            </button>


            <button type="button" className={menuTriggerClass}>
              Whatsapp
            </button>
          </div>
        </div>

        {/* Right Section: Windows Control Buttons */}
        <div
          className="flex items-center h-full -mr-2"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <button
            type="button"
            onClick={() => window.electronAPI?.minimizeWindow()}
            className="h-full w-11 flex items-center justify-center hover:bg-white/10 text-white/80 hover:text-white transition-colors cursor-pointer"
            title="Minimize"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => window.electronAPI?.maximizeWindow()}
            className="h-full w-11 flex items-center justify-center hover:bg-white/10 text-white/80 hover:text-white transition-colors cursor-pointer"
            title={isMaximized ? "Restore" : "Maximize"}
          >
            {isMaximized ? (
              <Copy className="h-3 w-3 rotate-180" />
            ) : (
              <Square className="h-3 w-3" />
            )}
          </button>

          <button
            type="button"
            onClick={() => window.electronAPI?.closeWindow()}
            className="h-full w-11 flex items-center justify-center hover:bg-[#E81123] text-white/80 hover:text-white transition-colors cursor-pointer"
            title="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* About RSP MediBill Dialog */}
      <Dialog open={aboutOpen} onOpenChange={setAboutOpen}>
        <DialogContent className="sm:max-w-md bg-white text-slate-800">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <div className="h-12 w-12 rounded-xl bg-white border border-slate-200 p-1.5 shadow-sm">
                <img src="/rspmedibill-logo.jpeg" alt="RSP MediBill" className="h-full w-full object-contain" />
              </div>
              <div>
                <DialogTitle className="text-lg font-bold text-slate-900">RSP MediBill</DialogTitle>
                <DialogDescription className="text-xs text-slate-500">
                  Medical Billing and Inventory Management Software
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs text-slate-600">
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-1.5">
              <div className="flex justify-between">
                <span className="font-medium text-slate-500">Product:</span>
                <span className="font-semibold text-slate-800">RSP MediBill</span>
              </div>
              <div className="flex justify-between">
                <span className="font-medium text-slate-500">Developer:</span>
                <span className="font-semibold text-[#003B6F]">RSP Softwares</span>
              </div>
              <div className="flex justify-between">
                <span className="font-medium text-slate-500">Version:</span>
                <span className="font-mono text-slate-700">1.0.0 (Windows x64)</span>
              </div>
              <div className="flex justify-between">
                <span className="font-medium text-slate-500">Contact:</span>
                <span className="text-slate-700">contact@rspsoftwares.com</span>
              </div>
            </div>
            <p className="text-slate-500 text-[11px] leading-relaxed">
              Designed for medical shops, retail pharmacies, and wholesale distributors. Built with high performance, instant barcode scanning, multi-tenant security, and WhatsApp billing.
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
