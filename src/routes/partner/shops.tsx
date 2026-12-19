import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useState, useMemo } from "react";
import { verifyPartnerSession } from "@/lib/supabase-auth";
import { usePartnerData } from "@/components/partner/PartnerPortalLayout";
import { resolveStage5BonusStatus } from "@/lib/superadmin-dashboard";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Building2,
  Search,
  Phone,
  User,
  MapPin,
  Calendar,
  CheckCircle2,
  PlusCircle,
  FileText,
} from "lucide-react";

export const Route = createFileRoute("/partner/shops")({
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
      { title: "My Referred Shops · Partner Portal · RSP MediBill" },
      { name: "description", content: "Directory of shops referred by your partner account and installation statuses." },
    ],
  }),
  component: PartnerShopsPage,
});

function PartnerShopsPage() {
  const navigate = useNavigate();
  const { clients, leads, commissions, walletTransactions, subscriptionPayments, plans } = usePartnerData();
  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState<"all" | "active" | "leads">("all");

  const stageCounts = useMemo(() => {
    return {
      stage1: clients.filter((c) => (c.installation_stage_idx ?? 0) === 1 || c.installation_status === "new_registration").length,
      stage2: clients.filter((c) => (c.installation_stage_idx ?? 0) === 2 || c.installation_status === "demo_approved").length,
      stage3: clients.filter((c) => (c.installation_stage_idx ?? 0) === 3 || c.installation_status === "installation_scheduled").length,
      stage4: clients.filter((c) => (c.installation_stage_idx ?? 0) === 4 || c.installation_status === "successfully_installed").length,
      stage5: clients.filter((c) => (c.installation_stage_idx ?? 0) >= 5 || c.installation_status === "active_customer").length,
    };
  }, [clients]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    return clients.filter((c) => {
      const matchesSearch =
        !q ||
        c.shop_name.toLowerCase().includes(q) ||
        c.owner_name.toLowerCase().includes(q) ||
        (c.phone && c.phone.includes(q)) ||
        (c.city && c.city.toLowerCase().includes(q)) ||
        c.id.toLowerCase().includes(q);

      if (!matchesSearch) return false;

      if (activeTab === "active") {
        return (c.installation_stage_idx ?? 0) >= 5 || c.installation_status === "active_customer";
      }
      return true;
    });
  }, [clients, search, activeTab]);

  const filteredLeads = useMemo(() => {
    const q = search.toLowerCase().trim();
    return leads.filter((l) => {
      return (
        !q ||
        l.shop_name.toLowerCase().includes(q) ||
        (l.owner_name && l.owner_name.toLowerCase().includes(q)) ||
        (l.phone && l.phone.includes(q)) ||
        (l.city && l.city.toLowerCase().includes(q))
      );
    });
  }, [leads, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-[#0B2545] tracking-tight flex items-center gap-2">
            <Building2 className="h-6 w-6 text-[#00A86B]" />
            My Referred Shops
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Live tracking of all medical shops enrolled under your partner referral link.
          </p>
        </div>

        <Button
          onClick={() => navigate({ to: "/partner/register-shop" })}
          className="bg-[#00A86B] hover:bg-[#008f5a] text-white text-xs h-9 px-4 rounded-xl font-bold gap-1.5 self-start sm:self-auto"
        >
          <PlusCircle className="h-4 w-4" />
          <span>Refer New Shop</span>
        </Button>
      </div>

      {/* Stage Breakdown Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
        <Card className="border border-slate-200 rounded-xl shadow-2xs bg-white p-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded">Stage 1</span>
            <span className="text-lg font-black text-slate-900">{stageCounts.stage1}</span>
          </div>
          <div className="text-xs font-bold text-slate-800 mt-1">New Registration</div>
          <span className="text-[10px] text-slate-400">Enrolled shops</span>
        </Card>

        <Card className="border border-slate-200 rounded-xl shadow-2xs bg-white p-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded">Stage 2</span>
            <span className="text-lg font-black text-indigo-700">{stageCounts.stage2}</span>
          </div>
          <div className="text-xs font-bold text-slate-800 mt-1">Demo Approved</div>
          <span className="text-[10px] text-slate-400">Evaluation active</span>
        </Card>

        <Card className="border border-slate-200 rounded-xl shadow-2xs bg-white p-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded">Stage 3</span>
            <span className="text-lg font-black text-amber-700">{stageCounts.stage3}</span>
          </div>
          <div className="text-xs font-bold text-slate-800 mt-1">Installation Scheduled</div>
          <span className="text-[10px] text-slate-400">Field visit set</span>
        </Card>

        <Card className="border border-slate-200 rounded-xl shadow-2xs bg-white p-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-cyan-600 bg-cyan-50 px-1.5 py-0.5 rounded">Stage 4</span>
            <span className="text-lg font-black text-cyan-700">{stageCounts.stage4}</span>
          </div>
          <div className="text-xs font-bold text-slate-800 mt-1">Setup Complete</div>
          <span className="text-[10px] text-slate-400">Training done</span>
        </Card>

        <Card className="border border-slate-200 rounded-xl shadow-2xs bg-white p-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded">Stage 5</span>
            <span className="text-lg font-black text-emerald-700">{stageCounts.stage5}</span>
          </div>
          <div className="text-xs font-bold text-slate-800 mt-1">Active Customer</div>
          <span className="text-[10px] text-emerald-600 font-semibold">₹1,000 Bonus Eligible</span>
        </Card>
      </div>

      {/* Filter and Search Bar */}
      <Card className="border border-slate-200 rounded-xl shadow-2xs bg-white p-3.5">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="relative w-full sm:max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <Input
              type="text"
              placeholder="Search shops by name, owner, phone, city, or ID..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 h-9 text-xs rounded-lg border-slate-200"
            />
          </div>

          <div className="flex items-center gap-1.5 self-start sm:self-auto">
            <Button
              size="sm"
              variant={activeTab === "all" ? "default" : "outline"}
              onClick={() => setActiveTab("all")}
              className={`h-8 text-xs rounded-lg font-semibold ${
                activeTab === "all" ? "bg-[#0B2545] text-white" : "border-slate-200 text-slate-600"
              }`}
            >
              All Referrals ({clients.length})
            </Button>
            <Button
              size="sm"
              variant={activeTab === "active" ? "default" : "outline"}
              onClick={() => setActiveTab("active")}
              className={`h-8 text-xs rounded-lg font-semibold ${
                activeTab === "active" ? "bg-[#00A86B] text-white" : "border-slate-200 text-slate-600"
              }`}
            >
              Stage 5 Active ({stageCounts.stage5})
            </Button>
            {leads.length > 0 && (
              <Button
                size="sm"
                variant={activeTab === "leads" ? "default" : "outline"}
                onClick={() => setActiveTab("leads")}
                className={`h-8 text-xs rounded-lg font-semibold ${
                  activeTab === "leads" ? "bg-amber-600 text-white" : "border-slate-200 text-slate-600"
                }`}
              >
                Pending Leads ({leads.length})
              </Button>
            )}
          </div>
        </div>
      </Card>

      {/* Active Tab View */}
      {activeTab === "leads" ? (
        /* Leads Table */
        <Card className="border border-slate-200 rounded-xl shadow-2xs bg-white overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">Prospective Shop Leads</span>
            <span className="text-xs text-slate-500">Total Leads: {filteredLeads.length}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="py-3 px-4">Medical Shop &amp; Owner</th>
                  <th className="py-3 px-4">Address / City</th>
                  <th className="py-3 px-4">Phone Number</th>
                  <th className="py-3 px-4">Registration Date</th>
                  <th className="py-3 px-4 text-right">Lead Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {filteredLeads.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-slate-400">
                      <Building2 className="h-8 w-8 mx-auto text-slate-300 mb-2" />
                      No leads match your search criteria.
                    </td>
                  </tr>
                ) : (
                  filteredLeads.map((lead) => (
                    <tr key={lead.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-slate-900">{lead.shop_name}</div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                          <User className="h-3 w-3 text-slate-400" />
                          <span>{lead.owner_name || "Owner"}</span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-600">
                        <div className="flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                          <span>{lead.city || "Hindupur"}, {lead.state || "AP"}</span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-slate-700">
                        {lead.phone}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-slate-500 text-[11px]">
                        {lead.created_at ? new Date(lead.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—"}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <Badge className="bg-amber-100 text-amber-800 border-amber-200 text-[10px] capitalize">
                          {lead.status || lead.follow_up_status || "New"}
                        </Badge>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        /* Shops Table */
        <Card className="border border-slate-200 rounded-xl shadow-2xs bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="py-3 px-4">Medical Shop &amp; Owner</th>
                  <th className="py-3 px-4">City / Area</th>
                  <th className="py-3 px-4">Phone Number</th>
                  <th className="py-3 px-4">Registration Date</th>
                  <th className="py-3 px-4">Installation Stage</th>
                  <th className="py-3 px-4 text-right">Commission Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-400">
                      <Building2 className="h-8 w-8 mx-auto text-slate-300 mb-2" />
                      No shops match your search criteria.
                    </td>
                  </tr>
                ) : (
                  filtered.map((shop) => {
                    const isStage5 =
                      (shop.installation_stage_idx ?? 0) >= 5 || shop.installation_status === "active_customer";
                    const bonus = resolveStage5BonusStatus(shop, commissions, walletTransactions, subscriptionPayments, plans);

                    return (
                      <tr key={shop.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900">{shop.shop_name}</span>
                            <span className="font-mono text-[10px] text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                              {shop.id}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                            <User className="h-3 w-3 text-slate-400" />
                            <span>{shop.owner_name}</span>
                          </div>
                        </td>

                        <td className="py-3.5 px-4 text-slate-600">
                          <div className="flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                            <span>{shop.city || "Hindupur"}, {shop.state || "AP"}</span>
                          </div>
                        </td>

                        <td className="py-3.5 px-4 font-mono text-slate-700">
                          {shop.phone}
                        </td>

                        <td className="py-3.5 px-4 font-mono text-slate-500 text-[11px]">
                          {shop.created_at ? new Date(shop.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—"}
                        </td>

                        <td className="py-3.5 px-4">
                          {isStage5 ? (
                            <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 font-bold text-[10px]">
                              Stage 5: Active Customer
                            </Badge>
                          ) : shop.installation_status === "demo_approved" || shop.installation_stage_idx === 2 ? (
                            <Badge className="bg-blue-100 text-blue-800 border-blue-200 text-[10px]">
                              Stage 2: Demo Active
                            </Badge>
                          ) : shop.installation_status === "installation_scheduled" || shop.installation_stage_idx === 3 ? (
                            <Badge className="bg-amber-100 text-amber-800 border-amber-200 text-[10px]">
                              Stage 3: Installation Scheduled
                            </Badge>
                          ) : shop.installation_status === "successfully_installed" || shop.installation_stage_idx === 4 ? (
                            <Badge className="bg-cyan-100 text-cyan-800 border-cyan-200 text-[10px]">
                              Stage 4: Setup Complete
                            </Badge>
                          ) : (
                            <Badge className="bg-slate-100 text-slate-700 border-slate-200 text-[10px]">
                              Stage 1: Enrolled
                            </Badge>
                          )}
                        </td>

                        <td className="py-3.5 px-4 text-right">
                          {bonus.status === "credited" || bonus.status === "paid" ? (
                            <span className="font-bold text-[#00A86B] text-xs">
                              {bonus.label}
                            </span>
                          ) : bonus.status === "reconciliation_required" ? (
                            <span className="font-semibold text-rose-600 text-xs">
                              {bonus.label}
                            </span>
                          ) : bonus.status === "payment_pending" ? (
                            <span className="font-medium text-amber-700 text-xs">
                              Awaiting Payment Verification
                            </span>
                          ) : bonus.status === "qualified_uncredited" ? (
                            <span className="font-medium text-blue-700 text-xs">
                              Payment Verified · Pending Credit
                            </span>
                          ) : bonus.status === "pending" ? (
                            <span className="font-medium text-amber-700 text-xs">
                              {bonus.label}
                            </span>
                          ) : (
                            <span className="text-slate-400 text-xs">
                              Pending Activation
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

