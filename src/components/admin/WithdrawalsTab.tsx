import React, { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  Banknote,
  CheckCircle2,
  XCircle,
  Search,
  CreditCard,
  Building2,
  Calendar,
  AlertTriangle,
} from "lucide-react";
import {
  type WithdrawalRequest,
  type ReferralPartner,
  updateWithdrawalStatus,
} from "@/lib/admin-partner-supabase";
import { toast } from "sonner";

interface WithdrawalsTabProps {
  withdrawals: WithdrawalRequest[];
  partners: ReferralPartner[];
  onRefresh: () => void;
}

export function WithdrawalsTab({ withdrawals, partners, onRefresh }: WithdrawalsTabProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  // Payout action modal
  const [selectedReq, setSelectedReq] = useState<WithdrawalRequest | null>(null);
  const [payoutModalOpen, setPayoutModalOpen] = useState(false);
  const [paymentRef, setPaymentRef] = useState("");
  const [adminNotes, setAdminNotes] = useState("");
  const [savingPayout, setSavingPayout] = useState(false);

  const filtered = withdrawals.filter((w) => {
    const q = search.toLowerCase();
    const matchSearch =
      w.id.toLowerCase().includes(q) ||
      (w.partner_name && w.partner_name.toLowerCase().includes(q)) ||
      w.partner_id.toLowerCase().includes(q) ||
      (w.payment_ref && w.payment_ref.toLowerCase().includes(q));

    const matchStatus = statusFilter === "all" || w.status === statusFilter;
    return matchSearch && matchStatus;
  });

  const handleOpenPayoutModal = (req: WithdrawalRequest) => {
    setSelectedReq(req);
    setPaymentRef(req.payment_ref || "");
    setAdminNotes(req.admin_notes || "");
    setPayoutModalOpen(true);
  };

  const handleConfirmPayout = async () => {
    if (!selectedReq) return;
    if (!paymentRef.trim()) {
      toast.error("Please enter the Bank UTR / Payment Reference Number");
      return;
    }

    setSavingPayout(true);
    try {
      await updateWithdrawalStatus(selectedReq.id, "paid", paymentRef.trim(), adminNotes.trim(), "Admin");
      toast.success(`Withdrawal ${selectedReq.id} marked as Paid with Ref: ${paymentRef}`);
      setPayoutModalOpen(false);
      onRefresh();
    } catch (e: any) {
      toast.error(`Failed to update payout: ${e.message}`);
    } finally {
      setSavingPayout(false);
    }
  };

  const handleQuickStatus = async (
    req: WithdrawalRequest,
    status: "under_review" | "approved" | "processing" | "paid" | "rejected",
  ) => {
    if (status === "rejected" && !confirm(`Reject withdrawal request ${req.id}?`)) return;

    try {
      await updateWithdrawalStatus(req.id, status, "", "", "Admin");
      toast.success(`Withdrawal ${req.id} set to ${status}`);
      onRefresh();
    } catch (e: any) {
      toast.error(`Failed: ${e.message}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div>
        <h2 className="text-xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
          <Banknote className="h-5 w-5 text-[#003B6F]" />
          Partner Withdrawal Requests &amp; Payouts
        </h2>
        <p className="text-xs text-slate-500">
          Review, approve, and disburse referral commission payouts with complete UTR / banking audit trails.
        </p>
      </div>

      {/* Filter Bar */}
      <Card className="border-slate-200 shadow-2xs min-w-0">
        <CardContent className="p-3.5 flex flex-col md:flex-row items-stretch md:items-center gap-3">
          <div className="relative flex-1 w-full min-w-0">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Search by request ID (WD-...), partner name, or UTR payment ref..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 text-xs h-9"
            />
          </div>

          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="text-xs h-9 w-full md:w-[160px]">
              <SelectValue placeholder="Request Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Requests</SelectItem>
              <SelectItem value="requested">Requested (New)</SelectItem>
              <SelectItem value="under_review">Under Review</SelectItem>
              <SelectItem value="approved">Approved</SelectItem>
              <SelectItem value="paid">Paid &amp; Settled</SelectItem>
              <SelectItem value="rejected">Rejected</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      {/* Table */}
      <Card className="border-slate-200 shadow-xs min-w-0 overflow-hidden">
        <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-row items-center justify-between">
          <CardTitle className="text-xs font-bold text-slate-700 uppercase tracking-wider">
            Showing {filtered.length} Withdrawal Requests
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                <tr>
                  <th className="p-3 pl-4">Request ID</th>
                  <th className="p-3">Partner</th>
                  <th className="p-3">Requested Amount</th>
                  <th className="p-3">Payout Destination</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Payment Reference / Date</th>
                  <th className="p-3 pr-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-400">
                      No withdrawal requests found.
                    </td>
                  </tr>
                ) : (
                  filtered.map((req) => (
                    <tr key={req.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="p-3 pl-4 font-mono font-bold text-slate-900">{req.id}</td>
                      <td className="p-3">
                        <div className="font-bold text-slate-900">{req.partner_name || "Partner"}</div>
                        <Badge variant="outline" className="bg-purple-50 text-purple-700 text-[9px] mt-0.5">
                          {req.partner_id}
                        </Badge>
                      </td>
                      <td className="p-3">
                        <span className="text-sm font-extrabold text-slate-900">
                          ₹{req.amount.toLocaleString()}
                        </span>
                      </td>
                      <td className="p-3">
                        {req.payout_method === "bank" ? (
                          <div className="text-slate-800">
                            <div className="font-medium">{req.payout_details?.bank_name || "Bank Account"}</div>
                            <div className="text-[10px] text-slate-500 font-mono">
                              A/C: {req.payout_details?.account_number_masked || "••••••••"}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              IFSC: {req.payout_details?.ifsc_code || "—"}
                            </div>
                          </div>
                        ) : (
                          <div className="text-slate-800">
                            <span className="font-bold text-emerald-700 text-[11px]">UPI:</span>{" "}
                            <span className="font-mono text-[11px]">{req.payout_details?.upi_id || "—"}</span>
                          </div>
                        )}
                      </td>
                      <td className="p-3">
                        <Badge
                          variant="secondary"
                          className={`text-[10px] font-bold ${
                            req.status === "paid"
                              ? "bg-emerald-100 text-emerald-800"
                              : req.status === "approved"
                              ? "bg-blue-100 text-blue-800"
                              : req.status === "requested"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-rose-100 text-rose-800"
                          }`}
                        >
                          {req.status.toUpperCase()}
                        </Badge>
                      </td>
                      <td className="p-3">
                        {req.payment_ref ? (
                          <div>
                            <div className="font-mono font-bold text-slate-900 text-[11px]">
                              UTR: {req.payment_ref}
                            </div>
                            {req.payment_date && (
                              <div className="text-[10px] text-slate-500">
                                {new Date(req.payment_date).toLocaleDateString("en-IN")}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400 italic">Not disbursed yet</span>
                        )}
                      </td>
                      <td className="p-3 pr-4 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {req.status !== "paid" && (
                            <Button
                              size="sm"
                              onClick={() => handleOpenPayoutModal(req)}
                              className="bg-[#00A86B] hover:bg-[#00925d] text-white text-xs h-7 px-2 font-semibold"
                            >
                              Record Payout
                            </Button>
                          )}
                          {req.status === "requested" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleQuickStatus(req, "approved")}
                              className="text-blue-600 hover:text-blue-800 hover:bg-blue-50 text-xs h-7 px-2"
                            >
                              Approve
                            </Button>
                          )}
                          {req.status !== "rejected" && req.status !== "paid" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleQuickStatus(req, "rejected")}
                              className="text-rose-600 hover:text-rose-800 hover:bg-rose-50 text-xs h-7 px-2"
                            >
                              Reject
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* ── RECORD PAYOUT MODAL ───────────────────────────────────────────── */}
      <Dialog open={payoutModalOpen} onOpenChange={setPayoutModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Banknote className="h-5 w-5 text-emerald-600" />
              Record Commission Payout &amp; UTR
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Disbursing <strong>₹{selectedReq?.amount.toLocaleString()}</strong> to partner{" "}
              <strong>{selectedReq?.partner_name}</strong> ({selectedReq?.partner_id}).
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3.5 py-2 text-xs">
            {/* Destination summary */}
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
              <div className="text-[11px] font-semibold text-slate-700 mb-1">Payment Destination:</div>
              {selectedReq?.payout_method === "bank" ? (
                <div className="space-y-0.5 text-slate-800">
                  <div>Bank: <strong>{selectedReq.payout_details?.bank_name}</strong></div>
                  <div>A/C: <span className="font-mono font-bold">{selectedReq.payout_details?.account_number_masked}</span></div>
                  <div>IFSC: <span className="font-mono font-bold">{selectedReq.payout_details?.ifsc_code}</span></div>
                </div>
              ) : (
                <div className="text-slate-800">
                  UPI ID: <span className="font-mono font-bold text-emerald-700">{selectedReq?.payout_details?.upi_id}</span>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Bank UTR / UPI Transaction Reference Number *</Label>
              <Input
                placeholder="e.g. SBI20261031998821 or 430129841249"
                value={paymentRef}
                onChange={(e) => setPaymentRef(e.target.value)}
                className="font-mono text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Internal Admin Notes</Label>
              <Input
                placeholder="e.g. Processed via IMPS net banking"
                value={adminNotes}
                onChange={(e) => setAdminNotes(e.target.value)}
                className="text-xs"
              />
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" size="sm" onClick={() => setPayoutModalOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleConfirmPayout}
              disabled={savingPayout}
              className="bg-[#00A86B] hover:bg-[#00925d] text-white font-semibold"
            >
              {savingPayout ? "Recording..." : "Confirm & Mark as Paid"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

