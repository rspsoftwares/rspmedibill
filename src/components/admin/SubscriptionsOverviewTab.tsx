import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  CreditCard,
  IndianRupee,
  Tag,
  Plus,
  Download,
  CheckCircle2,
  XCircle,
  Clock,
  Calendar,
} from "lucide-react";
import {
  type Client,
  type ReferralPartner,
  type SubscriptionPlan,
  type SubscriptionPayment,
  type SubscriptionCoupon,
  type SubscriptionCouponRedemption,
  createSubscriptionCoupon,
  toggleSubscriptionCouponActive,
  rejectSubscriptionPayment,
} from "@/lib/admin-partner-supabase";
import { isClientExpired, isClientUpcomingRenewal } from "@/lib/superadmin-dashboard";
import { PaymentDetailsModal } from "@/components/admin/PaymentDetailsModal";

interface SubscriptionsOverviewTabProps {
  clients: Client[];
  partners: ReferralPartner[];
  plans: SubscriptionPlan[];
  subscriptionPayments: SubscriptionPayment[];
  coupons: SubscriptionCoupon[];
  couponRedemptions: SubscriptionCouponRedemption[];
  onRefresh: () => void;
}

export function SubscriptionsOverviewTab({
  clients,
  partners,
  plans,
  subscriptionPayments,
  coupons,
  couponRedemptions,
  onRefresh,
}: SubscriptionsOverviewTabProps) {
  const [subTab, setSubTab] = useState<"payments" | "coupons">("payments");

  // Payment Filters
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [methodFilter, setMethodFilter] = useState("all");
  const [planFilter, setPlanFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [clientQuery, setClientQuery] = useState("");
  const [partnerFilter, setPartnerFilter] = useState("all");

  // Verify pending modal
  const [verifyTarget, setVerifyTarget] = useState<{
    client: Client;
    payment: SubscriptionPayment;
  } | null>(null);

  // Coupon Create Form
  const [newCode, setNewCode] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newType, setNewType] = useState<"percentage" | "fixed">("percentage");
  const [newValue, setNewValue] = useState("");
  const [newMaxDiscount, setNewMaxDiscount] = useState("");
  const [newMinPlan, setNewMinPlan] = useState("0");
  const [newMaxUses, setNewMaxUses] = useState("");
  const [newPerClientUses, setNewPerClientUses] = useState("1");
  const [newExpiresAt, setNewExpiresAt] = useState("");
  const [creatingCoupon, setCreatingCoupon] = useState(false);

  const clientMap = useMemo(() => {
    const m = new Map<string, Client>();
    clients.forEach((c) => m.set(c.id, c));
    return m;
  }, [clients]);

  const planMap = useMemo(() => {
    const m = new Map<string, SubscriptionPlan>();
    plans.forEach((p) => m.set(p.id, p));
    return m;
  }, [plans]);

  const partnerMap = useMemo(() => {
    const m = new Map<string, ReferralPartner>();
    partners.forEach((p) => m.set(p.id, p));
    return m;
  }, [partners]);

  // 9 Dashboard Summary Metrics (Verified revenue only)
  const kpis = useMemo(() => {
    const now = new Date();
    const activeClients = clients.filter((c) => !c.archived_at && c.account_status === "active");
    let monthlySubs = 0;
    let yearlySubs = 0;
    for (const c of activeClients) {
      const p = planMap.get(c.plan_id);
      if (p?.billing_cycle === "yearly") yearlySubs++;
      else if (p?.billing_cycle === "monthly") monthlySubs++;
    }

    const pendingPayments = subscriptionPayments.filter((p) => p.payment_status === "pending").length;
    const verifiedList = subscriptionPayments.filter((p) => p.payment_status === "verified");
    const rejectedPayments = subscriptionPayments.filter((p) => p.payment_status === "rejected").length;
    const totalRevenue = verifiedList.reduce(
      (sum, p) => sum + Number(p.paid_amount ?? p.amount ?? 0),
      0
    );
    const renewalsDue = clients.filter(
      (c) => !c.archived_at && isClientUpcomingRenewal(c, now, 30)
    ).length;
    const expiredSubs = clients.filter(
      (c) => !c.archived_at && isClientExpired(c, now)
    ).length;

    return {
      totalActive: activeClients.length,
      monthlySubs,
      yearlySubs,
      pendingPayments,
      verifiedPayments: verifiedList.length,
      rejectedPayments,
      renewalsDue,
      expiredSubs,
      totalRevenue,
    };
  }, [clients, planMap, subscriptionPayments]);

  const filteredPayments = useMemo(() => {
    const q = clientQuery.trim().toLowerCase();
    return subscriptionPayments.filter((p) => {
      const client = clientMap.get(p.client_id);
      const payDate = new Date(p.payment_date || p.created_at);
      if (dateFrom && payDate < new Date(`${dateFrom}T00:00:00`)) return false;
      if (dateTo && payDate > new Date(`${dateTo}T23:59:59`)) return false;

      const normMethod =
        p.payment_method || (p.payment_mode === "cash" ? "cash" : "phonepe_upi");
      if (methodFilter !== "all" && normMethod !== methodFilter) return false;
      if (planFilter !== "all" && p.plan_id !== planFilter) return false;
      if (statusFilter !== "all" && p.payment_status !== statusFilter) return false;
      if (partnerFilter !== "all" && client?.partner_id !== partnerFilter) return false;

      if (q) {
        const matchShop = client?.shop_name?.toLowerCase().includes(q);
        const matchClientId = p.client_id.toLowerCase().includes(q);
        const matchRef = (p.payment_reference || p.transaction_reference || "")
          .toLowerCase()
          .includes(q);
        if (!matchShop && !matchClientId && !matchRef) return false;
      }
      return true;
    });
  }, [
    subscriptionPayments,
    clientMap,
    dateFrom,
    dateTo,
    methodFilter,
    planFilter,
    statusFilter,
    partnerFilter,
    clientQuery,
  ]);

  const handleExportCsv = () => {
    const headers = [
      "Payment Reference",
      "Client ID",
      "Shop Name",
      "Plan",
      "Billing Cycle",
      "Base Amount",
      "Coupon",
      "Discount",
      "Paid Amount",
      "Method",
      "Transaction Reference",
      "Status",
      "Verified By",
      "Verified At",
      "Subscription Start",
      "Subscription Expiry",
    ];
    const rows = filteredPayments.map((p) => {
      const c = clientMap.get(p.client_id);
      return [
        p.payment_reference || p.id,
        p.client_id,
        c?.shop_name || "",
        p.plan_name || p.plan_id,
        p.billing_cycle || "",
        p.base_amount ?? p.amount,
        p.coupon_code || "",
        p.discount_amount ?? 0,
        p.paid_amount ?? p.amount,
        p.payment_method || p.payment_mode,
        p.transaction_reference || "",
        p.payment_status,
        p.verified_by || "",
        p.verified_at || "",
        p.subscription_start || "",
        p.subscription_end || "",
      ]
        .map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`)
        .join(",");
    });
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `rsp-medibill-subscription-payments-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingCoupon(true);
    try {
      await createSubscriptionCoupon({
        code: newCode,
        description: newDesc,
        discount_type: newType,
        discount_value: Number(newValue),
        max_discount_amount: newMaxDiscount ? Number(newMaxDiscount) : null,
        min_plan_amount: newMinPlan ? Number(newMinPlan) : 0,
        max_total_uses: newMaxUses ? Number(newMaxUses) : null,
        max_uses_per_client: newPerClientUses ? Number(newPerClientUses) : 1,
        expires_at: newExpiresAt ? new Date(`${newExpiresAt}T23:59:59`).toISOString() : null,
      });
      toast.success(`Coupon ${newCode.trim().toUpperCase()} created!`);
      setNewCode("");
      setNewDesc("");
      setNewValue("");
      setNewMaxDiscount("");
      setNewMinPlan("0");
      setNewMaxUses("");
      setNewExpiresAt("");
      onRefresh();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setCreatingCoupon(false);
    }
  };

  const handleToggleCoupon = async (coupon: SubscriptionCoupon) => {
    try {
      await toggleSubscriptionCouponActive(coupon.id, !coupon.active);
      toast.success(`Coupon ${coupon.code} ${!coupon.active ? "activated" : "deactivated"}.`);
      onRefresh();
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleRejectPending = async (payment: SubscriptionPayment) => {
    const reason = window.prompt("Enter rejection reason (optional):") ?? "";
    try {
      await rejectSubscriptionPayment(payment.id, reason, "Super Admin");
      toast.success("Pending payment marked as rejected.");
      onRefresh();
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-6 min-w-0">
      {/* Header + Sub-tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <CreditCard className="h-5 w-5 text-[#00A86B]" />
            Subscriptions, Payments &amp; Coupons
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Track verified PhonePe UPI &amp; Cash subscription payments, renewals, and promotional coupons.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant={subTab === "payments" ? "default" : "outline"}
            className={subTab === "payments" ? "bg-[#00A86B] hover:bg-[#00945E] text-xs" : "text-xs"}
            onClick={() => setSubTab("payments")}
          >
            Payments Overview
          </Button>
          <Button
            size="sm"
            variant={subTab === "coupons" ? "default" : "outline"}
            className={subTab === "coupons" ? "bg-[#00A86B] hover:bg-[#00945E] text-xs" : "text-xs"}
            onClick={() => setSubTab("coupons")}
          >
            Coupon Management ({coupons.length})
          </Button>
        </div>
      </div>

      {/* 9 Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <Card className="border-slate-200"><CardContent className="p-3"><div className="text-[11px] text-slate-500">Total Active Subscriptions</div><div className="text-xl font-extrabold text-slate-900 mt-0.5">{kpis.totalActive}</div></CardContent></Card>
        <Card className="border-slate-200"><CardContent className="p-3"><div className="text-[11px] text-slate-500">Monthly / Yearly</div><div className="text-xl font-extrabold text-slate-900 mt-0.5">{kpis.monthlySubs} / {kpis.yearlySubs}</div></CardContent></Card>
        <Card className="border-slate-200"><CardContent className="p-3"><div className="text-[11px] text-slate-500">Verified Payments</div><div className="text-xl font-extrabold text-emerald-700 mt-0.5">{kpis.verifiedPayments}</div></CardContent></Card>
        <Card className="border-slate-200"><CardContent className="p-3"><div className="text-[11px] text-slate-500">Pending / Rejected</div><div className="text-xl font-extrabold text-amber-600 mt-0.5">{kpis.pendingPayments} / {kpis.rejectedPayments}</div></CardContent></Card>
        <Card className="border-slate-200"><CardContent className="p-3"><div className="text-[11px] text-slate-500">Total Verified Revenue</div><div className="text-xl font-extrabold text-[#0B2545] mt-0.5">₹{kpis.totalRevenue.toLocaleString("en-IN")}</div></CardContent></Card>
        <Card className="border-slate-200"><CardContent className="p-3"><div className="text-[11px] text-slate-500">Renewals Due (30d)</div><div className="text-lg font-bold text-amber-700 mt-0.5">{kpis.renewalsDue}</div></CardContent></Card>
        <Card className="border-slate-200"><CardContent className="p-3"><div className="text-[11px] text-slate-500">Expired Subscriptions</div><div className="text-lg font-bold text-rose-700 mt-0.5">{kpis.expiredSubs}</div></CardContent></Card>
      </div>

      {subTab === "payments" ? (
        <Card className="border-slate-200 shadow-xs">
          <CardHeader className="py-3 px-4 border-b border-slate-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Subscription Payment Ledger ({filteredPayments.length})
              </CardTitle>
              <Button size="sm" variant="outline" className="h-7 text-xs gap-1.5" onClick={handleExportCsv}>
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
              <Input
                placeholder="Search client, shop, UTR..."
                value={clientQuery}
                onChange={(e) => setClientQuery(e.target.value)}
                className="text-xs h-8"
              />
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="text-xs h-8 px-2 border border-slate-200 rounded-md bg-white"
              >
                <option value="all">All Statuses</option>
                <option value="verified">Verified</option>
                <option value="pending">Pending</option>
                <option value="rejected">Rejected</option>
              </select>
              <select
                value={methodFilter}
                onChange={(e) => setMethodFilter(e.target.value)}
                className="text-xs h-8 px-2 border border-slate-200 rounded-md bg-white"
              >
                <option value="all">All Methods</option>
                <option value="phonepe_upi">PhonePe – Online UPI</option>
                <option value="cash">Cash</option>
              </select>
              <select
                value={planFilter}
                onChange={(e) => setPlanFilter(e.target.value)}
                className="text-xs h-8 px-2 border border-slate-200 rounded-md bg-white"
              >
                <option value="all">All Plans</option>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <select
                value={partnerFilter}
                onChange={(e) => setPartnerFilter(e.target.value)}
                className="text-xs h-8 px-2 border border-slate-200 rounded-md bg-white"
              >
                <option value="all">All Partners</option>
                {partners.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.id})
                  </option>
                ))}
              </select>
              <div className="flex gap-1">
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="text-[11px] h-8 px-1.5 border border-slate-200 rounded-md w-full"
                />
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="text-[11px] h-8 px-1.5 border border-slate-200 rounded-md w-full"
                />
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {filteredPayments.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No payment records match the selected filters.
              </div>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="p-3">Pay Ref</th>
                    <th className="p-3">Client / Partner</th>
                    <th className="p-3">Plan / Cycle</th>
                    <th className="p-3">Paid Amount</th>
                    <th className="p-3">Method &amp; UTR</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Subscription Period</th>
                    <th className="p-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPayments.map((pay) => {
                    const client = clientMap.get(pay.client_id);
                    const partner = client?.partner_id ? partnerMap.get(client.partner_id) : null;
                    return (
                      <tr key={pay.id} className="hover:bg-slate-50/70">
                        <td className="p-3 font-mono text-[11px]">
                          <div>{pay.payment_reference || pay.id.slice(0, 8)}</div>
                          <div className="text-[10px] text-slate-400">
                            {new Date(pay.payment_date || pay.created_at).toLocaleDateString("en-IN")}
                          </div>
                        </td>
                        <td className="p-3">
                          <div className="font-semibold text-slate-900">
                            {client?.shop_name || pay.client_id}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {pay.client_id} • {partner ? partner.name : "Direct"}
                          </div>
                        </td>
                        <td className="p-3">
                          <div className="font-medium">{pay.plan_name || pay.plan_id}</div>
                          <div className="text-[11px] text-slate-400 capitalize">
                            {pay.billing_cycle || "—"} {pay.is_renewal ? `• Renewal #${pay.renewal_number ?? 1}` : "• Initial"}
                          </div>
                        </td>
                        <td className="p-3 font-bold">
                          ₹{Number(pay.paid_amount ?? pay.amount).toLocaleString("en-IN")}
                          {Number(pay.discount_amount ?? 0) > 0 && (
                            <div className="text-[10px] font-normal text-emerald-700">
                              {pay.coupon_code} (-₹{Number(pay.discount_amount).toLocaleString("en-IN")})
                            </div>
                          )}
                        </td>
                        <td className="p-3">
                          <div className="capitalize">{pay.payment_method || pay.payment_mode}</div>
                          <div className="font-mono text-[10px] text-slate-500">
                            {pay.transaction_reference || "—"}
                          </div>
                        </td>
                        <td className="p-3">
                          <Badge
                            variant="outline"
                            className={`text-[10px] ${
                              pay.payment_status === "verified"
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : pay.payment_status === "pending"
                                ? "bg-amber-50 text-amber-700 border-amber-200"
                                : "bg-rose-50 text-rose-700 border-rose-200"
                            }`}
                          >
                            {pay.payment_status}
                          </Badge>
                        </td>
                        <td className="p-3 text-[11px] text-slate-600">
                          {pay.subscription_start && pay.subscription_end
                            ? `${new Date(pay.subscription_start).toLocaleDateString("en-IN")} → ${new Date(
                                pay.subscription_end
                              ).toLocaleDateString("en-IN")}`
                            : "—"}
                        </td>
                        <td className="p-3">
                          {pay.payment_status === "pending" && client ? (
                            <div className="flex gap-1">
                              <Button
                                size="sm"
                                className="h-7 px-2 text-[11px] bg-[#00A86B] hover:bg-[#00945E]"
                                onClick={() => setVerifyTarget({ client, payment: pay })}
                              >
                                Verify
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-[11px] text-rose-700"
                                onClick={() => handleRejectPending(pay)}
                              >
                                Reject
                              </Button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              {pay.verified_by ? `Verified by ${pay.verified_by}` : "—"}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card className="border-slate-200 shadow-xs">
            <CardHeader className="pb-3 border-b border-slate-100">
              <CardTitle className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <Tag className="h-3.5 w-3.5 text-[#00A86B]" />
                Create Coupon
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4">
              <form onSubmit={handleCreateCoupon} className="space-y-3 text-xs">
                <div>
                  <Label className="text-xs font-semibold">Coupon Code *</Label>
                  <Input
                    value={newCode}
                    onChange={(e) => setNewCode(e.target.value.toUpperCase())}
                    placeholder="e.g. WELCOME20"
                    className="text-xs font-mono uppercase mt-1"
                    required
                  />
                </div>
                <div>
                  <Label className="text-xs font-semibold">Description</Label>
                  <Input
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder="20% off first subscription"
                    className="text-xs mt-1"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-xs font-semibold">Discount Type</Label>
                    <select
                      value={newType}
                      onChange={(e) => setNewType(e.target.value as "percentage" | "fixed")}
                      className="w-full h-9 px-2 border border-slate-200 rounded-md text-xs mt-1 bg-white"
                    >
                      <option value="percentage">Percentage (%)</option>
                      <option value="fixed">Fixed Amount (₹)</option>
                    </select>
                  </div>
                  <div>
                    <Label className="text-xs font-semibold">Value *</Label>
                    <Input
                      type="number"
                      min="1"
                      value={newValue}
                      onChange={(e) => setNewValue(e.target.value)}
                      className="text-xs mt-1"
                      required
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-xs font-semibold">Max Discount (₹)</Label>
                    <Input
                      type="number"
                      min="1"
                      value={newMaxDiscount}
                      onChange={(e) => setNewMaxDiscount(e.target.value)}
                      placeholder="Optional"
                      className="text-xs mt-1"
                    />
                  </div>
                  <div>
                    <Label className="text-xs font-semibold">Min Plan Amount (₹)</Label>
                    <Input
                      type="number"
                      min="0"
                      value={newMinPlan}
                      onChange={(e) => setNewMinPlan(e.target.value)}
                      className="text-xs mt-1"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-xs font-semibold">Max Total Uses</Label>
                    <Input
                      type="number"
                      min="1"
                      value={newMaxUses}
                      onChange={(e) => setNewMaxUses(e.target.value)}
                      placeholder="Unlimited"
                      className="text-xs mt-1"
                    />
                  </div>
                  <div>
                    <Label className="text-xs font-semibold">Max Uses / Client</Label>
                    <Input
                      type="number"
                      min="1"
                      value={newPerClientUses}
                      onChange={(e) => setNewPerClientUses(e.target.value)}
                      className="text-xs mt-1"
                    />
                  </div>
                </div>
                <div>
                  <Label className="text-xs font-semibold">Expiry Date</Label>
                  <Input
                    type="date"
                    value={newExpiresAt}
                    onChange={(e) => setNewExpiresAt(e.target.value)}
                    className="text-xs mt-1"
                  />
                </div>
                <Button
                  type="submit"
                  disabled={creatingCoupon}
                  className="w-full bg-[#00A86B] hover:bg-[#00945E] text-xs gap-1"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {creatingCoupon ? "Creating..." : "Create Coupon"}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card className="lg:col-span-2 border-slate-200 shadow-xs">
            <CardHeader className="pb-3 border-b border-slate-100">
              <CardTitle className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                Configured Coupons ({coupons.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              {coupons.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400">
                  No coupons configured yet.
                </div>
              ) : (
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="p-3">Code</th>
                      <th className="p-3">Discount</th>
                      <th className="p-3">Limits</th>
                      <th className="p-3">Uses</th>
                      <th className="p-3">Expiry</th>
                      <th className="p-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {coupons.map((c) => (
                      <tr key={c.id}>
                        <td className="p-3">
                          <div className="font-mono font-bold text-slate-900">{c.code}</div>
                          {c.description && <div className="text-[11px] text-slate-500">{c.description}</div>}
                        </td>
                        <td className="p-3">
                          {c.discount_type === "percentage"
                            ? `${c.discount_value}%`
                            : `₹${Number(c.discount_value).toLocaleString("en-IN")}`}
                          {c.max_discount_amount ? ` (max ₹${c.max_discount_amount})` : ""}
                        </td>
                        <td className="p-3 text-[11px] text-slate-600">
                          Min ₹{Number(c.min_plan_amount).toLocaleString("en-IN")} • {c.max_uses_per_client}/client
                        </td>
                        <td className="p-3">
                          {c.used_count} / {c.max_total_uses ?? "∞"}
                        </td>
                        <td className="p-3 text-[11px]">
                          {c.expires_at ? new Date(c.expires_at).toLocaleDateString("en-IN") : "No expiry"}
                        </td>
                        <td className="p-3">
                          <Button
                            size="sm"
                            variant="outline"
                            className={`h-7 text-[11px] ${c.active ? "text-emerald-700" : "text-slate-500"}`}
                            onClick={() => handleToggleCoupon(c)}
                          >
                            {c.active ? "Active" : "Inactive"}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      <PaymentDetailsModal
        open={Boolean(verifyTarget)}
        onOpenChange={(open) => !open && setVerifyTarget(null)}
        client={verifyTarget?.client || null}
        mode={verifyTarget?.payment.is_renewal ? "renewal" : "initial"}
        plans={plans}
        partners={partners}
        subscriptionPayments={subscriptionPayments}
        coupons={coupons}
        couponRedemptions={couponRedemptions}
        pendingPaymentToVerify={verifyTarget?.payment || null}
        onSuccess={onRefresh}
      />
    </div>
  );
}
