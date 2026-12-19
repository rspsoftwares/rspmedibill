import React, { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Users2,
  Plus,
  Search,
  Phone,
  Mail,
  MapPin,
  CheckCircle2,
  Clock,
  ShieldCheck,
  ShieldAlert,
  Building2,
  Banknote,
  Send,
  Eye,
  KeyRound,
} from "lucide-react";
import {
  type ReferralPartner,
  type Client,
  type ReferralCommission,
  type PartnerBankDetails,
  updatePartnerStatus,
  fetchPartnerBankDetails,
  maskAccountNumber,
  linkPartnerAuth,
} from "@/lib/admin-partner-supabase";
import {
  INSTALLATION_PIPELINE_5_STAGES,
  computePartnerMetrics,
  resolveClientFiveStageIdx,
} from "@/lib/superadmin-dashboard";
import { toast } from "sonner";

interface PartnersTabProps {
  partners: ReferralPartner[];
  clients: Client[];
  commissions: ReferralCommission[];
  onRefresh: () => void;
  onOpenAddPartner: () => void;
}

export function PartnersTab({
  partners,
  clients,
  commissions,
  onRefresh,
  onOpenAddPartner,
}: PartnersTabProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  // Partner details dialog
  const [selectedPartner, setSelectedPartner] = useState<ReferralPartner | null>(null);
  const [bankDetails, setBankDetails] = useState<PartnerBankDetails | null>(null);
  const [loadingBank, setLoadingBank] = useState(false);
  const [detailsModalOpen, setDetailsModalOpen] = useState(false);

  const filteredPartners = partners.filter((p) => {
    const q = search.toLowerCase();
    const matchesSearch =
      p.id.toLowerCase().includes(q) ||
      p.name.toLowerCase().includes(q) ||
      p.email.toLowerCase().includes(q) ||
      p.phone.includes(q) ||
      p.working_locations.some((loc) => loc.toLowerCase().includes(q));

    const matchesStatus = statusFilter === "all" || p.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const handleOpenDetails = async (partner: ReferralPartner) => {
    setSelectedPartner(partner);
    setBankDetails(null);
    setDetailsModalOpen(true);
    setLoadingBank(true);
    try {
      const b = await fetchPartnerBankDetails(partner.id);
      setBankDetails(b);
    } catch (err: any) {
      toast.error(`Unable to load bank details: ${err?.message || "Permission denied"}`);
    } finally {
      setLoadingBank(false);
    }
  };

  const handleToggleStatus = async (partner: ReferralPartner) => {
    const nextStatus = partner.status === "active" ? "suspended" : "active";
    if (!confirm(`Are you sure you want to mark ${partner.name} as ${nextStatus}?`)) return;

    try {
      await updatePartnerStatus(partner.id, nextStatus, "Admin");
      toast.success(`Partner status updated to ${nextStatus}`);
      onRefresh();
    } catch (e: any) {
      toast.error(`Failed to update status: ${e.message}`);
    }
  };

  const handleProvisionAuth = async (partner: ReferralPartner) => {
    try {
      toast.loading(`Creating/linking Supabase Auth account for ${partner.name}...`);
      const res = await linkPartnerAuth({
        id: partner.id,
        email: partner.email,
        name: partner.name,
        phone: partner.phone,
        working_locations: partner.working_locations,
      });
      toast.dismiss();
      toast.success(`Auth account successfully linked: ${res.partner.email} (${res.partner.auth_user_id})`);
      onRefresh();
      if (selectedPartner && selectedPartner.id === partner.id) {
        setSelectedPartner(res.partner);
      }
    } catch (err: any) {
      toast.dismiss();
      toast.error(`Auth creation failed: ${err.message}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <Users2 className="h-5 w-5 text-[#003B6F]" />
            Referral Partner Network
          </h2>
          <p className="text-xs text-slate-500">
            Manage field partners, assign coverage territories, review referral performance, and track bank details.
          </p>
        </div>

        <Button
          onClick={onOpenAddPartner}
          className="bg-[#003B6F] hover:bg-[#002a50] text-white text-xs font-semibold shadow-xs"
        >
          <Plus className="h-4 w-4 mr-1.5" /> Add Referral Partner
        </Button>
      </div>

      {/* Filter & Search Bar */}
      <Card className="border-slate-200 shadow-2xs">
        <CardContent className="p-3.5 flex flex-col md:flex-row items-center gap-3">
          <div className="relative flex-1 w-full">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Search partner name, mobile, email, Partner ID (e.g. RP-1001), or city..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 text-xs h-9"
            />
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="text-xs h-9 w-full md:w-[150px]">
                <SelectValue placeholder="Partner Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="pending">Pending Approval</SelectItem>
                <SelectItem value="suspended">Suspended</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* Partners Table */}
      <Card className="border-slate-200 shadow-xs min-w-0 overflow-hidden">
        <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-row items-center justify-between">
          <CardTitle className="text-xs font-bold text-slate-700 uppercase tracking-wider">
            Showing {filteredPartners.length} of {partners.length} Partners
          </CardTitle>
          <span className="text-xs text-slate-500">Click &ldquo;View Details&rdquo; for bank info &amp; referrals</span>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                <tr>
                  <th className="p-3 pl-4">Partner ID</th>
                  <th className="p-3">Partner Name</th>
                  <th className="p-3">Contact</th>
                  <th className="p-3">Working Territories</th>
                  <th className="p-3">Referred Shops</th>
                  <th className="p-3">Commission Earned</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 pr-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredPartners.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-slate-400">
                      No referral partners found
                    </td>
                  </tr>
                ) : (
                  filteredPartners.map((partner) => {
                    const metrics = computePartnerMetrics(partner.id, clients, commissions);

                    return (
                      <tr key={partner.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="p-3 pl-4 font-mono font-bold text-slate-900">
                          {partner.id}
                        </td>
                        <td className="p-3">
                          <div className="font-bold text-slate-900 text-sm">{partner.name}</div>
                          <div className="text-[10px] text-slate-400">
                            Terms: {partner.terms_accepted_version || "Pending"}
                          </div>
                        </td>
                        <td className="p-3">
                          <div className="font-medium text-slate-800 flex items-center gap-1">
                            <Phone className="h-3 w-3 text-slate-400" />
                            {partner.phone}
                          </div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                            <Mail className="h-3 w-3 text-slate-400" />
                            {partner.email}
                          </div>
                        </td>
                        <td className="p-3">
                          <div className="flex flex-wrap gap-1 max-w-[200px]">
                            {partner.working_locations.map((loc, i) => (
                              <Badge
                                key={i}
                                variant="outline"
                                className="bg-slate-50 text-slate-700 text-[9px] px-1.5 py-0"
                              >
                                {loc}
                              </Badge>
                            ))}
                          </div>
                        </td>
                        <td className="p-3">
                          <div className="font-bold text-slate-900">
                            {metrics.referredCount} shops
                          </div>
                          <div className="text-[10px] text-emerald-600 font-medium">
                            {metrics.installedCount} installed ({metrics.activeStage5Count} active)
                          </div>
                        </td>
                        <td className="p-3">
                          <div className="font-bold text-emerald-700 text-sm">
                            ₹{metrics.commissionEarned.toLocaleString("en-IN")}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Wallet: ₹{Number(partner.wallet_balance ?? 0).toLocaleString("en-IN")} ·{" "}
                            {metrics.transactionCount} records
                            {metrics.commissionPending > 0
                              ? ` · ₹${metrics.commissionPending.toLocaleString("en-IN")} pending`
                              : ""}
                          </div>
                        </td>
                        <td className="p-3">
                          <Badge
                            variant="secondary"
                            className={`text-[10px] font-bold ${
                              partner.status === "active"
                                ? "bg-emerald-100 text-emerald-800"
                                : partner.status === "pending"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-rose-100 text-rose-800"
                            }`}
                          >
                            {partner.status.toUpperCase()}
                          </Badge>
                          {!partner.auth_user_id && (
                            <div className="mt-1">
                              <Badge variant="outline" className="text-[9px] bg-amber-50 text-amber-700 border-amber-300">
                                Auth Missing
                              </Badge>
                            </div>
                          )}
                        </td>
                        <td className="p-3 pr-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {!partner.auth_user_id && (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => handleProvisionAuth(partner)}
                                className="h-7 text-xs text-amber-700 border-amber-300 hover:bg-amber-50 gap-1 font-medium"
                                title="Create & Link Supabase Auth Account"
                              >
                                <KeyRound className="h-3 w-3" /> Link Auth
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleOpenDetails(partner)}
                              className="h-7 text-xs text-blue-600 hover:text-blue-800 hover:bg-blue-50"
                              title="View Details & Bank Info"
                            >
                              <Eye className="h-3.5 w-3.5 mr-1" /> View
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleToggleStatus(partner)}
                              className={`h-7 text-xs ${
                                partner.status === "active"
                                  ? "text-rose-600 hover:text-rose-800 hover:bg-rose-50"
                                  : "text-emerald-600 hover:text-emerald-800 hover:bg-emerald-50"
                              }`}
                              title={partner.status === "active" ? "Suspend Account" : "Activate Account"}
                            >
                              {partner.status === "active" ? "Suspend" : "Activate"}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* ── PARTNER DETAILS & BANK MODAL ──────────────────────────────────── */}
      <Dialog open={detailsModalOpen} onOpenChange={setDetailsModalOpen}>
        <DialogContent className="max-w-2xl w-[95vw] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Users2 className="h-4 w-4 text-[#003B6F]" />
              Partner Profile &amp; Bank Details
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              {selectedPartner?.name} ({selectedPartner?.id}) · {selectedPartner?.email}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2 text-xs">
            {/* Account Overview */}
            <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 rounded-lg border border-slate-100">
              <div>
                <span className="text-[10px] text-slate-500 uppercase font-semibold">Registered Phone</span>
                <p className="font-semibold text-slate-800">{selectedPartner?.phone}</p>
              </div>
              <div>
                <span className="text-[10px] text-slate-500 uppercase font-semibold">Commission Plan</span>
                <p className="font-semibold text-slate-800 capitalize">
                  {selectedPartner?.commission_plan || "Standard"} (₹{selectedPartner?.custom_bonus_amount || 1000}/install)
                </p>
              </div>
              <div>
                <span className="text-[10px] text-slate-500 uppercase font-semibold">Assigned Territories</span>
                <p className="font-semibold text-slate-800">
                  {selectedPartner?.working_locations.join(", ") || "None"}
                </p>
              </div>
              <div>
                <span className="text-[10px] text-slate-500 uppercase font-semibold">Terms Acceptance</span>
                <p className="font-semibold text-emerald-700">
                  {selectedPartner?.terms_accepted_version ? `Accepted ${selectedPartner.terms_accepted_version}` : "Not accepted"}
                </p>
              </div>

              <div className="col-span-2 pt-2 border-t border-slate-200">
                <span className="text-[10px] text-slate-500 uppercase font-semibold">Supabase Auth UUID</span>
                <div className="flex items-center justify-between mt-0.5">
                  <p className="font-mono text-xs">
                    {selectedPartner?.auth_user_id ? (
                      <span className="text-emerald-700 font-bold">✓ {selectedPartner.auth_user_id}</span>
                    ) : (
                      <span className="text-rose-600 font-bold">⚠️ NULL (No Auth Account Linked)</span>
                    )}
                  </p>
                  {!selectedPartner?.auth_user_id && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 text-[10px] text-amber-700 border-amber-300 hover:bg-amber-50 gap-1 font-semibold"
                      onClick={() => handleProvisionAuth(selectedPartner!)}
                    >
                      <KeyRound className="h-3 w-3" /> Create &amp; Link Auth Account
                    </Button>
                  )}
                </div>
              </div>
            </div>

            {/* Commission Ledger Summary (Verified DB Totals) */}
            {selectedPartner && (() => {
              const m = computePartnerMetrics(selectedPartner.id, clients, commissions);
              return (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  <div className="p-2.5 rounded-lg bg-slate-900 text-white">
                    <span className="text-[10px] font-bold text-slate-300 uppercase">Wallet Balance</span>
                    <p className="text-sm font-extrabold text-emerald-400 mt-0.5">
                      ₹{Number(selectedPartner.wallet_balance ?? 0).toLocaleString("en-IN")}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200">
                    <span className="text-[10px] font-bold text-emerald-700 uppercase">Earned Total</span>
                    <p className="text-sm font-extrabold text-emerald-900 mt-0.5">
                      ₹{Math.max(m.commissionEarned, Number(selectedPartner.total_earnings ?? 0)).toLocaleString("en-IN")}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-blue-50 border border-blue-200">
                    <span className="text-[10px] font-bold text-blue-700 uppercase">Available</span>
                    <p className="text-sm font-extrabold text-blue-900 mt-0.5">
                      ₹{m.commissionAvailable.toLocaleString("en-IN")}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                    <span className="text-[10px] font-bold text-slate-600 uppercase">Paid Out</span>
                    <p className="text-sm font-extrabold text-slate-900 mt-0.5">
                      ₹{m.commissionPaid.toLocaleString("en-IN")}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200">
                    <span className="text-[10px] font-bold text-amber-700 uppercase">Pending</span>
                    <p className="text-sm font-extrabold text-amber-900 mt-0.5">
                      ₹{m.commissionPending.toLocaleString("en-IN")}
                    </p>
                  </div>
                </div>
              );
            })()}

            {/* Bank & Payout Details (Protected) */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="font-bold text-slate-800 flex items-center gap-1.5">
                  <Banknote className="h-4 w-4 text-emerald-600" />
                  Payout Bank Account &amp; UPI
                </span>
                {bankDetails?.is_verified ? (
                  <Badge className="bg-emerald-100 text-emerald-800 text-[9px] font-bold border-0">
                    ✓ Verified Account
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-amber-700 border-amber-300 bg-amber-50 text-[9px]">
                    Pending Verification
                  </Badge>
                )}
              </div>

              {loadingBank ? (
                <p className="text-slate-400 py-3 text-center">Loading bank records...</p>
              ) : bankDetails ? (
                <div className="p-3 bg-emerald-50/50 rounded-lg border border-emerald-100 space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-[10px] text-slate-500">Account Holder</span>
                      <p className="font-semibold text-slate-900">{bankDetails.account_holder || "—"}</p>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500">Bank Name</span>
                      <p className="font-semibold text-slate-900">{bankDetails.bank_name || "—"}</p>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500">Account Number (Masked)</span>
                      <p className="font-mono font-bold text-slate-900">
                        {maskAccountNumber(bankDetails.account_number)}
                      </p>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500">IFSC Code</span>
                      <p className="font-mono font-bold text-slate-900">{bankDetails.ifsc_code || "—"}</p>
                    </div>
                  </div>
                  {bankDetails.upi_id && (
                    <div className="pt-2 border-t border-emerald-100 flex items-center justify-between">
                      <span className="text-[10px] text-slate-500">UPI ID / VPA:</span>
                      <span className="font-mono font-bold text-emerald-800">{bankDetails.upi_id}</span>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-slate-500 bg-slate-50 p-3 rounded-md italic">
                  Partner has not entered bank or UPI details yet.
                </p>
              )}
            </div>

            {/* Referred Clients List */}
            <div>
              <span className="font-bold text-slate-800 mb-2 block">
                Referred Medical Shops ({clients.filter((c) => c.partner_id === selectedPartner?.id).length})
              </span>
              <div className="max-h-48 overflow-y-auto border border-slate-100 rounded-md divide-y divide-slate-100">
                {clients.filter((c) => c.partner_id === selectedPartner?.id).length === 0 ? (
                  <p className="p-3 text-slate-400 italic text-center">No referred shops assigned yet.</p>
                ) : (
                  clients
                    .filter((c) => c.partner_id === selectedPartner?.id)
                    .map((c) => {
                      const fiveIdx = resolveClientFiveStageIdx(c);
                      const stageLabel =
                        fiveIdx === 0
                          ? "Stage 0: Cancelled / Rejected"
                          : `Stage ${fiveIdx}: ${
                              INSTALLATION_PIPELINE_5_STAGES.find((s) => s.idx === fiveIdx)?.name ||
                              c.installation_status
                            }`;
                      return (
                        <div key={c.id} className="p-2.5 flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <span className="font-bold text-slate-800">{c.shop_name}</span>
                            <span className="text-slate-400 text-[10px] ml-1.5">
                              ({c.id} · {[c.city, c.state].filter(Boolean).join(", ")})
                            </span>
                          </div>
                          <Badge
                            variant="outline"
                            className={`text-[10px] font-semibold shrink-0 ${
                              fiveIdx === 5
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : fiveIdx === 0
                                ? "bg-rose-50 text-rose-700 border-rose-200"
                                : "bg-slate-50 text-slate-700 border-slate-200"
                            }`}
                          >
                            {stageLabel}
                          </Badge>
                        </div>
                      );
                    })
                )}
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button size="sm" onClick={() => setDetailsModalOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

