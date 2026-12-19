import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { verifyPartnerSession } from "@/lib/supabase-auth";
import { usePartnerData } from "@/components/partner/PartnerPortalLayout";
import { isClientSubscriptionPaymentConfirmed } from "@/lib/superadmin-dashboard";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Wallet,
  PlusCircle,
  Tag,
} from "lucide-react";

export const Route = createFileRoute("/partner/dashboard")({
  beforeLoad: async () => {
    if (typeof window !== "undefined") {
      const partner = await verifyPartnerSession();
      if (!partner) {
        throw redirect({ to: "/partner/login" });
      }
      if (partner.must_change_password) {
        throw redirect({ to: "/partner/set-password" });
      }
    }
  },
  head: () => ({
    meta: [
      { title: "Dashboard · Partner Portal · RSP MediBill" },
      { name: "description", content: "Track referrals, installations, commissions, and wallet payouts." },
    ],
  }),
  component: PartnerDashboardPage,
});

function PartnerDashboardPage() {
  const navigate = useNavigate();
  const { partner, clients, leads, balance, plans, subscriptionPayments, onOpenWithdrawalModal } = usePartnerData();

  const partnerName = partner?.name || "Partner";
  const partnerId = partner?.id || "RP6802";
  const totalReferrals = clients.length + leads.length;
  const paidActiveCount = clients.filter((c) =>
    isClientSubscriptionPaymentConfirmed(c, subscriptionPayments, plans)
  ).length;
  const pendingPaymentCount = clients.length - paidActiveCount;

  const stage1Count = clients.filter((c) => (c.installation_stage_idx ?? 0) === 1 || c.installation_status === "new_registration").length;
  const stage2Count = clients.filter((c) => (c.installation_stage_idx ?? 0) === 2 || c.installation_status === "demo_approved").length;
  const stage3Count = clients.filter((c) => (c.installation_stage_idx ?? 0) === 3 || c.installation_status === "installation_scheduled").length;
  const stage4Count = clients.filter((c) => (c.installation_stage_idx ?? 0) === 4 || c.installation_status === "successfully_installed").length;
  const stage5Count = clients.filter((c) => (c.installation_stage_idx ?? 0) >= 5 || c.installation_status === "active_customer").length;

  return (
    <div className="space-y-6">
        {/* Welcome Banner */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-200">
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-[#0B2545] tracking-tight">
              Welcome back, {partnerName}!
            </h1>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Partner ID: <strong className="font-mono text-[#00A86B]">{partnerId}</strong> • Monitor your referred shops, installations, and wallet earnings.
            </p>
          </div>

          <Button
            onClick={() => navigate({ to: "/partner/register-shop" })}
            className="bg-[#00A86B] hover:bg-[#008f5a] text-white font-bold text-xs h-9 px-4 rounded-xl shadow-xs gap-1.5 self-start sm:self-auto"
          >
            <PlusCircle className="h-4 w-4" />
            <span>Register Medical Shop</span>
          </Button>
        </div>

        {/* Key Partner Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <Card className="border-slate-200 shadow-2xs bg-white"><CardContent className="p-3"><div className="text-[11px] text-slate-500">Total Referred Shops</div><div className="text-lg font-black text-slate-900 mt-0.5">{clients.length}</div></CardContent></Card>
          <Card className="border-slate-200 shadow-2xs bg-white"><CardContent className="p-3"><div className="text-[11px] text-slate-500">Installation Completed</div><div className="text-lg font-black text-cyan-700 mt-0.5">{stage5Count}</div></CardContent></Card>
          <Card className="border-slate-200 shadow-2xs bg-white"><CardContent className="p-3"><div className="text-[11px] text-slate-500">Paid Active Customers</div><div className="text-lg font-black text-emerald-700 mt-0.5">{paidActiveCount}</div></CardContent></Card>
          <Card className="border-slate-200 shadow-2xs bg-white"><CardContent className="p-3"><div className="text-[11px] text-slate-500">Pending Payments</div><div className="text-lg font-black text-amber-600 mt-0.5">{pendingPaymentCount}</div></CardContent></Card>
          <Card className="border-slate-200 shadow-2xs bg-white"><CardContent className="p-3"><div className="text-[11px] text-slate-500">Total Commission</div><div className="text-lg font-black text-[#0B2545] mt-0.5">₹{(balance?.totalEarned ?? 0).toLocaleString("en-IN")}</div></CardContent></Card>
          <Card className="border-slate-200 shadow-2xs bg-white"><CardContent className="p-3"><div className="text-[11px] text-slate-500">Available Wallet</div><div className="text-lg font-black text-[#00A86B] mt-0.5">₹{(balance?.availableBalance ?? 0).toLocaleString("en-IN")}</div></CardContent></Card>
        </div>

        {/* 5-Stage Onboarding Pipeline Progress */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
              Referred Shops 5-Stage Pipeline
            </span>
            <span className="text-xs font-semibold text-slate-500">
              Total Referrals: <strong className="text-slate-900">{totalReferrals}</strong>
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            {/* Stage 1 */}
            <Card
              onClick={() => navigate({ to: "/partner/shops" })}
              className="border border-slate-200 hover:border-blue-400 transition-all rounded-xl shadow-2xs bg-white cursor-pointer"
            >
              <CardContent className="p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded">Stage 1</span>
                  <span className="text-lg font-black text-slate-900">{stage1Count}</span>
                </div>
                <div className="text-xs font-bold text-slate-800 mt-1">New Registration</div>
                <span className="text-[10px] text-slate-400">Enrolled shops</span>
              </CardContent>
            </Card>

            {/* Stage 2 */}
            <Card
              onClick={() => navigate({ to: "/partner/shops" })}
              className="border border-slate-200 hover:border-indigo-400 transition-all rounded-xl shadow-2xs bg-white cursor-pointer"
            >
              <CardContent className="p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded">Stage 2</span>
                  <span className="text-lg font-black text-indigo-700">{stage2Count}</span>
                </div>
                <div className="text-xs font-bold text-slate-800 mt-1">Demo Approved</div>
                <span className="text-[10px] text-slate-400">Evaluation active</span>
              </CardContent>
            </Card>

            {/* Stage 3 */}
            <Card
              onClick={() => navigate({ to: "/partner/shops" })}
              className="border border-slate-200 hover:border-amber-400 transition-all rounded-xl shadow-2xs bg-white cursor-pointer"
            >
              <CardContent className="p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded">Stage 3</span>
                  <span className="text-lg font-black text-amber-700">{stage3Count}</span>
                </div>
                <div className="text-xs font-bold text-slate-800 mt-1">Install Scheduled</div>
                <span className="text-[10px] text-slate-400">Appointment set</span>
              </CardContent>
            </Card>

            {/* Stage 4 */}
            <Card
              onClick={() => navigate({ to: "/partner/shops" })}
              className="border border-slate-200 hover:border-cyan-400 transition-all rounded-xl shadow-2xs bg-white cursor-pointer"
            >
              <CardContent className="p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-cyan-600 bg-cyan-50 px-1.5 py-0.5 rounded">Stage 4</span>
                  <span className="text-lg font-black text-cyan-700">{stage4Count}</span>
                </div>
                <div className="text-xs font-bold text-slate-800 mt-1">Installed</div>
                <span className="text-[10px] text-slate-400">Software setup</span>
              </CardContent>
            </Card>

            {/* Stage 5 */}
            <Card
              onClick={() => navigate({ to: "/partner/shops" })}
              className="border border-emerald-200 hover:border-[#00A86B] transition-all rounded-xl shadow-2xs bg-emerald-50/40 cursor-pointer"
            >
              <CardContent className="p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded">Stage 5</span>
                  <span className="text-lg font-black text-[#00A86B]">{stage5Count}</span>
                </div>
                <div className="text-xs font-bold text-slate-900 mt-1">Active Customer</div>
                <span className="text-[10px] font-semibold text-[#00A86B]">★ ₹1,000 on Paid Stage 5</span>
              </CardContent>
            </Card>
          </div>
        </div>

        {/* Balance Card & Wallet Summary */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5">
          <Card className="lg:col-span-2 border border-slate-200 rounded-2xl shadow-2xs bg-white p-5 sm:p-6 flex flex-col justify-between">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
              <div>
                <span className="text-[11px] sm:text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Available Withdrawable Balance
                </span>
                <div className="text-3xl sm:text-4xl font-black text-[#0B2545] mt-0.5 sm:mt-1">
                  ₹{balance.availableBalance.toLocaleString()}
                </div>
              </div>

              <Button
                onClick={onOpenWithdrawalModal}
                disabled={balance.availableBalance < 1000}
                className="bg-[#00A86B] hover:bg-[#008f5a] text-white font-bold text-xs h-10 px-5 rounded-xl shadow-xs gap-2 cursor-pointer transition-colors"
              >
                <Wallet className="h-4 w-4" />
                <span>Request Payout</span>
              </Button>
            </div>

            {/* Sub-stats row */}
            <div className="pt-4 sm:pt-6 mt-4 sm:mt-6 border-t border-slate-100 flex items-center justify-between flex-wrap gap-2.5 sm:gap-3 text-[11px] sm:text-xs text-slate-500 font-medium">
              <div>
                Wallet Balance: <strong className="text-[#00A86B]">₹{balance.availableBalance.toLocaleString()}</strong>
              </div>
              <span className="text-slate-300">|</span>
              <div>
                Pending Bonus: <strong className="text-amber-600">₹{balance.pendingBalance.toLocaleString()}</strong>
              </div>
              <span className="text-slate-300">|</span>
              <div>
                Paid Commission: <strong className="text-slate-800">₹{balance.totalWithdrawn.toLocaleString()}</strong>
              </div>
              <span className="text-slate-300">|</span>
              <div>
                Total Earned: <strong className="text-slate-700">₹{balance.totalEarned.toLocaleString()}</strong>
              </div>
            </div>
          </Card>

          {/* Quick Performance Breakdown */}
          <Card className="border border-slate-200 rounded-2xl shadow-2xs bg-white p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-[#0B2545]">Referral Performance</span>
              <span className="text-[10px] font-semibold text-slate-500 border border-slate-200 px-2 py-0.5 rounded-md bg-slate-50">
                Current Tiers
              </span>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500">Stage 1 Enrolled</span>
                <span className="font-bold text-slate-800">{stage1Count}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500">Stage 2-4 In Progress</span>
                <span className="font-bold text-slate-800">{stage2Count + stage3Count + stage4Count}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-[#00A86B] font-semibold">Stage 5 Active Customers</span>
                <span className="font-bold text-[#00A86B]">{stage5Count} (₹{(stage5Count * 1000).toLocaleString()})</span>
              </div>
            </div>
          </Card>
        </div>

        {/* Pricing & Incentive Rates */}
        <div className="space-y-3 pt-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Tag className="h-4 w-4 text-[#00A86B]" />
              <h3 className="text-xs sm:text-sm font-bold text-[#0B2545]">
                Available Plans &amp; Partner Commission Rates
              </h3>
            </div>
            <span className="text-[10px] text-slate-500 font-medium">Standard Incentives</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5">
            {plans.filter((p) => p.active).map((p) => (
              <Card key={p.id} className="border border-slate-200 rounded-xl shadow-2xs bg-white p-4 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="font-bold text-slate-900 text-xs sm:text-sm">{p.name}</span>
                    <Badge className="bg-emerald-50 text-[#00A86B] border border-emerald-200 text-[9px] uppercase font-bold">
                      {p.duration_text || p.billing_cycle}
                    </Badge>
                  </div>
                  <div className="text-xl font-black text-[#0B2545] mt-1">₹{p.price.toLocaleString()}</div>
                </div>
                <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs">
                  <span className="text-[10px] text-emerald-700 font-semibold uppercase">Your Commission</span>
                  <Badge className="bg-emerald-100 text-emerald-800 text-xs font-bold px-2 py-0.5">
                    +₹{p.default_partner_bonus.toLocaleString()}
                  </Badge>
                </div>
              </Card>
            ))}
          </div>
        </div>
      </div>
  );
}

