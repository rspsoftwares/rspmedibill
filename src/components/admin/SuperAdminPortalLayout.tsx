import React, { createContext, useContext, useEffect, useState } from "react";
import { useNavigate, useLocation, Outlet } from "@tanstack/react-router";
import { verifyAdminSession, adminSignOut } from "@/lib/supabase-auth";
import {
  type Client,
  type ReferralPartner,
  type ReferralCommission,
  type WithdrawalRequest,
  type WorkingLocation,
  type SubscriptionPlan,
  type ReferralSettings,
  type ReferralTermsVersion,
  type PartnerPasswordResetRequest,
  type PartnerShopLead,
  type PartnerWalletTransaction,
  type SubscriptionPayment,
  type SubscriptionCoupon,
  type SubscriptionCouponRedemption,
  fetchClients,
  fetchReferralPartners,
  fetchCommissions,
  fetchPartnerWalletTransactions,
  fetchSubscriptionPayments,
  fetchSubscriptionCoupons,
  fetchCouponRedemptions,
  fetchWithdrawalRequests,
  fetchWorkingLocations,
  fetchSubscriptionPlans,
  fetchReferralSettings,
  fetchReferralTerms,
  fetchPasswordResetRequests,
  fetchPartnerShopLeads,
  convertLeadToClient,
} from "@/lib/admin-partner-supabase";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminSidebar, type AdminTabKey } from "@/components/admin/AdminSidebar";
import { AddClientModal } from "@/components/admin/AddClientModal";
import { AddPartnerModal } from "@/components/admin/AddPartnerModal";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

interface SuperAdminContextType {
  clients: Client[];
  partners: ReferralPartner[];
  commissions: ReferralCommission[];
  walletTransactions: PartnerWalletTransaction[];
  subscriptionPayments: SubscriptionPayment[];
  coupons: SubscriptionCoupon[];
  couponRedemptions: SubscriptionCouponRedemption[];
  withdrawals: WithdrawalRequest[];
  passwordResets: PartnerPasswordResetRequest[];
  locations: WorkingLocation[];
  plans: SubscriptionPlan[];
  settings: ReferralSettings | null;
  terms: ReferralTermsVersion[];
  leads: PartnerShopLead[];
  loading: boolean;
  loadAllData: () => Promise<void>;
  onOpenAddClient: () => void;
  onOpenAddPartner: () => void;
  handleConvertLead: (lead: PartnerShopLead) => void;
}

const SuperAdminContext = createContext<SuperAdminContextType | null>(null);

export function useSuperAdminData() {
  const ctx = useContext(SuperAdminContext);
  if (!ctx) {
    throw new Error("useSuperAdminData must be used within a SuperAdminPortalLayout");
  }
  return ctx;
}

export const TAB_TO_ROUTE: Record<AdminTabKey, string> = {
  dashboard: "/superadmin/dashboard",
  reports: "/superadmin/reports",
  clients: "/superadmin/clients",
  demos: "/superadmin/demo-requests",
  installations: "/superadmin/installations",
  subscriptions: "/superadmin/subscriptions",
  plans: "/superadmin/plans",
  partners: "/superadmin/referral-partners",
  leads: "/superadmin/partner-leads",
  password_resets: "/superadmin/password-resets",
  commissions: "/superadmin/commissions",
  withdrawals: "/superadmin/withdrawals",
  locations: "/superadmin/working-locations",
  settings: "/superadmin/settings",
  terms: "/superadmin/settings",
  notifications: "/superadmin/notifications",
  audit: "/superadmin/audit-logs",
  admin_settings: "/superadmin/settings",
  medicine_catalogue: "/superadmin/medicine-catalogue",
  medicine_search: "/superadmin/medicine-search",
  company_master: "/superadmin/company-master",
  medicine_types: "/superadmin/medicine-types",
  dosage_forms: "/superadmin/dosage-forms",
  strength_units: "/superadmin/strength-units",
};

export function getTabFromPathname(pathname: string): AdminTabKey {
  if (pathname.includes("/superadmin/medicine-search")) return "medicine_search";
  if (pathname.includes("/superadmin/company-master")) return "company_master";
  if (pathname.includes("/superadmin/medicine-types")) return "medicine_types";
  if (pathname.includes("/superadmin/dosage-forms")) return "dosage_forms";
  if (pathname.includes("/superadmin/strength-units")) return "strength_units";
  if (pathname.includes("/superadmin/medicine-catalogue")) return "medicine_catalogue";
  if (pathname.includes("/superadmin/reports")) return "reports";
  if (pathname.includes("/superadmin/clients")) return "clients";
  if (pathname.includes("/superadmin/demo-requests")) return "demos";
  if (pathname.includes("/superadmin/installations")) return "installations";
  if (pathname.includes("/superadmin/subscriptions")) return "subscriptions";
  if (pathname.includes("/superadmin/plans")) return "plans";
  if (pathname.includes("/superadmin/partner-leads")) return "leads";
  if (pathname.includes("/superadmin/password-resets")) return "password_resets";
  if (pathname.includes("/superadmin/working-locations")) return "locations";
  if (pathname.includes("/superadmin/referral-partners")) return "partners";
  if (pathname.includes("/superadmin/commissions")) return "commissions";
  if (pathname.includes("/superadmin/withdrawals")) return "withdrawals";
  if (pathname.includes("/superadmin/notifications")) return "notifications";
  if (pathname.includes("/superadmin/audit-logs")) return "audit";
  if (pathname.includes("/superadmin/settings")) return "settings";
  return "dashboard";
}

export interface SuperAdminPortalLayoutProps {
  currentTab?: AdminTabKey;
  children?: React.ReactNode;
}

export function SuperAdminPortalLayout({ currentTab: propTab, children }: SuperAdminPortalLayoutProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const currentTab = propTab || getTabFromPathname(location.pathname);

  // Layout UI state
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  // Global Data State
  const [loading, setLoading] = useState(true);
  const [clients, setClients] = useState<Client[]>([]);
  const [partners, setPartners] = useState<ReferralPartner[]>([]);
  const [commissions, setCommissions] = useState<ReferralCommission[]>([]);
  const [walletTransactions, setWalletTransactions] = useState<PartnerWalletTransaction[]>([]);
  const [subscriptionPayments, setSubscriptionPayments] = useState<SubscriptionPayment[]>([]);
  const [coupons, setCoupons] = useState<SubscriptionCoupon[]>([]);
  const [couponRedemptions, setCouponRedemptions] = useState<SubscriptionCouponRedemption[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [passwordResets, setPasswordResets] = useState<PartnerPasswordResetRequest[]>([]);
  const [locations, setLocations] = useState<WorkingLocation[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [settings, setSettings] = useState<ReferralSettings | null>(null);
  const [terms, setTerms] = useState<ReferralTermsVersion[]>([]);
  const [leads, setLeads] = useState<PartnerShopLead[]>([]);

  // Modals
  const [addClientOpen, setAddClientOpen] = useState(false);
  const [addPartnerOpen, setAddPartnerOpen] = useState(false);
  const [convertingLead, setConvertingLead] = useState<PartnerShopLead | null>(null);

  const handleConvertLead = (lead: PartnerShopLead) => {
    if (lead.converted_client_id) {
      toast.info(`Lead ${lead.id} is already converted to Client ${lead.converted_client_id}.`);
      return;
    }
    setConvertingLead(lead);
    setAddClientOpen(true);
  };

  const handleClientCreated = async (newClient?: Client) => {
    if (convertingLead && newClient) {
      try {
        await convertLeadToClient(convertingLead.id, newClient.id);
        toast.success(`Linked Lead ${convertingLead.id} to new Client ${newClient.id}!`);
      } catch (err: any) {
        toast.error(`Created client, but lead conversion update failed: ${err.message}`);
      }
      setConvertingLead(null);
    }
    loadAllData();
  };

  const loadAllData = async () => {
    try {
      const [
        cList,
        pList,
        commList,
        walletTxList,
        subPayList,
        couponList,
        redemptionList,
        wList,
        resetList,
        locList,
        planList,
        setObj,
        termsList,
        leadsList,
      ] = await Promise.all([
        fetchClients(),
        fetchReferralPartners(),
        fetchCommissions(),
        fetchPartnerWalletTransactions(),
        fetchSubscriptionPayments(),
        fetchSubscriptionCoupons(),
        fetchCouponRedemptions(),
        fetchWithdrawalRequests(),
        fetchPasswordResetRequests(),
        fetchWorkingLocations(),
        fetchSubscriptionPlans(),
        fetchReferralSettings(),
        fetchReferralTerms(),
        fetchPartnerShopLeads(),
      ]);

      setClients(cList);
      setPartners(pList);
      setCommissions(commList);
      setWalletTransactions(walletTxList);
      setSubscriptionPayments(subPayList);
      setCoupons(couponList);
      setCouponRedemptions(redemptionList);
      setWithdrawals(wList);
      setPasswordResets(resetList);
      setLocations(locList);
      setPlans(planList);
      setSettings(setObj);
      setTerms(termsList);
      setLeads(leadsList);
    } catch (e: any) {
      toast.error(`Error loading database records: ${e.message}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    async function init() {
      const admin = await verifyAdminSession();
      if (!active) return;
      if (!admin) {
        navigate({ to: "/superadmin/login" });
        return;
      }
      await loadAllData();
    }
    init();
    return () => {
      active = false;
    };
  }, [navigate]);

  const handleSignOut = async () => {
    await adminSignOut();
    toast.info("Signed out of Main Admin console");
    navigate({ to: "/superadmin/login" });
  };

  const handleSelectTab = (tab: AdminTabKey) => {
    const targetRoute = TAB_TO_ROUTE[tab] || "/superadmin/dashboard";
    navigate({ to: targetRoute as any });
  };

  // Synchronized counts for sidebar badges
  const pendingDemosCount = clients.filter(
    (c) =>
      c.account_status === "demo" ||
      c.installation_status === "new_registration" ||
      c.installation_status === "demo_approved"
  ).length;

  const counts = {
    clients: clients.length,
    partners: partners.length,
    leads: leads.length,
    newLeads: leads.filter(
      (l) => !l.converted_client_id && String(l.status || l.follow_up_status || "new").toLowerCase() === "new"
    ).length,
    pendingResets: passwordResets.filter((r) => r.status === "pending").length,
    pendingDemos: pendingDemosCount,
    pendingWithdrawals: withdrawals.filter((w) => w.status === "requested").length,
    pendingCommissions: commissions.filter((c) => c.status === "pending").length,
  };

  return (
    <SuperAdminContext.Provider
      value={{
        clients,
        partners,
        commissions,
        walletTransactions,
        subscriptionPayments,
        coupons,
        couponRedemptions,
        withdrawals,
        passwordResets,
        locations,
        plans,
        settings,
        terms,
        leads,
        loading,
        loadAllData,
        onOpenAddClient: () => {
          setConvertingLead(null);
          setAddClientOpen(true);
        },
        onOpenAddPartner: () => setAddPartnerOpen(true),
        handleConvertLead,
      }}
    >
      <div className="min-h-screen w-full max-w-full overflow-x-clip bg-[#F5F7FA] font-sans antialiased text-[#0B2545] flex flex-col selection:bg-[#00A86B] selection:text-white">
        {/* ── 1. Desktop Fixed Sidebar ────────────────────────────────────────── */}
        <div className="hidden lg:block">
          <AdminSidebar
            currentTab={currentTab}
            onSelectTab={handleSelectTab}
            isOpen={sidebarOpen}
            setIsOpen={setSidebarOpen}
            onSignOut={handleSignOut}
            counts={counts}
          />
        </div>

        {/* ── 2. Mobile Responsive Slide-Over Drawer ─────────────────────────── */}
        {mobileDrawerOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div
              className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs transition-opacity"
              onClick={() => setMobileDrawerOpen(false)}
            />
            <div className="relative flex-1 flex flex-col max-w-xs w-full bg-white shadow-2xl z-10">
              <AdminSidebar
                currentTab={currentTab}
                onSelectTab={(tab) => {
                  handleSelectTab(tab);
                  setMobileDrawerOpen(false);
                }}
                isOpen={true}
                setIsOpen={() => {}}
                onSignOut={handleSignOut}
                counts={counts}
                isMobile={true}
                onCloseMobile={() => setMobileDrawerOpen(false)}
              />
            </div>
          </div>
        )}

        {/* ── 3. Main Body Container ────────────────────────────────────────── */}
        <div
          className={`flex-1 min-w-0 w-full flex flex-col transition-all duration-300 ${
            sidebarOpen ? "lg:pl-64" : "lg:pl-20"
          }`}
        >
          {/* Header */}
          <AdminHeader
            sidebarOpen={sidebarOpen}
            setSidebarOpen={setSidebarOpen}
            onSignOut={handleSignOut}
            onToggleMobileMenu={() => setMobileDrawerOpen((prev) => !prev)}
          />

          {/* Content Area */}
          <main className="flex-1 min-w-0 w-full p-3 sm:p-5 lg:p-8 max-w-7xl mx-auto">
            {loading ? (
              <div className="min-h-[50vh] flex flex-col items-center justify-center gap-3 text-slate-500">
                <Loader2 className="h-8 w-8 animate-spin text-[#00A86B]" />
                <p className="text-xs font-medium">Loading database records...</p>
              </div>
            ) : (
              children ?? <Outlet />
            )}
          </main>
        </div>

        {/* ── 4. Global Modals ────────────────────────────────────────────────── */}
        <AddClientModal
          open={addClientOpen}
          onOpenChange={setAddClientOpen}
          onSuccess={handleClientCreated}
          clients={clients}
          locations={locations}
          partners={partners}
          plans={plans}
          initialLead={convertingLead || undefined}
        />

        <AddPartnerModal
          open={addPartnerOpen}
          onOpenChange={setAddPartnerOpen}
          onSuccess={loadAllData}
          locations={locations}
        />
      </div>
    </SuperAdminContext.Provider>
  );
}
