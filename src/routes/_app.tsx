import { createFileRoute, Outlet, redirect, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { AppSidebar } from "@/components/app/AppSidebar";
import { AppHeader } from "@/components/app/AppHeader";
import { AppTitleBar } from "@/components/app/AppTitleBar";
import { MobileBottomNav } from "@/components/app/MobileBottomNav";
import { ChatHelpFab } from "@/components/app/ChatHelpFab";
import { ScannedMedicineDialog } from "@/components/app/ScannedMedicineDialog";
import { getUser, getOrRestoreSession } from "@/lib/auth";
import { bindAutomaticCatalogueSyncListeners, startOrResumeCatalogueSync } from "@/lib/catalogue-sync-triggers";
import { useFeatures, setActiveTenant, useTenant } from "@/lib/tenant";
import { actions, reloadStore, type Medicine } from "@/lib/store";
import { createKeyboardWedgeListener } from "@/lib/barcode-scanner";
import { sb_lookupMedicinesByCode } from "@/lib/medicines-supabase";
import { toast } from "sonner";

export const Route = createFileRoute("/_app")({
  beforeLoad: async () => {
    if (typeof window !== "undefined") {
      const user = await getOrRestoreSession();
      if (!user) {
        throw redirect({ to: "/login" });
      }
      if (user.productEditionId === "rsp_medibill_erp") {
        throw redirect({ to: "/supplier/dashboard" });
      }
    }
  },
  component: AppLayout,
});

function AppLayout() {
  const features = useFeatures();
  const navigate = useNavigate();
  const tenant = useTenant();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const tenantIdRef = useRef(tenant?.id);
  tenantIdRef.current = tenant?.id;

  useEffect(() => {
    if (pathname && pathname !== "/live-order") {
      try {
        sessionStorage.setItem("rsp_live_order_return_to", pathname);
      } catch { }
      window.electronAPI?.liveOrder?.hide?.();
    }
  }, [pathname]);

  const [authChecked, setAuthChecked] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [globalScanOpen, setGlobalScanOpen] = useState(false);
  const [globalScannedCode, setGlobalScannedCode] = useState("");
  const [globalScannedMeds, setGlobalScannedMeds] = useState<Medicine[]>([]);

  useEffect(() => {
    let active = true;
    async function verify() {
      const user = await getOrRestoreSession();
      if (!active) return;
      if (!user) {
        setIsAuthenticated(false);
        setAuthChecked(true);
        navigate({ to: "/login", replace: true });
        return;
      }

      // Restore shop/tenant session data
      if (user.tenantId) {
        setActiveTenant(user.tenantId);
        reloadStore();
      }
      setIsAuthenticated(true);
      setAuthChecked(true);
    }
    verify();
    return () => {
      active = false;
    };
  }, [navigate]);

  useEffect(() => {
    const handleGlobalShortcuts = (e: KeyboardEvent) => {
      // Toggle sidebar collapse: Ctrl + B
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("rsp:toggle-sidebar"));
        return;
      }

      // Help Assistant: F1
      if (e.key === "F1") {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("rsp:open-chat"));
        return;
      }

      // New Bill / Billing Navigation: F2
      if (e.key === "F2") {
        e.preventDefault();
        navigate({ to: "/" });
        window.dispatchEvent(new CustomEvent("rsp:shortcut-f2"));
        return;
      }

      // Focus Search: F3
      if (e.key === "F3") {
        e.preventDefault();
        const medSearch = document.getElementById("medicine-search-input") as HTMLInputElement | null;
        if (medSearch) {
          medSearch.focus();
          medSearch.select();
        } else {
          navigate({ to: "/" });
          setTimeout(() => {
            const el = document.getElementById("medicine-search-input") as HTMLInputElement | null;
            if (el) {
              el.focus();
              el.select();
            }
          }, 80);
        }
        return;
      }

      // Inventory: F7
      if (e.key === "F7") {
        e.preventDefault();
        navigate({ to: "/inventory" });
        return;
      }

      // Purchase: F8
      if (e.key === "F8") {
        e.preventDefault();
        navigate({ to: "/purchase" });
        return;
      }
    };

    window.addEventListener("keydown", handleGlobalShortcuts);
    return () => window.removeEventListener("keydown", handleGlobalShortcuts);
  }, [navigate]);

  // Global physical keyboard-wedge barcode scanner listener across RSP MediBill
  useEffect(() => {
    if (!isAuthenticated) return;

    const scanner = createKeyboardWedgeListener(async (scannedCode) => {
      // On Billing route (`/`), delegate directly to the Billing cart scan flow
      if (pathnameRef.current === "/") {
        window.dispatchEvent(
          new CustomEvent("rsp:billing-barcode-scan", { detail: { code: scannedCode } }),
        );
        return;
      }

      const activeTenantId = tenantIdRef.current || getUser()?.tenantId || "";
      toast.loading(`Looking up barcode ${scannedCode}...`, { id: "global-barcode-lookup" });

      const result = await sb_lookupMedicinesByCode(activeTenantId, scannedCode);

      if (result.status === "invalid_barcode") {
        toast.error(`Invalid barcode: ${scannedCode}`, { id: "global-barcode-lookup" });
        return;
      }
      if (result.status === "unauthorized") {
        toast.error(result.error || "Unauthorized tenant access.", { id: "global-barcode-lookup" });
        return;
      }
      if (result.status === "db_error") {
        toast.error(`Database connection failed: ${result.error || "Unable to fetch medicine"}`, {
          id: "global-barcode-lookup",
        });
        return;
      }
      if (result.status === "not_found" || result.medicines.length === 0) {
        toast.error(`Medicine Not Found (${scannedCode})`, { id: "global-barcode-lookup" });
        return;
      }

      toast.dismiss("global-barcode-lookup");
      actions.mergeMedicines(result.medicines);
      setGlobalScannedCode(result.code);
      setGlobalScannedMeds(result.medicines);
      setGlobalScanOpen(true);
    });

    window.addEventListener("keydown", scanner.handleKeyDown);
    return () => {
      window.removeEventListener("keydown", scanner.handleKeyDown);
      scanner.reset();
    };
  }, [isAuthenticated]);

  // Background non-blocking Local Catalogue Auto-Sync (first launch / app launch / online recovery)
  useEffect(() => {
    if (!isAuthenticated) return;
    const unbind = bindAutomaticCatalogueSyncListeners();
    const timer = setTimeout(() => {
      startOrResumeCatalogueSync({ reason: "app_launch" }).catch(() => {});
    }, 800);
    return () => {
      clearTimeout(timer);
      unbind();
    };
  }, [isAuthenticated]);

  // Loading splash while checking auth — prevents any flash of protected data
  if (!authChecked || !isAuthenticated) {
    return (
      <div className="flex h-screen w-full flex-col bg-[#0A2540] text-white">
        <AppTitleBar />
        <div className="flex flex-1 items-center justify-center p-6">
          <div className="flex flex-col items-center gap-4 text-center">
            <div className="h-16 w-16 overflow-hidden rounded-2xl bg-white p-2 shadow-2xl ring-4 ring-emerald-500/20">
              <img
                src="/rspmedibill-logo.jpeg"
                alt="RSP MediBill"
                className="h-full w-full object-contain animate-pulse"
              />
            </div>
            <div>
              <div className="text-lg font-bold text-white tracking-tight">RSP MediBill</div>
              <div className="text-xs text-slate-300 mt-1">Verifying authorized session...</div>
            </div>
            <div className="h-1 w-44 overflow-hidden rounded-full bg-slate-800">
              <div className="h-full w-full bg-[#10B981] animate-pulse" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-[#F4F7FB] text-slate-800">
      {/* 1. Custom Dark Blue Windows Title Bar */}
      <AppTitleBar />

      {/* 2. Top Header (Full Width under Title Bar) */}
      <AppHeader />

      {/* 3. Main Workspace: Sidebar on Left, Content on Right */}
      <div className="flex flex-1 min-h-0 w-full overflow-hidden">
        <AppSidebar />
        <main className="flex-1 overflow-y-auto overflow-x-clip min-w-0 bg-[#F4F7FB] pb-20 lg:pb-0">
          <Outlet />
        </main>
      </div>

      <MobileBottomNav />
      {features.helpAssistant && <ChatHelpFab />}

      <ScannedMedicineDialog
        open={globalScanOpen}
        onOpenChange={setGlobalScanOpen}
        scannedCode={globalScannedCode}
        medicines={globalScannedMeds}
        onAddToBill={(med) => {
          try {
            sessionStorage.setItem("rsp_pending_bill_medicine_id", med.id);
          } catch { }
          setGlobalScanOpen(false);
          navigate({ to: "/" });
        }}
      />
    </div>
  );
}
