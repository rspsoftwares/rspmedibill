import React, { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Percent,
  CheckCircle2,
  XCircle,
  Banknote,
  Search,
  ArrowRight,
  ShieldAlert,
} from "lucide-react";
import {
  type ReferralCommission,
  type ReferralPartner,
  updateCommissionStatus,
} from "@/lib/admin-partner-supabase";
import { toast } from "sonner";

interface CommissionsTabProps {
  commissions: ReferralCommission[];
  partners: ReferralPartner[];
  onRefresh: () => void;
}

export function CommissionsTab({ commissions, partners, onRefresh }: CommissionsTabProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  const filtered = commissions.filter((c) => {
    const q = search.toLowerCase();
    const matchSearch =
      c.id.toLowerCase().includes(q) ||
      (c.partner_name && c.partner_name.toLowerCase().includes(q)) ||
      (c.client_shop_name && c.client_shop_name.toLowerCase().includes(q)) ||
      c.partner_id.toLowerCase().includes(q) ||
      c.client_id.toLowerCase().includes(q);

    const matchStatus = statusFilter === "all" || c.status === statusFilter;
    return matchSearch && matchStatus;
  });

  const handleUpdateStatus = async (
    comm: ReferralCommission,
    newStatus: "pending" | "approved" | "available" | "paid" | "reversed",
  ) => {
    if (newStatus === "reversed" && !confirm(`Are you sure you want to reverse commission ${comm.id}?`)) {
      return;
    }

    try {
      await updateCommissionStatus(comm.id, newStatus, "", "Admin");
      toast.success(`Commission ${comm.id} marked as ${newStatus}`);
      onRefresh();
    } catch (e: any) {
      toast.error(`Failed to update commission: ${e.message}`);
    }
  };

  const totalCommissionsAmount = commissions
    .filter((c) => c.status !== "reversed")
    .reduce((sum, c) => sum + Number(c.amount), 0);

  const availableAmount = commissions
    .filter((c) => c.status === "available")
    .reduce((sum, c) => sum + Number(c.amount), 0);

  const paidAmount = commissions
    .filter((c) => c.status === "paid")
    .reduce((sum, c) => sum + Number(c.amount), 0);

  return (
    <div className="space-y-6 min-w-0 w-full">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <Percent className="h-5 w-5 text-[#003B6F]" />
            Referral Commissions Ledger
          </h2>
          <p className="text-xs text-slate-500">
            Immutable log of referral bonuses earned by partners upon verified paid Stage 5 activations.
          </p>
        </div>
      </div>

      {/* Summary KPI Badges */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="border-slate-200 shadow-2xs">
          <CardContent className="p-4">
            <span className="text-xs text-slate-500 font-semibold">Total Commissions Issued</span>
            <div className="text-xl font-bold text-slate-900 mt-1">₹{totalCommissionsAmount.toLocaleString()}</div>
            <span className="text-[10px] text-slate-500">{commissions.length} transactions</span>
          </CardContent>
        </Card>

        <Card className="border-slate-200 shadow-2xs">
          <CardContent className="p-4">
            <span className="text-xs text-emerald-700 font-semibold">Available for Partner Withdrawal</span>
            <div className="text-xl font-bold text-emerald-700 mt-1">₹{availableAmount.toLocaleString()}</div>
            <span className="text-[10px] text-emerald-600 font-medium">Approved &amp; verified</span>
          </CardContent>
        </Card>

        <Card className="border-slate-200 shadow-2xs">
          <CardContent className="p-4">
            <span className="text-xs text-blue-700 font-semibold">Total Paid Out</span>
            <div className="text-xl font-bold text-blue-700 mt-1">₹{paidAmount.toLocaleString()}</div>
            <span className="text-[10px] text-blue-600 font-medium">Disbursed to bank/UPI</span>
          </CardContent>
        </Card>
      </div>

      {/* Filter Bar */}
      <Card className="border-slate-200 shadow-2xs min-w-0">
        <CardContent className="p-3.5 flex flex-col md:flex-row items-stretch md:items-center gap-3">
          <div className="relative flex-1 w-full min-w-0">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Search by commission ID, partner name, shop name, or ID..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 text-xs h-9"
            />
          </div>

          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="text-xs h-9 w-full md:w-[160px]">
              <SelectValue placeholder="Commission Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              <SelectItem value="available">Available</SelectItem>
              <SelectItem value="paid">Paid</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="reversed">Reversed / Cancelled</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      {/* Table */}
      <Card className="border-slate-200 shadow-xs min-w-0 overflow-hidden">
        <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-row items-center justify-between">
          <CardTitle className="text-xs font-bold text-slate-700 uppercase tracking-wider">
            Showing {filtered.length} Commission Records
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                <tr>
                  <th className="p-3 pl-4">Comm. ID</th>
                  <th className="p-3">Partner Details</th>
                  <th className="p-3">Client / Medical Shop</th>
                  <th className="p-3">Amount</th>
                  <th className="p-3">Trigger Reason</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 pr-4 text-right">Admin Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-400">
                      No commission records found.
                    </td>
                  </tr>
                ) : (
                  filtered.map((comm) => (
                    <tr key={comm.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="p-3 pl-4 font-mono font-bold text-slate-900">{comm.id}</td>
                      <td className="p-3">
                        <div className="font-bold text-slate-900">{comm.partner_name || "Partner"}</div>
                        <Badge variant="outline" className="bg-purple-50 text-purple-700 text-[9px] mt-0.5">
                          {comm.partner_id}
                        </Badge>
                      </td>
                      <td className="p-3">
                        <div className="font-semibold text-slate-800">{comm.client_shop_name || "Medical Shop"}</div>
                        <div className="text-[10px] text-slate-400 font-mono">{comm.client_id}</div>
                      </td>
                      <td className="p-3">
                        <span className="text-sm font-extrabold text-emerald-700">₹{comm.amount.toLocaleString()}</span>
                      </td>
                      <td className="p-3 text-slate-600">{comm.trigger_reason}</td>
                      <td className="p-3">
                        <Badge
                          variant="secondary"
                          className={`text-[10px] font-bold ${
                            comm.status === "paid"
                              ? "bg-blue-100 text-blue-800"
                              : comm.status === "available"
                              ? "bg-emerald-100 text-emerald-800"
                              : comm.status === "pending"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-rose-100 text-rose-800"
                          }`}
                        >
                          {comm.status.toUpperCase()}
                        </Badge>
                      </td>
                      <td className="p-3 pr-4 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {comm.status === "pending" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleUpdateStatus(comm, "available")}
                              className="h-7 text-xs text-emerald-600 hover:text-emerald-800 hover:bg-emerald-50"
                            >
                              Approve
                            </Button>
                          )}
                          {comm.status === "available" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleUpdateStatus(comm, "paid")}
                              className="h-7 text-xs text-blue-600 hover:text-blue-800 hover:bg-blue-50"
                            >
                              Mark Paid
                            </Button>
                          )}
                          {comm.status !== "reversed" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleUpdateStatus(comm, "reversed")}
                              className="h-7 text-xs text-rose-600 hover:text-rose-800 hover:bg-rose-50"
                            >
                              Reverse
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
    </div>
  );
}

