import React, { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Building2,
  Users2,
  CheckCircle2,
  Clock,
  IndianRupee,
  Wallet,
  Calendar,
  TrendingUp,
  AlertCircle,
  AlertTriangle,
  Sparkles,
  CreditCard,
  RotateCcw,
  Plus,
  Loader2,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  Info,
} from "lucide-react";
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";
import {
  type Client,
  type PartnerShopLead,
  type ReferralCommission,
  type ReferralPartner,
  type WithdrawalRequest,
} from "@/lib/admin-partner-supabase";
import {
  type ChartGranularity,
  type DashboardDatePreset,
  computeDateRangeWindow,
  computeSuperAdminAnalytics,
  resolveClientFiveStageIdx,
} from "@/lib/superadmin-dashboard";
import { type AdminTabKey } from "./AdminSidebar";

interface DashboardTabProps {
  clients: Client[];
  partners: ReferralPartner[];
  commissions: ReferralCommission[];
  withdrawals: WithdrawalRequest[];
  leads?: PartnerShopLead[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onNavigateTab: (tab: AdminTabKey, query?: Record<string, string>) => void;
  onOpenAddClient: () => void;
  onOpenAddPartner: () => void;
}

const DATE_PRESETS: { value: DashboardDatePreset; label: string }[] = [
  { value: "current_month", label: "Current Month" },
  { value: "last_3_months", label: "Last 3 Months" },
  { value: "last_6_months", label: "Last 6 Months" },
  { value: "last_1_year", label: "Last 1 Year" },
  { value: "custom", label: "Custom Date Range" },
  { value: "all_time", label: "All Time" },
];

export function DashboardTab({
  clients,
  partners,
  commissions,
  withdrawals,
  leads = [],
  loading = false,
  error = null,
  onRetry,
  onNavigateTab,
  onOpenAddClient,
  onOpenAddPartner,
}: DashboardTabProps) {
  const [preset, setPreset] = useState<DashboardDatePreset>("current_month");
  const [draftFrom, setDraftFrom] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
  });
  const [draftTo, setDraftTo] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const [appliedFrom, setAppliedFrom] = useState(draftFrom);
  const [appliedTo, setAppliedTo] = useState(draftTo);
  const [granularityMode, setGranularityMode] = useState<"auto" | ChartGranularity>("auto");
  const [selectedStageIdx, setSelectedStageIdx] = useState<number | null>(null);
  const [selectedBucket, setSelectedBucket] = useState<{
    bucket: string;
    bucketIso: string;
    newClients: number;
    newLeads: number;
    completedInstallations: number;
    paidSubscriptions: number;
    renewals: number;
  } | null>(null);

  const dateWindow = useMemo(
    () =>
      computeDateRangeWindow(
        preset,
        preset === "custom" ? appliedFrom : undefined,
        preset === "custom" ? appliedTo : undefined
      ),
    [preset, appliedFrom, appliedTo]
  );

  const effectiveGranularity =
    granularityMode === "auto" ? dateWindow.recommendedGranularity : granularityMode;

  const analytics = useMemo(
    () =>
      computeSuperAdminAnalytics({
        clients,
        leads,
        partners,
        commissions,
        withdrawals,
        window: dateWindow,
        granularity: effectiveGranularity,
      }),
    [clients, leads, partners, commissions, withdrawals, dateWindow, effectiveGranularity]
  );

  const pendingCommCount = commissions.filter((c) => c.status === "pending").length;
  const pendingWithdrawalCount = withdrawals.filter(
    (w) => w.status === "requested" || w.status === "under_review"
  ).length;

  const selectedStage = useMemo(
    () => analytics.stages.find((s) => s.stageIdx === selectedStageIdx) || null,
    [analytics.stages, selectedStageIdx]
  );

  const stageMatchingClients = useMemo(() => {
    if (!selectedStageIdx) return [];
    return clients.filter(
      (c) => !c.archived_at && resolveClientFiveStageIdx(c) === selectedStageIdx
    );
  }, [clients, selectedStageIdx]);

  const handleApplyCustomDates = () => {
    setAppliedFrom(draftFrom);
    setAppliedTo(draftTo);
    setPreset("custom");
  };

  const handleResetDateFilter = () => {
    const now = new Date();
    const first = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    setDraftFrom(first);
    setDraftTo(today);
    setAppliedFrom(first);
    setAppliedTo(today);
    setPreset("current_month");
    setSelectedBucket(null);
  };

  const kpiCards = [
    {
      label: "Total Clients",
      value: analytics.kpis.totalClients,
      sub: `Registered in ${dateWindow.label}`,
      icon: Building2,
      color: "text-blue-600",
      bg: "bg-blue-50",
      onClick: () => onNavigateTab("clients", { status: "all" }),
    },
    {
      label: "Active Clients",
      value: analytics.kpis.activeClients,
      sub: "Live operating businesses",
      icon: CheckCircle2,
      color: "text-emerald-600",
      bg: "bg-emerald-50",
      onClick: () => onNavigateTab("clients", { status: "active" }),
    },
    {
      label: "Demo / Trial Clients",
      value: analytics.kpis.demoTrialClients,
      sub: "Active evaluations",
      icon: Clock,
      color: "text-purple-600",
      bg: "bg-purple-50",
      onClick: () => onNavigateTab("clients", { status: "demo" }),
    },
    {
      label: "Paid Clients",
      value: analytics.kpis.paidClients,
      sub: `Settled in ${dateWindow.label}`,
      icon: CreditCard,
      color: "text-[#00A86B]",
      bg: "bg-emerald-50/80",
      onClick: () => onNavigateTab("clients", { status: "paid" }),
    },
    {
      label: "Pending Payment Clients",
      value: analytics.kpis.pendingPaymentClients,
      sub: "Awaiting payment settlement",
      icon: AlertCircle,
      color: "text-amber-600",
      bg: "bg-amber-50",
      onClick: () => onNavigateTab("clients", { status: "payment_pending" }),
    },
    {
      label: "Expired Subscriptions",
      value: analytics.kpis.expiredSubscriptions,
      sub: "Trial or plan expired",
      icon: AlertTriangle,
      color: "text-rose-600",
      bg: "bg-rose-50",
      onClick: () => onNavigateTab("clients", { status: "expired" }),
    },
    {
      label: "Upcoming Renewals",
      value: analytics.kpis.upcomingRenewals,
      sub: "Due within next 30 days",
      icon: Calendar,
      color: "text-sky-600",
      bg: "bg-sky-50",
      onClick: () => onNavigateTab("clients", { status: "renewal_due" }),
    },
    {
      label: "New Leads",
      value: analytics.kpis.newLeads,
      sub: `Partner leads (${dateWindow.label})`,
      icon: Sparkles,
      color: "text-indigo-600",
      bg: "bg-indigo-50",
      onClick: () => onNavigateTab("leads"),
    },
  ];

  const partnerMetrics = [
    {
      label: "Total Referral Partners",
      value: analytics.kpis.totalReferralPartners.toLocaleString("en-IN"),
      description: `Active valid referral partners (${analytics.kpis.totalRegisteredPartners} total registered)`,
      tooltip: "Counts verified active referral partners in the partner program. Suspended/pending applicants are excluded.",
      icon: Users2,
      iconColor: "text-indigo-500",
      valueColor: "text-slate-900",
      hoverBorder: "hover:border-indigo-300",
      onClick: () => onNavigateTab("partners"),
    },
    {
      label: "Total Commissions Earned",
      value: `₹${analytics.kpis.totalCommissionsEarned.toLocaleString("en-IN")}`,
      description: `Approved partner referral bonuses (${dateWindow.label})`,
      tooltip: "Sum of approved, available, and settled referral_commissions transactions within the selected period. Pending & reversed items are excluded.",
      icon: IndianRupee,
      iconColor: "text-emerald-600",
      valueColor: "text-slate-900",
      hoverBorder: "hover:border-emerald-300",
      onClick: () => onNavigateTab("commissions"),
    },
    {
      label: "Pending Partner Commissions",
      value: `₹${analytics.kpis.pendingPartnerCommissions.toLocaleString("en-IN")}`,
      description: "Approved unpaid commission liabilities owed to partners",
      tooltip: "Approved partner commissions not yet settled via completed withdrawal payouts. Reconciled against completed payouts to prevent double counting.",
      icon: Wallet,
      iconColor: "text-rose-500",
      valueColor: "text-rose-600",
      hoverBorder: "hover:border-rose-300",
      onClick: () => onNavigateTab("withdrawals"),
    },
    {
      label: "Commissions Paid",
      value: `₹${analytics.kpis.commissionsPaid.toLocaleString("en-IN")}`,
      description: `Completed payout transactions (${dateWindow.label})`,
      tooltip: "Sum of withdrawal_requests in 'paid' status only (UTR settled). Requested, processing, and rejected payouts are excluded.",
      icon: CheckCircle2,
      iconColor: "text-sky-600",
      valueColor: "text-sky-700",
      hoverBorder: "hover:border-sky-300",
      onClick: () => onNavigateTab("withdrawals"),
    },
  ];

  return (
    <div className="space-y-6 min-w-0 w-full">
      {/* Header + Right-Aligned Responsive Date Range Filter */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 min-w-0">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">Dashboard</h1>
          <p className="text-xs text-slate-500 mt-0.5 break-words">
            Real-time overview of RSP MediBill subscriptions, 5-stage installations, and referral partner program ({dateWindow.label})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 justify-start lg:justify-end w-full lg:w-auto">
          <Select
            value={preset}
            onValueChange={(v) => {
              setPreset(v as DashboardDatePreset);
              setSelectedBucket(null);
            }}
          >
            <SelectTrigger className="h-9 w-full sm:w-[180px] bg-white border-slate-200 text-xs font-medium text-slate-700 shadow-2xs">
              <div className="flex items-center gap-1.5 truncate">
                <Calendar className="h-3.5 w-3.5 text-[#003B6F] shrink-0" />
                <SelectValue />
              </div>
            </SelectTrigger>
            <SelectContent align="end">
              {DATE_PRESETS.map((p) => (
                <SelectItem key={p.value} value={p.value} className="text-xs">
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {preset === "custom" && (
            <div className="flex flex-wrap items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 shadow-2xs w-full sm:w-auto">
              <span className="text-[11px] font-semibold text-slate-500">From</span>
              <Input
                type="date"
                aria-label="From Date"
                value={draftFrom}
                onChange={(e) => setDraftFrom(e.target.value)}
                className="h-7 w-full sm:w-[130px] text-xs px-2 border-slate-200"
              />
              <span className="text-[11px] font-semibold text-slate-500">To</span>
              <Input
                type="date"
                aria-label="To Date"
                value={draftTo}
                onChange={(e) => setDraftTo(e.target.value)}
                className="h-7 w-full sm:w-[130px] text-xs px-2 border-slate-200"
              />
              <div className="flex items-center gap-1 w-full sm:w-auto justify-end pt-1 sm:pt-0">
                <Button
                  size="sm"
                  onClick={handleApplyCustomDates}
                  className="h-7 px-2.5 text-xs bg-[#003B6F] hover:bg-[#002b52] text-white"
                >
                  Apply
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={handleResetDateFilter}
                  className="h-7 px-2 text-xs text-slate-600"
                >
                  <RotateCcw className="h-3 w-3 mr-1" />
                  Reset
                </Button>
              </div>
            </div>
          )}

          {preset !== "current_month" && preset !== "custom" && (
            <Button
              size="sm"
              variant="outline"
              onClick={handleResetDateFilter}
              className="h-9 text-xs text-slate-600 bg-white border-slate-200"
            >
              <RotateCcw className="h-3.5 w-3.5 mr-1" />
              Reset
            </Button>
          )}
        </div>
      </div>

      {/* Error State Banner */}
      {error && (
        <Card className="border-rose-200 bg-rose-50/60 min-w-0">
          <CardContent className="p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 text-xs text-rose-800 min-w-0">
              <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
              <span className="break-words">Failed to refresh live dashboard records: {error}</span>
            </div>
            {onRetry && (
              <Button size="sm" variant="outline" onClick={onRetry} className="h-7 text-xs bg-white shrink-0">
                Retry
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {/* 8 Primary Client KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 min-w-0">
        {kpiCards.map((k) => {
          const Icon = k.icon;
          return (
            <Card
              key={k.label}
              onClick={k.onClick}
              className="border-slate-200/80 shadow-2xs hover:shadow-md hover:border-slate-300 transition-all cursor-pointer bg-white min-w-0 overflow-hidden"
            >
              <CardContent className="p-4 flex items-center justify-between gap-2">
                <div className="space-y-1 min-w-0">
                  <p className="text-[11px] font-semibold text-slate-500 truncate">{k.label}</p>
                  <div className="text-2xl font-bold text-slate-900 tabular-nums">
                    {loading ? "..." : k.value}
                  </div>
                  <p className="text-[10px] text-slate-400 truncate">{k.sub}</p>
                </div>
                <div
                  className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${k.bg} ${k.color}`}
                >
                  <Icon className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Referral Partner Program Accounting Metrics (NOT RSP Company Revenue) */}
      <div className="space-y-2.5 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
            <Users2 className="h-3.5 w-3.5 text-indigo-600" />
            Referral Partner Commissions &amp; Payouts
          </h2>
          <span className="text-[11px] text-slate-400">
            Partner liability &amp; payout ledger only (separate from RSP MediBill company revenue)
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 min-w-0">
          {partnerMetrics.map((m) => {
            const Icon = m.icon;
            return (
              <Card
                key={m.label}
                title={m.tooltip}
                onClick={m.onClick}
                className={`border-slate-200/80 shadow-2xs ${m.hoverBorder} cursor-pointer bg-white min-w-0 overflow-hidden transition-colors`}
              >
                <CardContent className="p-3.5 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-slate-600 flex items-center gap-1">
                        <span className="truncate">{m.label}</span>
                        <span title={m.tooltip} className="inline-flex text-slate-400 hover:text-slate-600 shrink-0">
                          <Info className="h-3 w-3" />
                        </span>
                      </p>
                      <div className={`text-lg font-bold tabular-nums mt-0.5 ${m.valueColor}`}>
                        {loading ? "..." : m.value}
                      </div>
                    </div>
                    <Icon className={`h-4 w-4 shrink-0 mt-0.5 ${m.iconColor}`} />
                  </div>
                  <p className="text-[10px] text-slate-400 leading-snug">{m.description}</p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      {/* Main Analytics Row: Growth Chart + Original 5-Stage Installation Pipeline */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 min-w-0">
        {/* Client Growth & Installations Chart */}
        <Card className="lg:col-span-7 border-slate-200/80 shadow-2xs bg-white min-w-0 overflow-hidden">
          <CardHeader className="pb-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="min-w-0">
              <CardTitle className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-[#00A86B] shrink-0" />
                <span className="truncate">Client Growth &amp; Installations</span>
              </CardTitle>
              <p className="text-[11px] text-slate-500">
                Real-time breakdown across clients, leads, Stage 4–5 completions, paid plans, and renewals
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-0.5 rounded-lg self-start sm:self-auto shrink-0">
              {(["auto", "day", "week", "month"] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGranularityMode(g)}
                  className={`px-2 py-1 rounded-md text-[10px] font-semibold capitalize transition-colors cursor-pointer ${
                    granularityMode === g
                      ? "bg-white text-[#003B6F] shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {g === "auto" ? `Auto (${effectiveGranularity})` : g}
                </button>
              ))}
            </div>
          </CardHeader>

          <CardContent className="pt-2 min-w-0">
            {loading ? (
              <div className="h-64 flex flex-col items-center justify-center text-slate-400 gap-2 text-xs">
                <Loader2 className="h-6 w-6 animate-spin text-[#00A86B]" />
                Aggregating growth metrics...
              </div>
            ) : analytics.series.length === 0 ? (
              <div className="h-64 flex flex-col items-center justify-center text-slate-400 gap-1.5 text-xs bg-slate-50 rounded-lg border border-dashed border-slate-200">
                <TrendingUp className="h-6 w-6 text-slate-300" />
                <p className="font-semibold text-slate-600">No growth activity in {dateWindow.label}</p>
                <p className="text-[11px]">Try expanding the date range or switching to All Time.</p>
              </div>
            ) : (
              <div className="h-64 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={analytics.series}
                    margin={{ top: 8, right: 12, left: -18, bottom: 0 }}
                    onClick={(state: any) => {
                      if (state?.activePayload?.[0]?.payload) {
                        setSelectedBucket(state.activePayload[0].payload);
                      }
                    }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis
                      dataKey="bucket"
                      tick={{ fontSize: 10, fill: "#64748B" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 10, fill: "#64748B" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        fontSize: "11px",
                        borderRadius: "8px",
                        borderColor: "#E2E8F0",
                        boxShadow: "0 4px 12px rgba(15, 23, 42, 0.08)",
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: "11px", paddingTop: "8px" }} />
                    <Bar
                      dataKey="newClients"
                      name="New Clients"
                      fill="#2563EB"
                      radius={[4, 4, 0, 0]}
                      barSize={16}
                    />
                    <Line
                      type="monotone"
                      dataKey="newLeads"
                      name="New Leads"
                      stroke="#8B5CF6"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="completedInstallations"
                      name="Completed Installations"
                      stroke="#00A86B"
                      strokeWidth={2.5}
                      dot={{ r: 3 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="paidSubscriptions"
                      name="Paid Subscriptions"
                      stroke="#F59E0B"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="renewals"
                      name="Renewals"
                      stroke="#0EA5E9"
                      strokeWidth={2}
                      strokeDasharray="4 4"
                      dot={{ r: 2.5 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}

            {selectedBucket && (
              <div className="mt-3 p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-bold text-[#003B6F]">{selectedBucket.bucket}</span>
                  <span>New Clients: <strong>{selectedBucket.newClients}</strong></span>
                  <span>Leads: <strong>{selectedBucket.newLeads}</strong></span>
                  <span>Installed: <strong>{selectedBucket.completedInstallations}</strong></span>
                  <span>Paid: <strong>{selectedBucket.paidSubscriptions}</strong></span>
                  <span>Renewals: <strong>{selectedBucket.renewals}</strong></span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onNavigateTab("clients", { status: "all" })}
                    className="h-6 text-[11px] px-2 bg-white"
                  >
                    View Clients
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setSelectedBucket(null)}
                    className="h-6 text-[11px] px-1.5 text-slate-500"
                  >
                    Dismiss
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Original 5-Stage Installation Pipeline (Stage 1–5) */}
        <Card className="lg:col-span-5 border-slate-200/80 shadow-2xs bg-white min-w-0 overflow-hidden">
          <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2">
            <div className="min-w-0">
              <CardTitle className="text-sm font-bold text-slate-900">
                Installation Pipeline (Stage 1–5)
              </CardTitle>
              <p className="text-[11px] text-slate-500">
                Original 5-stage workflow • Click any stage to inspect matching clients
              </p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onNavigateTab("installations")}
              className="text-[11px] text-[#003B6F] h-7 px-2 shrink-0"
            >
              Open Pipeline →
            </Button>
          </CardHeader>

          <CardContent className="pt-2 space-y-2.5">
            {analytics.stages.map((st) => (
              <button
                key={st.stageIdx}
                type="button"
                onClick={() => setSelectedStageIdx(st.stageIdx)}
                className="w-full text-left p-2.5 rounded-lg border border-slate-200 hover:border-[#003B6F]/50 hover:bg-slate-50/80 transition-all cursor-pointer group min-w-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Badge
                      variant="outline"
                      className="text-[10px] font-bold bg-slate-50 text-slate-600 border-slate-200 shrink-0"
                    >
                      Stage {st.stageIdx}
                    </Badge>
                    <span className="text-xs font-semibold text-slate-800 truncate group-hover:text-[#003B6F]">
                      {st.name}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {dateWindow.prevStart && (
                      <span
                        className={`inline-flex items-center text-[10px] font-semibold ${
                          st.delta > 0
                            ? "text-emerald-600"
                            : st.delta < 0
                            ? "text-rose-600"
                            : "text-slate-400"
                        }`}
                        title={`Previous period: ${st.prevCount}`}
                      >
                        {st.delta > 0 ? (
                          <>
                            <ArrowUpRight className="h-3 w-3" />+{st.delta}
                          </>
                        ) : st.delta < 0 ? (
                          <>
                            <ArrowDownRight className="h-3 w-3" />
                            {st.delta}
                          </>
                        ) : (
                          <>
                            <Minus className="h-2.5 w-2.5 mr-0.5" />0
                          </>
                        )}
                      </span>
                    )}
                    <span className="text-sm font-extrabold text-slate-900 tabular-nums">
                      {st.count}
                    </span>
                    <span className="text-[10px] font-bold text-slate-500 w-10 text-right tabular-nums">
                      {st.completionPct}%
                    </span>
                  </div>
                </div>
                <div className="w-full h-1.5 bg-slate-100 rounded-full mt-2 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${Math.min(100, Math.max(st.count > 0 ? 8 : 0, st.completionPct))}%`,
                      backgroundColor: st.color,
                    }}
                  />
                </div>
              </button>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Quick Action Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 min-w-0">
        <Card className="border-slate-200/80 shadow-2xs bg-white min-w-0">
          <CardContent className="p-4 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 truncate">Pending Commission Approvals</p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {pendingCommCount} pending verification item{pendingCommCount === 1 ? "" : "s"}
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onNavigateTab("commissions")}
              className="text-xs h-8 shrink-0"
            >
              Review
            </Button>
          </CardContent>
        </Card>

        <Card className="border-slate-200/80 shadow-2xs bg-white min-w-0">
          <CardContent className="p-4 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 truncate">Withdrawal Payout Queue</p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {pendingWithdrawalCount} partner payout{pendingWithdrawalCount === 1 ? "" : "s"} pending
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onNavigateTab("withdrawals")}
              className="text-xs h-8 shrink-0"
            >
              Process
            </Button>
          </CardContent>
        </Card>

        <Card className="border-slate-200/80 shadow-2xs bg-white min-w-0">
          <CardContent className="p-4 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 truncate">Client &amp; Partner Onboarding</p>
              <p className="text-[11px] text-slate-500 mt-0.5">Register retailer, supplier or partner</p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                size="sm"
                onClick={onOpenAddClient}
                className="text-xs h-8 bg-[#00A86B] hover:bg-[#008f5a] text-white gap-1"
              >
                <Plus className="h-3.5 w-3.5" />
                Client
              </Button>
              <Button size="sm" variant="outline" onClick={onOpenAddPartner} className="text-xs h-8">
                Partner
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Stage 1–5 Drilldown Dialog */}
      <Dialog open={selectedStageIdx !== null} onOpenChange={(o) => !o && setSelectedStageIdx(null)}>
        <DialogContent className="max-w-[calc(100vw-1.5rem)] sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900">
              {selectedStage
                ? `Stage ${selectedStage.stageIdx}: ${selectedStage.name}`
                : "Pipeline Stage Details"}
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              {selectedStage
                ? `${stageMatchingClients.length} active client record${stageMatchingClients.length === 1 ? "" : "s"} currently in Stage ${selectedStage.stageIdx} (${selectedStage.completionPct}% share in pipeline).`
                : ""}
            </DialogDescription>
          </DialogHeader>

          <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
            {stageMatchingClients.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                No non-archived clients currently in this stage.
              </div>
            ) : (
              stageMatchingClients.map((c) => (
                <div key={c.id} className="p-3 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">{c.shop_name}</div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {c.id} &bull; {c.owner_name} ({c.phone})
                    </div>
                  </div>
                  <Badge variant="outline" className="text-[10px] shrink-0 capitalize">
                    {c.account_status}
                  </Badge>
                </div>
              ))
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" size="sm" onClick={() => setSelectedStageIdx(null)}>
              Close
            </Button>
            {selectedStageIdx !== null && (
              <Button
                size="sm"
                className="bg-[#003B6F] hover:bg-[#002b52] text-white"
                onClick={() => {
                  const idx = selectedStageIdx;
                  setSelectedStageIdx(null);
                  onNavigateTab("clients", { status: "all", stage: String(idx) });
                }}
              >
                Filter in Clients Table
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
