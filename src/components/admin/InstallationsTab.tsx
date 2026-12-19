import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import {
  Wrench,
  CheckCircle2,
  ArrowRight,
  XCircle,
  Calendar,
  MapPin,
  Phone,
  UserCheck,
  IndianRupee,
  RefreshCw,
} from "lucide-react";
import type {
  Client,
  ReferralCommission,
  PartnerWalletTransaction,
  SubscriptionPayment,
  SubscriptionCoupon,
  SubscriptionCouponRedemption,
  SubscriptionPlan,
  ReferralPartner,
} from "@/lib/admin-partner-supabase";
import { PaymentDetailsModal } from "@/components/admin/PaymentDetailsModal";
import {
  INSTALLATION_PIPELINE_5_STAGES,
  resolveClientFiveStageIdx,
  advanceInstallationStage5,
  filterClientsByInstallationsDateRange,
  getAvailableStageTransitions5,
  isClientSubscriptionPaymentConfirmed,
  resolveStage5BonusStatus,
  type InstallationsDatePreset,
} from "@/lib/superadmin-dashboard";

interface InstallationsTabProps {
  clients: Client[];
  commissions?: ReferralCommission[];
  walletTransactions?: PartnerWalletTransaction[];
  subscriptionPayments?: SubscriptionPayment[];
  coupons?: SubscriptionCoupon[];
  couponRedemptions?: SubscriptionCouponRedemption[];
  plans?: SubscriptionPlan[];
  partners?: ReferralPartner[];
  onRefresh: () => void;
}

const DATE_PRESETS: { key: InstallationsDatePreset; label: string }[] = [
  { key: "all_time", label: "All Time" },
  { key: "today", label: "Today" },
  { key: "this_week", label: "This Week" },
  { key: "current_month", label: "Current Month" },
  { key: "previous_month", label: "Previous Month" },
  { key: "last_3_months", label: "Last 3 Months" },
  { key: "last_6_months", label: "Last 6 Months" },
  { key: "custom", label: "Custom Range" },
];

export function InstallationsTab({
  clients,
  commissions = [],
  walletTransactions = [],
  subscriptionPayments = [],
  coupons = [],
  couponRedemptions = [],
  plans = [],
  partners = [],
  onRefresh,
}: InstallationsTabProps) {
  const [datePreset, setDatePreset] = useState<InstallationsDatePreset>("all_time");
  const [customFromInput, setCustomFromInput] = useState("");
  const [customToInput, setCustomToInput] = useState("");
  const [appliedFrom, setAppliedFrom] = useState("");
  const [appliedTo, setAppliedTo] = useState("");

  const [selectedStageIdx, setSelectedStageIdx] = useState<number | "all">("all");
  const [search, setSearch] = useState("");

  // Compact Change Stage modal state
  const [stageClient, setStageClient] = useState<Client | null>(null);
  const [targetStageIdx, setTargetStageIdx] = useState<number | null>(null);
  const [technician, setTechnician] = useState("");
  const [stageNotes, setStageNotes] = useState("");
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [savingStage, setSavingStage] = useState(false);
  const [paymentModalClient, setPaymentModalClient] = useState<Client | null>(null);

  const partnerMap = useMemo(() => {
    const map = new Map<string, ReferralPartner>();
    partners.forEach((p) => map.set(p.id, p));
    return map;
  }, [partners]);

  const { range: activeDateRange, clients: dateFilteredClients } = useMemo(
    () =>
      filterClientsByInstallationsDateRange(
        clients,
        datePreset,
        appliedFrom,
        appliedTo
      ),
    [clients, datePreset, appliedFrom, appliedTo]
  );

  const totalFilteredCount = dateFilteredClients.length;
  const cancelledCount = useMemo(
    () => dateFilteredClients.filter((c) => resolveClientFiveStageIdx(c) === 0).length,
    [dateFilteredClients]
  );

  // Stage 5 bonus breakdown grounded in real DB rows (subscription_payments + commissions + walletTransactions)
  const stage5BonusStats = useMemo(() => {
    let qualifiedPartnerShops = 0;
    let credited = 0;
    let pending = 0;
    let uncredited = 0;
    let paid = 0;
    let paymentPending = 0;

    for (const c of dateFilteredClients) {
      const b = resolveStage5BonusStatus(
        c,
        commissions,
        walletTransactions,
        subscriptionPayments,
        plans
      );
      if (b.status === "paid") {
        qualifiedPartnerShops++;
        paid++;
      } else if (b.status === "credited") {
        qualifiedPartnerShops++;
        credited++;
      } else if (b.status === "pending") {
        qualifiedPartnerShops++;
        pending++;
      } else if (b.status === "qualified_uncredited") {
        qualifiedPartnerShops++;
        uncredited++;
      } else if (b.status === "payment_pending") {
        paymentPending++;
      }
    }
    return { qualifiedPartnerShops, credited, pending, uncredited, paid, paymentPending };
  }, [dateFilteredClients, commissions, walletTransactions, subscriptionPayments, plans]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dateFilteredClients.filter((c) => {
      const fiveIdx = resolveClientFiveStageIdx(c);
      const partnerName = c.partner_id
        ? (partnerMap.get(c.partner_id)?.name || c.partner_id).toLowerCase()
        : "";
      const matchSearch =
        !q ||
        c.shop_name.toLowerCase().includes(q) ||
        c.owner_name.toLowerCase().includes(q) ||
        (c.phone || "").toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q) ||
        partnerName.includes(q);
      const matchStage = selectedStageIdx === "all" || fiveIdx === selectedStageIdx;
      return matchSearch && matchStage;
    });
  }, [dateFilteredClients, search, selectedStageIdx, partnerMap]);

  const openChangeStageModal = (client: Client) => {
    const currIdx = resolveClientFiveStageIdx(client);
    const transitions = getAvailableStageTransitions5(currIdx);
    const preferredNext = transitions.find((t) => t.kind === "next") || transitions[0] || null;
    setStageClient(client);
    setTargetStageIdx(preferredNext ? preferredNext.idx : null);
    setTechnician("");
    setStageNotes("");
    setConfirmChecked(false);
  };

  const handleConfirmStageSave = async () => {
    if (!stageClient || targetStageIdx === null) return;
    const currIdx = resolveClientFiveStageIdx(stageClient);
    const transitions = getAvailableStageTransitions5(currIdx);
    const selectedOption = transitions.find((t) => t.idx === targetStageIdx);
    if (!selectedOption) {
      toast.error("Invalid transition selected. Sequential transitions only.");
      return;
    }
    if (!confirmChecked) {
      toast.error("Please tick the confirmation checkbox before saving.");
      return;
    }

    setSavingStage(true);
    try {
      await advanceInstallationStage5(
        stageClient.id,
        selectedOption.idx,
        stageNotes.trim() || `Updated from Stage ${currIdx} to ${selectedOption.label}`,
        technician.trim()
      );
      toast.success(`Updated ${stageClient.shop_name} to ${selectedOption.label}`);
      const movedClient = stageClient;
      const reachedStage5 = selectedOption.idx === 5;
      const alreadyPaid = isClientSubscriptionPaymentConfirmed(movedClient, subscriptionPayments, plans);
      setStageClient(null);
      setTargetStageIdx(null);
      setConfirmChecked(false);
      onRefresh();
      if (reachedStage5 && !alreadyPaid) {
        toast.info(`Opening Payment Details for ${movedClient.shop_name} to verify subscription payment.`);
        setPaymentModalClient(movedClient);
      }
    } catch (e: any) {
      toast.error(`Stage update failed: ${e.message}`);
    } finally {
      setSavingStage(false);
    }
  };

  const activeModalTransitions = stageClient
    ? getAvailableStageTransitions5(resolveClientFiveStageIdx(stageClient))
    : [];

  return (
    <div className="space-y-5 min-w-0">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <Wrench className="h-5 w-5 text-[#00A86B]" />
            5-Stage Client Installation Pipeline
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Sequential onboarding workflow (1: New Registration → 5: Active Customer). Stage 5 referral bonus (₹1,000) is credited only after a verified paid subscription.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={onRefresh}
          className="h-8 text-xs gap-1.5 self-start sm:self-auto"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh Pipeline
        </Button>
      </div>

      {/* Date Filter Toolbar */}
      <Card className="border-slate-200 shadow-xs">
        <CardContent className="p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <Calendar className="h-3.5 w-3.5 text-[#00A86B]" />
              <span>Filter by Registration Date:</span>
              <Badge variant="outline" className="text-[11px] bg-slate-50">
                {activeDateRange.label}
              </Badge>
            </div>
            <span className="text-[11px] text-slate-500">
              Showing {totalFilteredCount} of {clients.filter((c) => !c.archived_at).length} active shops
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {DATE_PRESETS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => setDatePreset(p.key)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${datePreset === p.key
                  ? "bg-[#00A86B] text-white"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {datePreset === "custom" && (
            <div className="flex flex-wrap items-end gap-2 pt-1 border-t border-slate-100">
              <div>
                <label className="block text-[10px] font-semibold text-slate-500 uppercase">From</label>
                <input
                  type="date"
                  value={customFromInput}
                  onChange={(e) => setCustomFromInput(e.target.value)}
                  className="text-xs px-2 py-1 border border-slate-200 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-500 uppercase">To</label>
                <input
                  type="date"
                  value={customToInput}
                  onChange={(e) => setCustomToInput(e.target.value)}
                  className="text-xs px-2 py-1 border border-slate-200 rounded-md"
                />
              </div>
              <Button
                size="sm"
                className="h-7 text-xs bg-[#00A86B] hover:bg-[#00945E]"
                onClick={() => {
                  setAppliedFrom(customFromInput);
                  setAppliedTo(customToInput);
                }}
              >
                Apply
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={() => {
                  setCustomFromInput("");
                  setCustomToInput("");
                  setAppliedFrom("");
                  setAppliedTo("");
                  setDatePreset("all_time");
                }}
              >
                Reset
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 5 Stages Summary Ribbon */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {INSTALLATION_PIPELINE_5_STAGES.map((s) => {
          const count = dateFilteredClients.filter(
            (c) => resolveClientFiveStageIdx(c) === s.idx
          ).length;
          const pct = totalFilteredCount > 0 ? Math.round((count / totalFilteredCount) * 100) : 0;
          const isSelected = selectedStageIdx === s.idx;

          return (
            <button
              key={s.key}
              type="button"
              onClick={() => setSelectedStageIdx(isSelected ? "all" : s.idx)}
              className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer flex flex-col justify-between ${isSelected
                ? "bg-[#00A86B] text-white border-[#00A86B] shadow-md"
                : "bg-white text-slate-800 border-slate-200 hover:border-[#00A86B]/50 hover:shadow-xs"
                }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <span
                    className={`text-[10px] font-bold uppercase tracking-wider ${isSelected ? "text-emerald-100" : "text-slate-400"
                      }`}
                  >
                    Stage {s.idx}
                  </span>
                  <span className="text-lg font-extrabold tabular-nums">{count}</span>
                </div>
                <p className="text-xs font-bold mt-1 leading-tight">{s.name}</p>
                <p
                  className={`text-[11px] mt-1 leading-snug ${isSelected ? "text-emerald-50" : "text-slate-500"
                    }`}
                >
                  {s.description}
                </p>
              </div>

              <div className="mt-2.5 pt-2 border-t border-black/10 space-y-1">
                <div className="flex items-center justify-between text-[10px] font-bold">
                  <span className={isSelected ? "text-emerald-100" : "text-slate-400"}>
                    Share of filtered
                  </span>
                  <span className="tabular-nums">{pct}%</span>
                </div>

                {s.idx === 5 && (
                  <div
                    className={`text-[10px] leading-tight pt-1 ${isSelected ? "text-emerald-50" : "text-slate-600"
                      }`}
                  >
                    <div className="font-bold text-[9px] uppercase tracking-wider">
                      ₹1,000 Partner Bonus Milestone
                    </div>
                    <div className="flex flex-wrap gap-x-2 gap-y-0.5 mt-0.5 text-[10px]">
                      <span>Paid-Verified: {stage5BonusStats.qualifiedPartnerShops}</span>
                      <span>Credited: {stage5BonusStats.credited}</span>
                      <span>Unpaid S5: {stage5BonusStats.paymentPending}</span>
                      <span>Paid Out: {stage5BonusStats.paid}</span>
                    </div>
                  </div>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Terminal Stage 0: Cancelled / Rejected */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 px-3.5 bg-rose-50/70 border border-rose-200/80 rounded-lg text-xs">
        <span className="font-semibold text-rose-800 flex items-center gap-1.5">
          <XCircle className="h-4 w-4 text-rose-500 shrink-0" />
          Stage 0 – Cancelled / Rejected ({cancelledCount} Shops in {activeDateRange.label})
        </span>
        <button
          type="button"
          onClick={() => setSelectedStageIdx(selectedStageIdx === 0 ? "all" : 0)}
          className={`text-[11px] font-bold px-2.5 py-1 rounded cursor-pointer transition-colors ${selectedStageIdx === 0
            ? "bg-rose-600 text-white"
            : "text-rose-700 hover:bg-rose-100"
            }`}
        >
          {selectedStageIdx === 0 ? "Showing Cancelled (Clear)" : "View Cancelled Shops"}
        </button>
      </div>

      {/* Pipeline List */}
      <Card className="border-slate-200 shadow-xs">
        <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <CardTitle className="text-xs font-bold text-slate-700 uppercase tracking-wider">
            Active Onboarding Pipeline ({filtered.length} Shops)
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              placeholder="Search shop, owner, mobile, ID, partner..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="text-xs px-2.5 py-1.5 border border-slate-200 rounded-md w-full sm:w-64"
            />
            {selectedStageIdx !== "all" && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setSelectedStageIdx("all")}
                className="text-xs text-blue-600 h-7"
              >
                Clear Stage Filter
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              No shops match this filter criteria.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filtered.map((client) => {
                const fiveIdx = resolveClientFiveStageIdx(client);
                const stageDef =
                  INSTALLATION_PIPELINE_5_STAGES.find((s) => s.idx === fiveIdx) || null;
                const partner = client.partner_id ? partnerMap.get(client.partner_id) : null;
                const paymentConfirmed = isClientSubscriptionPaymentConfirmed(
                  client,
                  subscriptionPayments,
                  plans
                );
                const bonusStatus = resolveStage5BonusStatus(
                  client,
                  commissions,
                  walletTransactions,
                  subscriptionPayments,
                  plans
                );

                return (
                  <div
                    key={client.id}
                    className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] font-semibold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                          {client.id}
                        </span>
                        <span className="font-bold text-sm text-slate-900 truncate">
                          {client.shop_name}
                        </span>
                        <Badge
                          className={
                            fiveIdx === 5
                              ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                              : fiveIdx === 0
                                ? "bg-rose-100 text-rose-800 border-rose-200"
                                : "bg-blue-100 text-blue-800 border-blue-200"
                          }
                          variant="outline"
                        >
                          {fiveIdx === 0
                            ? "Stage 0: Cancelled / Rejected"
                            : `Stage ${fiveIdx}: ${stageDef?.name || client.installation_status}`}
                        </Badge>
                        {paymentConfirmed ? (
                          <Badge
                            variant="outline"
                            className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]"
                          >
                            Payment Verified
                          </Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            className="bg-amber-50 text-amber-700 border-amber-200 text-[10px]"
                          >
                            {client.account_status === "demo" ? "Demo / Unpaid" : "Payment Pending"}
                          </Badge>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                        <span className="flex items-center gap-1">
                          <UserCheck className="h-3.5 w-3.5 text-slate-400" />
                          {client.owner_name}
                        </span>
                        <span className="flex items-center gap-1">
                          <Phone className="h-3.5 w-3.5 text-slate-400" />
                          {client.phone}
                        </span>
                        {(client.city || client.state) && (
                          <span className="flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5 text-slate-400" />
                            {[client.city, client.state].filter(Boolean).join(", ")}
                          </span>
                        )}
                        <span className="text-slate-500">
                          Partner:{" "}
                          <strong className="text-slate-700">
                            {partner ? `${partner.name} (${partner.id})` : client.partner_id || "Direct"}
                          </strong>
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Badge
                        variant="outline"
                        className={`text-[11px] gap-1 ${bonusStatus.status === "credited" || bonusStatus.status === "paid"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : bonusStatus.status === "reconciliation_required"
                            ? "bg-rose-50 text-rose-700 border-rose-200"
                            : "bg-slate-50 text-slate-600 border-slate-200"
                          }`}
                      >
                        <IndianRupee className="h-3 w-3" />
                        {bonusStatus.label}
                      </Badge>

                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs gap-1"
                        onClick={() => openChangeStageModal(client)}
                      >
                        Change Stage
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Button>

                      {fiveIdx === 5 && !paymentConfirmed && (
                        <Button
                          size="sm"
                          className="h-8 text-xs bg-[#00A86B] hover:bg-[#00945E]"
                          onClick={() => setPaymentModalClient(client)}
                        >
                          Enter Payment
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Change Stage Modal */}
      <Dialog open={Boolean(stageClient)} onOpenChange={(open) => !open && setStageClient(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-bold flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-[#00A86B]" />
              Update Installation Stage
            </DialogTitle>
          </DialogHeader>

          {stageClient && (
            <div className="space-y-3 text-xs">
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-bold text-slate-900">
                  {stageClient.shop_name} ({stageClient.id})
                </div>
                <div className="text-slate-600">
                  Current Stage: Stage {resolveClientFiveStageIdx(stageClient)}
                </div>
                <div className="text-slate-600">
                  Payment Status:{" "}
                  {isClientSubscriptionPaymentConfirmed(stageClient, subscriptionPayments, plans)
                    ? "Verified Paid Subscription"
                    : "Unpaid / Demo (Stage 5 will NOT auto-activate billing or credit bonus)"}
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Select Target Stage
                </label>
                <select
                  value={targetStageIdx ?? ""}
                  onChange={(e) => setTargetStageIdx(Number(e.target.value))}
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-md text-xs bg-white"
                >
                  {activeModalTransitions.map((opt) => (
                    <option key={opt.idx} value={opt.idx}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Technician / Coordinator (Optional)
                </label>
                <input
                  type="text"
                  value={technician}
                  onChange={(e) => setTechnician(e.target.value)}
                  placeholder="Technician name"
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md text-xs"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={stageNotes}
                  onChange={(e) => setStageNotes(e.target.value)}
                  placeholder="Installation or verification remarks..."
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md text-xs"
                />
              </div>

              <label className="flex items-start gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={confirmChecked}
                  onChange={(e) => setConfirmChecked(e.target.checked)}
                  className="mt-0.5"
                />
                <span className="text-slate-700">
                  I confirm this installation stage transition for{" "}
                  <strong>{stageClient.shop_name}</strong>.
                </span>
              </label>
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setStageClient(null)}
              disabled={savingStage}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="bg-[#00A86B] hover:bg-[#00945E]"
              onClick={handleConfirmStageSave}
              disabled={savingStage || targetStageIdx === null || !confirmChecked}
            >
              {savingStage ? "Saving..." : "Confirm & Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PaymentDetailsModal
        open={Boolean(paymentModalClient)}
        onOpenChange={(open) => !open && setPaymentModalClient(null)}
        client={paymentModalClient}
        mode="initial"
        plans={plans}
        partners={partners}
        subscriptionPayments={subscriptionPayments}
        coupons={coupons}
        couponRedemptions={couponRedemptions}
        onSuccess={onRefresh}
      />
    </div>
  );
}
