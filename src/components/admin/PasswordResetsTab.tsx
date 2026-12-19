import React, { useMemo, useState } from "react";
import {
  type PartnerPasswordResetRequest,
  type ReferralPartner,
  type Client,
  approvePasswordReset,
  rejectPasswordReset,
  fetchPasswordResetRequestsDetailed,
} from "@/lib/admin-partner-supabase";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  KeyRound,
  CheckCircle2,
  XCircle,
  Clock,
  RefreshCw,
  Search,
  Copy,
  Check,
  ShieldAlert,
  AlertTriangle,
  History,
  Mail,
  User,
  Calendar,
  Loader2,
  Eye,
  Phone,
  Building2,
} from "lucide-react";
import { toast } from "sonner";

type ResetStatusFilter = "all" | "pending" | "approved" | "rejected" | "completed";

interface PasswordResetsTabProps {
  requests: PartnerPasswordResetRequest[];
  partners?: ReferralPartner[];
  clients?: Client[];
  onRefresh: () => void;
}

export function PasswordResetsTab({
  requests,
  partners = [],
  clients = [],
  onRefresh,
}: PasswordResetsTabProps) {
  const [statusFilter, setStatusFilter] = useState<ResetStatusFilter>("pending");
  const [searchQuery, setSearchQuery] = useState("");
  const [viewingReq, setViewingReq] = useState<PartnerPasswordResetRequest | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Approval Modal State
  const [approvingReq, setApprovingReq] = useState<PartnerPasswordResetRequest | null>(null);
  const [approvalLoading, setApprovalLoading] = useState(false);

  // Approval Result Dialog (1-time credential view)
  const [approvalResult, setApprovalResult] = useState<{
    partnerName: string;
    partnerId: string;
    email: string;
    tempPassword: string;
    expiresAt: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  // Rejection Modal State
  const [rejectingReq, setRejectingReq] = useState<PartnerPasswordResetRequest | null>(null);
  const [rejectionReason, setRejectionReason] = useState("");
  const [rejectionLoading, setRejectionLoading] = useState(false);

  const partnerMap = useMemo(() => {
    const map = new Map<string, ReferralPartner>();
    partners.forEach((p) => map.set(p.id, p));
    return map;
  }, [partners]);

  const partnerShopsMap = useMemo(() => {
    const map = new Map<string, Client[]>();
    clients.forEach((c) => {
      if (!c.partner_id) return;
      const arr = map.get(c.partner_id) || [];
      arr.push(c);
      map.set(c.partner_id, arr);
    });
    return map;
  }, [clients]);

  const statusCounts = useMemo(
    () => ({
      all: requests.length,
      pending: requests.filter((r) => r.status === "pending").length,
      approved: requests.filter((r) => r.status === "approved").length,
      rejected: requests.filter((r) => r.status === "rejected").length,
      completed: requests.filter((r) => r.status === "completed").length,
    }),
    [requests]
  );

  const filteredList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((r) => {
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (!q) return true;
      const linkedPartner = partnerMap.get(r.partner_id);
      const linkedShops = partnerShopsMap.get(r.partner_id) || [];
      const mobile = (r.phone || linkedPartner?.phone || "").toLowerCase();
      return (
        r.id.toLowerCase().includes(q) ||
        r.partner_id.toLowerCase().includes(q) ||
        (r.partner_name && r.partner_name.toLowerCase().includes(q)) ||
        (linkedPartner?.name && linkedPartner.name.toLowerCase().includes(q)) ||
        r.email.toLowerCase().includes(q) ||
        mobile.includes(q) ||
        linkedShops.some(
          (s) =>
            s.shop_name.toLowerCase().includes(q) ||
            s.id.toLowerCase().includes(q)
        )
      );
    });
  }, [requests, statusFilter, searchQuery, partnerMap, partnerShopsMap]);

  const handleRefreshClick = async () => {
    setRefreshing(true);
    setLoadError(null);
    try {
      const check = await fetchPasswordResetRequestsDetailed();
      if (check.error) {
        setLoadError(check.error);
        toast.error(`Unable to refresh password resets: ${check.error}`);
      } else {
        onRefresh();
      }
    } catch (err: any) {
      setLoadError(err?.message || "Failed to load password reset requests.");
    } finally {
      setRefreshing(false);
    }
  };

  // Handle Approve
  const handleConfirmApprove = async () => {
    if (!approvingReq) return;
    setApprovalLoading(true);
    try {
      const res = await approvePasswordReset(approvingReq.id, approvingReq.partner_id);
      toast.success(res.message);
      setApprovalResult({
        partnerName: approvingReq.partner_name || approvingReq.partner_id,
        partnerId: approvingReq.partner_id,
        email: approvingReq.email,
        tempPassword: res.temp_password,
        expiresAt: res.expires_at,
      });
      setApprovingReq(null);
      onRefresh();
    } catch (err: any) {
      toast.error(`Approval failed: ${err.message}`);
    } finally {
      setApprovalLoading(false);
    }
  };

  // Handle Reject
  const handleConfirmReject = async () => {
    if (!rejectingReq) return;
    setRejectionLoading(true);
    try {
      await rejectPasswordReset(rejectingReq.id, rejectingReq.partner_id, rejectionReason.trim());
      toast.success(`Reset request for ${rejectingReq.partner_name || rejectingReq.partner_id} rejected.`);
      setRejectingReq(null);
      setRejectionReason("");
      onRefresh();
    } catch (err: any) {
      toast.error(`Rejection failed: ${err.message}`);
    } finally {
      setRejectionLoading(false);
    }
  };

  const handleCopyCredentials = () => {
    if (!approvalResult) return;
    const text = `RSP MediBill Referral Partner Credentials\nPartner ID: ${approvalResult.partnerId}\nEmail: ${approvalResult.email}\nTemporary Password: ${approvalResult.tempPassword}\nNote: Valid for 24 hours. You must change your password at first sign-in.`;
    navigator.clipboard.writeText(text);
    setCopied(true);
    toast.success("Credentials copied to clipboard");
    setTimeout(() => setCopied(false), 3000);
  };

  return (
    <div className="space-y-5 min-w-0">
      {/* ── Top Header ──────────────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-[#0B2545] flex items-center gap-2">
            <KeyRound className="h-6 w-6 text-[#1677D2]" />
            Password Reset Requests
          </h2>
          <p className="text-xs text-slate-500 font-medium mt-0.5">
            Review, verify, approve, or reject referral partner reset requests. Existing passwords are never stored or displayed.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleRefreshClick}
            disabled={refreshing}
            className="text-xs border-slate-200 hover:bg-slate-50 text-slate-700 h-9 gap-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "Refreshing..." : "Refresh"}
          </Button>
        </div>
      </div>

      {loadError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
            <span>Failed to load password reset requests: {loadError}</span>
          </div>
          <Button size="sm" variant="outline" onClick={handleRefreshClick} className="h-7 text-[11px] bg-white">
            Retry
          </Button>
        </div>
      )}

      {/* ── Status Filters & Search Bar ────────────────────────────────────────── */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200/90 shadow-2xs">
        <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-lg">
          {(
            [
              { key: "all", label: "All", count: statusCounts.all },
              { key: "pending", label: "Pending", count: statusCounts.pending },
              { key: "approved", label: "Approved", count: statusCounts.approved },
              { key: "rejected", label: "Rejected", count: statusCounts.rejected },
              { key: "completed", label: "Completed", count: statusCounts.completed },
            ] as const
          ).map((f) => (
            <button
              key={f.key}
              onClick={() => setStatusFilter(f.key)}
              className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                statusFilter === f.key
                  ? "bg-white text-[#1677D2] shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <span>{f.label}</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                  statusFilter === f.key
                    ? f.key === "pending" && f.count > 0
                      ? "bg-amber-500 text-white"
                      : "bg-slate-100 text-[#1677D2]"
                    : "bg-slate-200/70 text-slate-600"
                }`}
              >
                {f.count}
              </span>
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-80">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            placeholder="Search by shop, partner, mobile, or email..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9 text-xs h-9 border-slate-200 focus-visible:ring-[#1677D2]"
          />
        </div>
      </div>

      {/* ── Table Container ─────────────────────────────────────────────────── */}
      <Card className="border border-slate-200/90 rounded-2xl shadow-2xs bg-white overflow-hidden">
        <div className="overflow-x-auto max-w-full">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider text-[10px]">
                <th className="p-3.5 pl-5">Request ID</th>
                <th className="p-3.5">Partner</th>
                <th className="p-3.5">Contact</th>
                <th className="p-3.5">Requested At</th>
                <th className="p-3.5">Status &amp; Audit Details</th>
                <th className="p-3.5 pr-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredList.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-12 text-center text-slate-400">
                    <KeyRound className="h-8 w-8 mx-auto mb-2 text-slate-300" />
                    <p className="font-semibold text-slate-600">
                      {searchQuery
                        ? `No password reset requests match "${searchQuery}"`
                        : statusFilter === "all"
                        ? "No password reset requests recorded"
                        : `No ${statusFilter} password reset requests`}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      When referral partners request a password reset, requests and admin decisions appear here.
                    </p>
                  </td>
                </tr>
              ) : (
                filteredList.map((req) => {
                  const linkedPartner = partnerMap.get(req.partner_id);
                  const mobileDisplay = req.phone || linkedPartner?.phone;
                  const statusBadgeCls =
                    req.status === "pending"
                      ? "bg-amber-100 text-amber-800 hover:bg-amber-100"
                      : req.status === "approved"
                      ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-100"
                      : req.status === "completed"
                      ? "bg-blue-100 text-blue-800 hover:bg-blue-100"
                      : "bg-rose-100 text-rose-800 hover:bg-rose-100";

                  return (
                    <tr key={req.id} className="hover:bg-slate-50/60 transition-colors">
                      {/* Request ID */}
                      <td className="p-3.5 pl-5 font-mono text-[11px] font-bold text-slate-800 whitespace-nowrap">
                        {req.id}
                      </td>

                      {/* Partner */}
                      <td className="p-3.5">
                        <div className="font-bold text-slate-900">
                          {req.partner_name || linkedPartner?.name || req.partner_id}
                        </div>
                        <div className="text-[10px] font-mono text-[#1677D2] font-semibold">
                          {req.partner_id}
                        </div>
                      </td>

                      {/* Contact */}
                      <td className="p-3.5">
                        <div className="flex items-center gap-1.5 text-slate-700">
                          <Mail className="h-3 w-3 text-slate-400 shrink-0" />
                          <span className="break-all">{req.email}</span>
                        </div>
                        {mobileDisplay && (
                          <div className="flex items-center gap-1 text-[10px] text-slate-500 font-mono mt-0.5">
                            <Phone className="h-2.5 w-2.5 text-slate-400 shrink-0" />
                            <span>{mobileDisplay}</span>
                          </div>
                        )}
                      </td>

                      {/* Requested At */}
                      <td className="p-3.5 whitespace-nowrap">
                        <div className="text-slate-800 font-medium">
                          {new Date(req.requested_at).toLocaleDateString("en-IN")}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {new Date(req.requested_at).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </div>
                      </td>

                      {/* Status & Audit Details */}
                      <td className="p-3.5 max-w-xs">
                        <div className="space-y-1">
                          <Badge className={`text-[9px] uppercase font-bold ${statusBadgeCls}`}>
                            {req.status}
                          </Badge>
                          {req.reason && (
                            <p className="text-slate-600 italic text-[11px] truncate" title={req.reason}>
                              {req.reason}
                            </p>
                          )}
                          {req.approved_by && (
                            <div className="text-[10px] text-slate-500">
                              Approved by <span className="font-semibold text-slate-700">{req.approved_by}</span>
                              {req.approved_at ? ` · ${new Date(req.approved_at).toLocaleDateString("en-IN")}` : ""}
                            </div>
                          )}
                          {req.rejected_by && (
                            <div className="text-[10px] text-slate-500">
                              Rejected by <span className="font-semibold text-slate-700">{req.rejected_by}</span>
                              {req.rejection_reason && (
                                <p className="text-rose-600 italic mt-0.5">"{req.rejection_reason}"</p>
                              )}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Actions */}
                      <td className="p-3.5 pr-5 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setViewingReq(req)}
                            className="text-slate-700 border-slate-200 hover:bg-slate-50 text-xs h-7 px-2 font-medium gap-1"
                          >
                            <Eye className="h-3.5 w-3.5" /> Details
                          </Button>

                          {req.status === "pending" && (
                            <>
                              <Button
                                size="sm"
                                onClick={() => setApprovingReq(req)}
                                className="bg-[#08A66A] hover:bg-[#078d59] text-white text-xs h-7 px-2.5 font-bold gap-1 shadow-2xs"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  setRejectingReq(req);
                                  setRejectionReason("");
                                }}
                                className="text-rose-700 border-rose-200 hover:bg-rose-50 text-xs h-7 px-2.5 font-medium gap-1"
                              >
                                <XCircle className="h-3.5 w-3.5" /> Reject
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* ── DIALOG 0: Request Details ────────────────────────────────────────── */}
      <Dialog open={!!viewingReq} onOpenChange={(open) => !open && setViewingReq(null)}>
        <DialogContent className="max-w-lg w-[95vw] bg-white rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-[#1677D2]" />
              Password Reset Request Details
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Request {viewingReq?.id} · Audit &amp; security metadata (existing passwords are never stored or displayed).
            </DialogDescription>
          </DialogHeader>

          {viewingReq && (() => {
            const linkedPartner = partnerMap.get(viewingReq.partner_id);
            const linkedShops = partnerShopsMap.get(viewingReq.partner_id) || [];
            return (
              <div className="space-y-3 text-xs py-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-400">Partner</div>
                    <div className="font-bold text-slate-900 mt-0.5">
                      {viewingReq.partner_name || linkedPartner?.name || viewingReq.partner_id}
                    </div>
                    <div className="font-mono text-[10px] text-[#1677D2]">{viewingReq.partner_id}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-400">Status</div>
                    <div className="mt-1">
                      <Badge className="uppercase text-[10px]">{viewingReq.status}</Badge>
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-400">Registered Email</div>
                    <div className="font-mono text-slate-800 mt-0.5 break-all">{viewingReq.email}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-400">Mobile Number</div>
                    <div className="font-mono text-slate-800 mt-0.5">
                      {viewingReq.phone || linkedPartner?.phone || "—"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-400">Requested At</div>
                    <div className="text-slate-700 mt-0.5">
                      {new Date(viewingReq.requested_at).toLocaleString("en-IN")}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-400">Last Updated</div>
                    <div className="text-slate-700 mt-0.5">
                      {viewingReq.updated_at ? new Date(viewingReq.updated_at).toLocaleString("en-IN") : "—"}
                    </div>
                  </div>
                </div>

                {linkedShops.length > 0 && (
                  <div className="p-3 rounded-xl border border-slate-200 bg-white">
                    <div className="text-[10px] font-bold uppercase text-slate-400 mb-1 flex items-center gap-1">
                      <Building2 className="h-3 w-3" /> Associated Referred Shops ({linkedShops.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {linkedShops.slice(0, 8).map((s) => (
                        <Badge key={s.id} variant="outline" className="text-[10px] font-medium">
                          {s.shop_name} ({s.id})
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="text-[10px] font-bold uppercase text-slate-400">Partner Reason</div>
                  <div className="text-slate-700 mt-0.5 italic">
                    {viewingReq.reason || "No reason specified."}
                  </div>
                </div>

                {(viewingReq.approved_by || viewingReq.rejected_by) && (
                  <div className="p-3 rounded-xl border border-slate-200 bg-white space-y-1">
                    <div className="text-[10px] font-bold uppercase text-slate-400">Admin Audit Trail</div>
                    {viewingReq.approved_by && (
                      <div className="text-emerald-800">
                        Approved by <strong>{viewingReq.approved_by}</strong>
                        {viewingReq.approved_at ? ` on ${new Date(viewingReq.approved_at).toLocaleString("en-IN")}` : ""}
                      </div>
                    )}
                    {viewingReq.rejected_by && (
                      <div className="text-rose-800">
                        Rejected by <strong>{viewingReq.rejected_by}</strong>
                        {viewingReq.rejected_at ? ` on ${new Date(viewingReq.rejected_at).toLocaleString("en-IN")}` : ""}
                        {viewingReq.rejection_reason ? ` — Reason: "${viewingReq.rejection_reason}"` : ""}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          <DialogFooter className="gap-2">
            {viewingReq?.status === "pending" && (
              <>
                <Button
                  size="sm"
                  onClick={() => {
                    const target = viewingReq;
                    setViewingReq(null);
                    setApprovingReq(target);
                  }}
                  className="bg-[#08A66A] hover:bg-[#078d59] text-white text-xs h-8 font-bold"
                >
                  Approve Reset
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const target = viewingReq;
                    setViewingReq(null);
                    setRejectingReq(target);
                    setRejectionReason("");
                  }}
                  className="text-rose-700 border-rose-200 hover:bg-rose-50 text-xs h-8"
                >
                  Reject
                </Button>
              </>
            )}
            <Button size="sm" variant="outline" onClick={() => setViewingReq(null)} className="text-xs h-8">
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── DIALOG 1: Confirm Approval ───────────────────────────────────────── */}
      <Dialog open={!!approvingReq} onOpenChange={(open) => !open && setApprovingReq(null)}>
        <DialogContent className="max-w-md bg-white rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-[#08A66A]" />
              Approve Partner Password Reset
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500 mt-1">
              Issue a new single-use temporary password for this partner.
            </DialogDescription>
          </DialogHeader>

          {approvingReq && (
            <div className="space-y-3 py-2 text-xs">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-500">Partner:</span>
                  <span className="font-bold text-slate-900">
                    {approvingReq.partner_name || approvingReq.partner_id} ({approvingReq.partner_id})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Email:</span>
                  <span className="font-mono text-slate-700">{approvingReq.email}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Requested:</span>
                  <span className="text-slate-700">{new Date(approvingReq.requested_at).toLocaleString()}</span>
                </div>
                {approvingReq.reason && (
                  <div className="pt-1 border-t border-slate-200/60 mt-1">
                    <span className="text-slate-500">Reason: </span>
                    <span className="text-slate-700 italic">{approvingReq.reason}</span>
                  </div>
                )}
              </div>

              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-emerald-900 text-[11px] space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <ShieldAlert className="h-4 w-4 text-[#08A66A] shrink-0" />
                  Security Policy:
                </div>
                <ul className="list-disc pl-4 space-y-0.5 text-[10px] text-emerald-800">
                  <li>A cryptographically secure temporary password will be generated.</li>
                  <li>Temporary credentials expire in 24 hours.</li>
                  <li>Mandatory password change will be enforced immediately on partner sign-in.</li>
                </ul>
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setApprovingReq(null)}
              disabled={approvalLoading}
              className="text-xs"
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleConfirmApprove}
              disabled={approvalLoading}
              className="bg-[#08A66A] hover:bg-[#078d59] text-white text-xs gap-1.5 font-bold"
            >
              {approvalLoading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Generating Credentials...
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" /> Confirm &amp; Issue Password
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── DIALOG 2: Temporary Credentials Result (One-Time View) ────────────── */}
      <Dialog open={!!approvalResult} onOpenChange={(open) => !open && setApprovalResult(null)}>
        <DialogContent className="max-w-md bg-white rounded-2xl border-emerald-200">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-[#08A66A]" />
              New Temporary Credentials Issued
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500 mt-1">
              Provide these temporary credentials to the partner. For security, this password will not be shown again.
            </DialogDescription>
          </DialogHeader>

          {approvalResult && (
            <div className="space-y-3 py-2 text-xs">
              <div className="bg-slate-900 text-white p-4 rounded-xl space-y-2 font-mono">
                <div className="flex justify-between items-center text-[11px] text-slate-400 border-b border-slate-800 pb-1.5">
                  <span>Partner ID</span>
                  <span className="text-emerald-400 font-bold">{approvalResult.partnerId}</span>
                </div>
                <div className="flex justify-between items-center text-[11px] text-slate-400 border-b border-slate-800 pb-1.5">
                  <span>Email</span>
                  <span className="text-slate-200">{approvalResult.email}</span>
                </div>
                <div className="flex justify-between items-center text-[11px] text-slate-400 pt-1">
                  <span>Temporary Password</span>
                  <span className="text-amber-400 text-sm font-bold tracking-wider select-all">
                    {approvalResult.tempPassword}
                  </span>
                </div>
              </div>

              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-amber-900 text-[11px]">
                <div className="font-semibold flex items-center gap-1.5 mb-0.5">
                  <Clock className="h-3.5 w-3.5 text-amber-700" />
                  Expires in 24 Hours:
                </div>
                <p className="text-[10px] text-amber-800">
                  Valid until {new Date(approvalResult.expiresAt).toLocaleTimeString()} ({new Date(approvalResult.expiresAt).toLocaleDateString()}).
                  The partner will be forced to choose a permanent password immediately upon login.
                </p>
              </div>

              <Button
                type="button"
                onClick={handleCopyCredentials}
                className="w-full bg-[#1677D2] hover:bg-[#1260aa] text-white text-xs h-9 gap-1.5 font-semibold"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? "Copied Credentials to Clipboard!" : "Copy Credentials Text"}
              </Button>
            </div>
          )}

          <DialogFooter>
            <Button
              size="sm"
              onClick={() => setApprovalResult(null)}
              className="bg-slate-800 hover:bg-slate-900 text-white text-xs w-full sm:w-auto"
            >
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── DIALOG 3: Confirm Rejection ───────────────────────────────────────── */}
      <Dialog open={!!rejectingReq} onOpenChange={(open) => !open && setRejectingReq(null)}>
        <DialogContent className="max-w-md bg-white rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <XCircle className="h-5 w-5 text-rose-600" />
              Reject Password Reset Request
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500 mt-1">
              Decline this partner's password reset request without modifying their account.
            </DialogDescription>
          </DialogHeader>

          {rejectingReq && (
            <div className="space-y-3 py-2 text-xs">
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-slate-700">
                Partner: <span className="font-bold">{rejectingReq.partner_name || rejectingReq.partner_id}</span> ({rejectingReq.partner_id})
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-slate-700">Rejection Reason</Label>
                <Textarea
                  placeholder="e.g. Identity could not be verified, suspicious request, please contact phone support"
                  value={rejectionReason}
                  onChange={(e) => setRejectionReason(e.target.value)}
                  rows={3}
                  className="text-xs border-slate-200 resize-none focus-visible:ring-rose-500"
                />
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setRejectingReq(null)}
              disabled={rejectionLoading}
              className="text-xs"
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleConfirmReject}
              disabled={rejectionLoading}
              className="bg-rose-600 hover:bg-rose-700 text-white text-xs gap-1.5 font-bold"
            >
              {rejectionLoading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Rejecting...
                </>
              ) : (
                <>
                  <XCircle className="h-3.5 w-3.5" /> Confirm Rejection
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

