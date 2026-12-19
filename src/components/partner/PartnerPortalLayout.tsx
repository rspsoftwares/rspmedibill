import React, { createContext, useContext, useEffect, useState } from "react";
import { useNavigate, useLocation, Outlet } from "@tanstack/react-router";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  LayoutDashboard,
  Building2,
  PlusCircle,
  Banknote,
  UserCheck,
  FileText,
  LifeBuoy,
  Bell,
  LogOut,
  ChevronRight,
  Menu,
  X,
  Wallet,
  CheckCircle2,
  Clock,
  Loader2,
  ExternalLink,
} from "lucide-react";
import {
  type ReferralPartner,
  type Client,
  type ReferralCommission,
  type WithdrawalRequest,
  type PartnerBankDetails,
  type ReferralTermsVersion,
  type SubscriptionPlan,
  type PortalNotification,
  type PartnerShopLead,
  type PartnerWalletTransaction,
  type SubscriptionPayment,
  fetchPartnerClients,
  fetchCommissions,
  fetchPartnerWalletTransactions,
  fetchSubscriptionPayments,
  fetchWithdrawalRequests,
  requestWithdrawal,
  fetchPartnerBankDetails,
  savePartnerBankDetails,
  fetchReferralTerms,
  acceptPartnerTerms,
  getPartnerBalance,
  maskAccountNumber,
  fetchSubscriptionPlans,
  fetchPortalNotifications,
  markNotificationAsRead,
  fetchPartnerShopLeads,
} from "@/lib/admin-partner-supabase";
import { verifyPartnerSession, partnerSignOut } from "@/lib/supabase-auth";
import { toast } from "sonner";

export type PartnerNavTab =
  | "dashboard"
  | "register"
  | "shops"
  | "earnings"
  | "payouts"
  | "profile"
  | "terms"
  | "support";

interface PartnerContextType {
  partner: ReferralPartner | null;
  clients: Client[];
  leads: PartnerShopLead[];
  commissions: ReferralCommission[];
  walletTransactions: PartnerWalletTransaction[];
  subscriptionPayments: SubscriptionPayment[];
  withdrawals: WithdrawalRequest[];
  bankDetails: PartnerBankDetails | null;
  terms: ReferralTermsVersion[];
  balance: {
    totalEarned: number;
    availableBalance: number;
    pendingBalance: number;
    totalWithdrawn: number;
  };
  plans: SubscriptionPlan[];
  loading: boolean;
  loadPartnerData: (partnerId: string) => Promise<void>;
  onOpenWithdrawalModal: () => void;
  onOpenBankModal: () => void;
  activeTerms: ReferralTermsVersion | undefined;
  isTermsAccepted: boolean;
  acceptingTerms: boolean;
  handleAcceptTerms: () => Promise<void>;
}

const PartnerContext = createContext<PartnerContextType | null>(null);

export function usePartnerData() {
  const ctx = useContext(PartnerContext);
  if (!ctx) {
    throw new Error("usePartnerData must be used within a PartnerPortalLayout");
  }
  return ctx;
}

const TAB_TO_ROUTE: Record<PartnerNavTab, string> = {
  dashboard: "/partner/dashboard",
  register: "/partner/register-shop",
  shops: "/partner/shops",
  earnings: "/partner/earnings",
  payouts: "/partner/payouts",
  profile: "/partner/profile",
  terms: "/partner/terms",
  support: "/partner/support",
};

export function getPartnerTabFromPathname(pathname: string): PartnerNavTab {
  if (pathname.includes("/partner/register-shop")) return "register";
  if (pathname.includes("/partner/shops")) return "shops";
  if (pathname.includes("/partner/earnings")) return "earnings";
  if (pathname.includes("/partner/payouts")) return "payouts";
  if (pathname.includes("/partner/profile")) return "profile";
  if (pathname.includes("/partner/terms")) return "terms";
  if (pathname.includes("/partner/support")) return "support";
  return "dashboard";
}

export interface PartnerPortalLayoutProps {
  activeTab?: PartnerNavTab;
  children?: React.ReactNode;
}

export function PartnerPortalLayout({ activeTab: propActiveTab, children }: PartnerPortalLayoutProps = {}) {
  const navigate = useNavigate();
  const location = useLocation();
  const activeTab = propActiveTab || getPartnerTabFromPathname(location.pathname);

  // Layout state
  const [partner, setPartner] = useState<ReferralPartner | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  // Data state
  const [clients, setClients] = useState<Client[]>([]);
  const [leads, setLeads] = useState<PartnerShopLead[]>([]);
  const [commissions, setCommissions] = useState<ReferralCommission[]>([]);
  const [walletTransactions, setWalletTransactions] = useState<PartnerWalletTransaction[]>([]);
  const [subscriptionPayments, setSubscriptionPayments] = useState<SubscriptionPayment[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [bankDetails, setBankDetails] = useState<PartnerBankDetails | null>(null);
  const [terms, setTerms] = useState<ReferralTermsVersion[]>([]);
  const [balance, setBalance] = useState({
    totalEarned: 0,
    availableBalance: 0,
    pendingBalance: 0,
    totalWithdrawn: 0,
  });
  const [notifications, setNotifications] = useState<PortalNotification[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [acceptingTerms, setAcceptingTerms] = useState(false);

  // Modals state
  const [withdrawalModalOpen, setWithdrawalModalOpen] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState("1000");
  const [withdrawMethod, setWithdrawMethod] = useState<"bank" | "upi">("bank");
  const [requestingWd, setRequestingWd] = useState(false);

  const [bankModalOpen, setBankModalOpen] = useState(false);
  const [bankHolder, setBankHolder] = useState("");
  const [bankName, setBankName] = useState("");
  const [bankAccount, setBankAccount] = useState("");
  const [bankIfsc, setBankIfsc] = useState("");
  const [bankUpi, setBankUpi] = useState("");
  const [savingBank, setSavingBank] = useState(false);

  const activeTerms = terms.find((t) => t.is_current) || terms[0];
  const isTermsAccepted = !!activeTerms && partner?.terms_accepted_version === activeTerms.version;

  const loadPartnerData = async (partnerId: string) => {
    try {
      const [
        clientsRes,
        leadsRes,
        commsRes,
        walletTxRes,
        subPayRes,
        wdsRes,
        bankRes,
        termsRes,
        balRes,
        notifsRes,
        plansRes,
      ] = await Promise.allSettled([
        fetchPartnerClients(partnerId),
        fetchPartnerShopLeads(partnerId),
        fetchCommissions(partnerId),
        fetchPartnerWalletTransactions(partnerId),
        fetchSubscriptionPayments(),
        fetchWithdrawalRequests(partnerId),
        fetchPartnerBankDetails(partnerId),
        fetchReferralTerms(),
        getPartnerBalance(partnerId),
        fetchPortalNotifications("partner", partnerId),
        fetchSubscriptionPlans(true),
      ]);

      const partnerClients = clientsRes.status === "fulfilled" ? clientsRes.value : [];
      const partnerLeads = leadsRes.status === "fulfilled" ? leadsRes.value : [];
      const partnerComms = commsRes.status === "fulfilled" ? commsRes.value : [];
      const partnerWalletTxs = walletTxRes.status === "fulfilled" ? walletTxRes.value : [];
      const partnerSubPayments = subPayRes.status === "fulfilled" ? subPayRes.value : [];
      const partnerWds = wdsRes.status === "fulfilled" ? wdsRes.value : [];
      const bDetails = bankRes.status === "fulfilled" ? bankRes.value : null;
      const allTerms = termsRes.status === "fulfilled" ? termsRes.value : [];
      const bal = balRes.status === "fulfilled" ? balRes.value : {
        totalEarned: 0,
        pendingEarned: 0,
        pendingBalance: 0,
        paidWithdrawals: 0,
        totalWithdrawn: 0,
        pendingWithdrawals: 0,
        availableBalance: 0,
      };
      const notifs = notifsRes.status === "fulfilled" ? notifsRes.value : [];
      const subPlans = plansRes.status === "fulfilled" ? plansRes.value : [];

      setClients(partnerClients);
      setLeads(partnerLeads);
      setCommissions(partnerComms);
      setWalletTransactions(partnerWalletTxs);
      setSubscriptionPayments(partnerSubPayments);
      setWithdrawals(partnerWds);
      setBankDetails(bDetails);
      setTerms(allTerms);
      setBalance(bal);
      setNotifications(notifs);
      setPlans(subPlans);

      if (bDetails) {
        setBankHolder(bDetails.account_holder || "");
        setBankName(bDetails.bank_name || "");
        setBankAccount(bDetails.account_number || "");
        setBankIfsc(bDetails.ifsc_code || "");
        setBankUpi(bDetails.upi_id || "");
      }
    } catch (e: any) {
      toast.error(`Error loading partner dashboard: ${e.message}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    async function init() {
      const session = await verifyPartnerSession();
      if (!active) return;
      if (!session) {
        navigate({ to: "/partner/login" });
        return;
      }
      if (session.must_change_password) {
        navigate({ to: "/partner/set-password" });
        return;
      }
      setPartner(session);
      await loadPartnerData(session.id);
    }
    init();
    return () => {
      active = false;
    };
  }, [navigate]);

  const handleSignOut = async () => {
    await partnerSignOut();
    toast.info("Signed out of partner portal");
    navigate({ to: "/partner/login" });
  };

  const handleNavigate = (tab: PartnerNavTab) => {
    const route = TAB_TO_ROUTE[tab] || "/partner/dashboard";
    navigate({ to: route as any });
  };

  const handleAcceptTerms = async () => {
    if (!partner || !activeTerms) return;
    setAcceptingTerms(true);
    try {
      await acceptPartnerTerms(partner.id, activeTerms.version);
      toast.success("Partnership terms & conditions accepted successfully!");
      setPartner({
        ...partner,
        terms_accepted_version: activeTerms.version,
        terms_accepted_at: new Date().toISOString(),
      });
    } catch (e: any) {
      toast.error(`Failed to record terms acceptance: ${e.message}`);
    } finally {
      setAcceptingTerms(false);
    }
  };

  const handleSaveBank = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partner) return;

    const holder = bankHolder.trim();
    const bName = bankName.trim();
    const acct = bankAccount.trim();
    const ifsc = bankIfsc.trim().toUpperCase();
    const upi = bankUpi.trim();

    if (!holder) {
      toast.error("Account holder name is required.");
      return;
    }
    if (!bName) {
      toast.error("Bank name is required.");
      return;
    }
    if (!acct || acct.length < 8 || !/^\d+$/.test(acct)) {
      toast.error("Please enter a valid bank account number (numeric, at least 8 digits).");
      return;
    }
    if (!ifsc || ifsc.length !== 11 || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
      toast.error("Please enter a valid 11-character IFSC code (e.g. SBIN0001234).");
      return;
    }

    setSavingBank(true);
    try {
      const updated = await savePartnerBankDetails(partner.id, {
        account_holder: holder,
        bank_name: bName,
        account_number: acct,
        ifsc_code: ifsc,
        upi_id: upi || undefined,
      });
      setBankDetails(updated);
      toast.success("Bank details saved successfully!");
      setBankModalOpen(false);
      await loadPartnerData(partner.id);
    } catch (e: any) {
      toast.error(`Error saving bank details: ${e.message}`);
    } finally {
      setSavingBank(false);
    }
  };

  const handleRequestPayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partner) return;
    const amount = Number(withdrawAmount);
    if (isNaN(amount) || amount < 1000) {
      toast.error("Minimum withdrawal amount is ₹1,000.");
      return;
    }
    if (amount > balance.availableBalance) {
      toast.error(`Withdrawal amount cannot exceed available balance of ₹${balance.availableBalance.toLocaleString()}`);
      return;
    }

    // Duplicate check: check if an active request already exists
    const hasPending = withdrawals.some((w) =>
      ["requested", "under_review", "approved", "processing"].includes(w.status)
    );
    if (hasPending) {
      toast.error("You already have a payout request pending review. Please wait for it to be settled.");
      return;
    }

    if (!bankDetails) {
      toast.error("Please add and verify your bank or UPI details before requesting a payout.");
      return;
    }

    setRequestingWd(true);
    try {
      const res = await requestWithdrawal(partner.id, amount, withdrawMethod);
      if (res.success) {
        toast.success(`Payout request for ₹${amount.toLocaleString()} submitted successfully!`);
        setWithdrawalModalOpen(false);
        await loadPartnerData(partner.id);
      } else {
        toast.error(res.message || "Payout request failed.");
      }
    } catch (e: any) {
      toast.error(`Error requesting payout: ${e.message}`);
    } finally {
      setRequestingWd(false);
    }
  };

  const partnerName = partner?.name || "Partner";
  const partnerId = partner?.id || "RP6802";
  const totalReferrals = clients.length + leads.length;

  const menuItems = [
    { id: "dashboard" as PartnerNavTab, label: "Dashboard", icon: LayoutDashboard },
    { id: "register" as PartnerNavTab, label: "Register Shop", icon: PlusCircle },
    { id: "shops" as PartnerNavTab, label: "My Referred Shops", icon: Building2, badge: totalReferrals },
    { id: "earnings" as PartnerNavTab, label: "Earnings", icon: Banknote },
    { id: "payouts" as PartnerNavTab, label: "Payouts & Wallet", icon: Wallet },
    { id: "profile" as PartnerNavTab, label: "Bank & Profile", icon: UserCheck },
    {
      id: "terms" as PartnerNavTab,
      label: "Agreement Terms",
      icon: FileText,
      badge: !isTermsAccepted && activeTerms ? "Action" : undefined,
      badgeColor: "bg-amber-500 text-white",
    },
    { id: "support" as PartnerNavTab, label: "Help & Support", icon: LifeBuoy },
  ];

  return (
    <PartnerContext.Provider
      value={{
        partner,
        clients,
        leads,
        commissions,
        walletTransactions,
        subscriptionPayments,
        withdrawals,
        bankDetails,
        terms,
        balance,
        plans,
        loading,
        loadPartnerData,
        onOpenWithdrawalModal: () => setWithdrawalModalOpen(true),
        onOpenBankModal: () => setBankModalOpen(true),
        activeTerms,
        isTermsAccepted,
        acceptingTerms,
        handleAcceptTerms,
      }}
    >
      <div className="min-h-screen bg-[#F8FAFC] font-sans antialiased text-[#0B2545] flex selection:bg-[#00A86B] selection:text-white">
        {/* ── Desktop Fixed Sidebar ────────────────────────────────────────── */}
        <aside
          className={`hidden lg:flex fixed inset-y-0 left-0 z-40 flex-col bg-white border-r border-slate-200 transition-all duration-300 ${
            sidebarOpen ? "w-64" : "w-20"
          }`}
        >
          {/* Header Brand */}
          <div className="h-16 shrink-0 flex items-center justify-between px-4 border-b border-slate-200">
            <div className="flex items-center gap-3 overflow-hidden">
              <div className="h-9 w-9 shrink-0 rounded-xl bg-white p-1 border border-slate-200 shadow-2xs">
                <img src="/rspmedibill-logo.jpeg" alt="RSP" className="h-full w-full object-contain" />
              </div>
              {sidebarOpen && (
                <div className="truncate leading-tight">
                  <span className="font-extrabold text-sm text-slate-900 block truncate">RSP MediBill</span>
                  <span className="text-[10px] font-semibold text-[#00A86B] block truncate">Partner Portal</span>
                </div>
              )}
            </div>
          </div>

          {/* Partner Info Snippet */}
          {sidebarOpen && (
            <div className="p-3 mx-3 my-2 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
              <div className="flex items-center gap-2.5 truncate">
                <div className="h-8 w-8 rounded-full bg-[#00A86B] text-white font-bold flex items-center justify-center text-xs shadow-2xs shrink-0">
                  {partnerName.charAt(0)}
                </div>
                <div className="truncate leading-tight">
                  <span className="font-bold text-xs text-slate-900 block truncate">{partnerName}</span>
                  <span className="text-[10px] text-[#00A86B] font-mono font-bold block">{partnerId}</span>
                </div>
              </div>
            </div>
          )}

          {/* Navigation Links */}
          <div className="flex-1 overflow-y-auto p-3 space-y-1 text-xs">
            {menuItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => handleNavigate(item.id)}
                  className={`group w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-semibold transition-all duration-150 ${
                    active
                      ? "bg-[#00A86B]/10 text-[#00A86B] border-l-2 border-[#00A86B] shadow-2xs font-bold"
                      : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                  } ${!sidebarOpen ? "justify-center px-0" : ""}`}
                  title={!sidebarOpen ? item.label : undefined}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 transition-colors ${
                      active ? "text-[#00A86B]" : "text-slate-400 group-hover:text-slate-600"
                    }`}
                  />
                  {sidebarOpen && <span className="truncate flex-1 text-left">{item.label}</span>}
                  {sidebarOpen && item.badge !== undefined && (
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                        item.badgeColor || "bg-[#00A86B] text-white"
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Sign Out */}
          <div className="p-3 border-t border-slate-200 bg-slate-50/70 shrink-0">
            <button
              onClick={handleSignOut}
              className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:text-rose-600 hover:bg-rose-50 transition-colors ${
                !sidebarOpen ? "justify-center px-0" : ""
              }`}
              title="Sign Out"
            >
              <LogOut className="h-4 w-4 shrink-0" />
              {sidebarOpen && <span>Sign Out</span>}
            </button>
          </div>
        </aside>

        {/* ── Mobile Drawer ────────────────────────────────────────────────── */}
        {mobileDrawerOpen && (
          <div className="lg:hidden fixed inset-0 z-50 flex">
            <div
              className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs transition-opacity"
              onClick={() => setMobileDrawerOpen(false)}
            />
            <div className="relative w-72 max-w-[85vw] bg-white text-slate-800 flex flex-col h-full shadow-2xl z-10 border-r border-slate-200">
              <div className="p-4 flex items-center justify-between border-b border-slate-200">
                <div className="flex items-center gap-2.5">
                  <div className="h-8 w-8 rounded-xl bg-white p-1 border border-slate-200 shadow-2xs">
                    <img src="/rspmedibill-logo.jpeg" alt="RSP" className="h-full w-full object-contain" />
                  </div>
                  <div>
                    <span className="font-extrabold text-sm text-slate-900 block leading-tight">RSP MediBill</span>
                    <span className="text-[10px] font-semibold text-[#00A86B] block">Partner Portal</span>
                  </div>
                </div>
                <button
                  onClick={() => setMobileDrawerOpen(false)}
                  className="text-slate-400 hover:text-slate-700 p-1 rounded-md"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-1 text-xs">
                {menuItems.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => {
                      handleNavigate(item.id);
                      setMobileDrawerOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2.5 rounded-lg flex items-center gap-3 transition-colors ${
                      activeTab === item.id
                        ? "bg-[#00A86B]/10 text-[#00A86B] font-bold border-l-2 border-[#00A86B]"
                        : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                    }`}
                  >
                    <item.icon className={`h-4 w-4 ${activeTab === item.id ? "text-[#00A86B]" : "text-slate-400"}`} />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>

              <div className="p-3 border-t border-slate-200">
                <button
                  onClick={handleSignOut}
                  className="w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 rounded-lg"
                >
                  <LogOut className="h-4 w-4" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── Main Container ────────────────────────────────────────────────── */}
        <div
          className={`flex-1 flex flex-col transition-all duration-300 ${
            sidebarOpen ? "lg:pl-64" : "lg:pl-20"
          }`}
        >
          {/* Header */}
          <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between sticky top-0 z-30 shadow-2xs">
            <div className="flex items-center gap-3">
              <button
                onClick={() => setMobileDrawerOpen(true)}
                className="lg:hidden text-slate-500 hover:text-slate-800 p-1.5 rounded-lg border border-slate-200"
              >
                <Menu className="h-5 w-5" />
              </button>

              <div className="flex items-center gap-2">
                <Badge variant="outline" className="font-mono text-[#00A86B] bg-emerald-50 border-emerald-200 text-xs font-bold">
                  {partnerId}
                </Badge>
                <span className="text-xs font-bold text-slate-800 hidden sm:inline">{partnerName}</span>
              </div>
            </div>

            {/* Quick Wallet Summary in Header */}
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200/80 px-3 py-1.5 rounded-xl">
                <Wallet className="h-4 w-4 text-[#00A86B]" />
                <div className="text-right">
                  <span className="text-[10px] text-slate-500 block leading-none font-medium">Available</span>
                  <span className="text-xs font-black text-[#0B2545] leading-none mt-0.5 block">
                    ₹{balance.availableBalance.toLocaleString()}
                  </span>
                </div>
              </div>

              <Button
                size="sm"
                onClick={() => setWithdrawalModalOpen(true)}
                disabled={balance.availableBalance < 1000}
                className="bg-[#00A86B] hover:bg-[#008f5a] text-white text-xs h-8 px-3 rounded-lg font-bold shadow-2xs"
              >
                Request Payout
              </Button>
            </div>
          </header>

          {/* Main Body */}
          <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
            {loading ? (
              <div className="min-h-[50vh] flex flex-col items-center justify-center gap-3 text-slate-500">
                <Loader2 className="h-8 w-8 animate-spin text-[#00A86B]" />
                <p className="text-xs font-medium">Loading partner portal...</p>
              </div>
            ) : (
              children ?? <Outlet />
            )}
          </main>
        </div>

        {/* ── Withdrawal Modal ──────────────────────────────────────────────── */}
        <Dialog open={withdrawalModalOpen} onOpenChange={setWithdrawalModalOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="text-base font-bold text-[#0B2545] flex items-center gap-2">
                <Wallet className="h-5 w-5 text-[#00A86B]" />
                Request Commission Payout
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                Available withdrawable balance: <strong className="text-[#00A86B]">₹{balance.availableBalance.toLocaleString()}</strong> (Minimum payout: ₹1,000)
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleRequestPayout} className="space-y-4 py-2 text-xs">
              <div>
                <Label className="text-xs font-semibold text-slate-700">Withdrawal Amount (₹)</Label>
                <Input
                  type="number"
                  min="1000"
                  max={balance.availableBalance}
                  step="500"
                  value={withdrawAmount}
                  onChange={(e) => setWithdrawAmount(e.target.value)}
                  className="h-10 text-base font-bold mt-1 text-[#0B2545]"
                  required
                />
              </div>

              <div>
                <Label className="text-xs font-semibold text-slate-700">Payout Destination</Label>
                <div className="grid grid-cols-2 gap-2 mt-1.5">
                  <button
                    type="button"
                    onClick={() => setWithdrawMethod("bank")}
                    className={`p-2.5 rounded-xl border text-left transition-all ${
                      withdrawMethod === "bank"
                        ? "border-[#00A86B] bg-emerald-50/50 text-[#00A86B] font-bold"
                        : "border-slate-200 text-slate-600"
                    }`}
                  >
                    <span className="block text-xs">Bank Transfer</span>
                    <span className="text-[10px] text-slate-400 font-normal">
                      {bankDetails?.account_number ? maskAccountNumber(bankDetails.account_number) : "Add in Profile"}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setWithdrawMethod("upi")}
                    className={`p-2.5 rounded-xl border text-left transition-all ${
                      withdrawMethod === "upi"
                        ? "border-[#00A86B] bg-emerald-50/50 text-[#00A86B] font-bold"
                        : "border-slate-200 text-slate-600"
                    }`}
                  >
                    <span className="block text-xs">UPI VPA</span>
                    <span className="text-[10px] text-slate-400 font-normal">
                      {bankDetails?.upi_id || "Add in Profile"}
                    </span>
                  </button>
                </div>
              </div>

              <DialogFooter className="gap-2 sm:gap-0 pt-2">
                <Button variant="outline" size="sm" type="button" onClick={() => setWithdrawalModalOpen(false)} disabled={requestingWd}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  type="submit"
                  disabled={requestingWd || balance.availableBalance < 1000}
                  className="bg-[#00A86B] hover:bg-[#008f5a] text-white font-bold"
                >
                  {requestingWd ? "Submitting Request..." : "Confirm Payout Request"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* ── Bank Details Modal ────────────────────────────────────────────── */}
        <Dialog open={bankModalOpen} onOpenChange={setBankModalOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="text-base font-bold text-[#0B2545] flex items-center gap-2">
                <UserCheck className="h-5 w-5 text-[#00A86B]" />
                Update Bank &amp; Payout Details
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                Ensure account details match your registered PAN / legal identity.
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSaveBank} className="space-y-3 py-2 text-xs">
              <div>
                <Label className="text-[11px] font-semibold text-slate-700">Account Holder Name</Label>
                <Input
                  value={bankHolder}
                  onChange={(e) => setBankHolder(e.target.value)}
                  placeholder="e.g. Pavan Kumar"
                  className="h-9 text-xs mt-1"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-[11px] font-semibold text-slate-700">Bank Name</Label>
                  <Input
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder="e.g. State Bank of India"
                    className="h-9 text-xs mt-1"
                    required
                  />
                </div>
                <div>
                  <Label className="text-[11px] font-semibold text-slate-700">IFSC Code</Label>
                  <Input
                    value={bankIfsc}
                    onChange={(e) => setBankIfsc(e.target.value.toUpperCase())}
                    placeholder="SBIN0001234"
                    className="h-9 text-xs mt-1 font-mono uppercase"
                    required
                  />
                </div>
              </div>

              <div>
                <Label className="text-[11px] font-semibold text-slate-700">Account Number</Label>
                <Input
                  value={bankAccount}
                  onChange={(e) => setBankAccount(e.target.value)}
                  placeholder="Enter Bank Account Number"
                  className="h-9 text-xs mt-1 font-mono"
                  required
                />
              </div>

              <div>
                <Label className="text-[11px] font-semibold text-slate-700">UPI ID / VPA (Optional)</Label>
                <Input
                  value={bankUpi}
                  onChange={(e) => setBankUpi(e.target.value)}
                  placeholder="e.g. pavan@okhdfcbank"
                  className="h-9 text-xs mt-1 font-mono"
                />
              </div>

              <DialogFooter className="gap-2 sm:gap-0 pt-3">
                <Button variant="outline" size="sm" type="button" onClick={() => setBankModalOpen(false)} disabled={savingBank}>
                  Cancel
                </Button>
                <Button size="sm" type="submit" disabled={savingBank} className="bg-[#00A86B] hover:bg-[#008f5a] text-white">
                  {savingBank ? "Saving..." : "Save Bank Details"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </PartnerContext.Provider>
  );
}
