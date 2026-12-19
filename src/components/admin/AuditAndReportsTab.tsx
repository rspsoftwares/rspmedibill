import React from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  BarChart3,
  ShieldCheck,
  Download,
  FileSpreadsheet,
  Clock,
  UserCheck,
} from "lucide-react";
import {
  type Client,
  type ReferralCommission,
  type WithdrawalRequest,
  type PortalAuditLog,
  fetchAuditLogs,
} from "@/lib/admin-partner-supabase";
import { toast } from "sonner";

interface AuditAndReportsTabProps {
  clients: Client[];
  commissions: ReferralCommission[];
  withdrawals: WithdrawalRequest[];
}

export function AuditAndReportsTab({ clients, commissions, withdrawals }: AuditAndReportsTabProps) {
  const [auditLogs, setAuditLogs] = React.useState<PortalAuditLog[]>([]);

  React.useEffect(() => {
    fetchAuditLogs().then((logs) => setAuditLogs(logs || []));
  }, []);

  // Helper to trigger CSV download
  const downloadCSV = (filename: string, headers: string[], rows: (string | number)[][]) => {
    const csvContent =
      "data:text/csv;charset=utf-8," +
      [headers.join(","), ...rows.map((e) => e.map((val) => `"${val}"`).join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success(`Exported ${filename}`);
  };

  const handleExportClients = () => {
    const headers = [
      "Client ID",
      "Medical Shop Name",
      "Owner Name",
      "Phone",
      "City",
      "State",
      "Partner ID",
      "Installation Stage",
      "Account Status",
      "Registered Date",
    ];
    const rows = clients.map((c) => [
      c.id,
      c.shop_name,
      c.owner_name,
      c.phone,
      c.city || "",
      c.state,
      c.partner_id || "Direct",
      c.installation_status,
      c.account_status,
      c.created_at,
    ]);
    downloadCSV("rsp_medibill_clients.csv", headers, rows);
  };

  const handleExportCommissions = () => {
    const headers = ["Commission ID", "Partner ID", "Partner Name", "Client ID", "Shop Name", "Amount", "Status", "Date"];
    const rows = commissions.map((c) => [
      c.id,
      c.partner_id,
      c.partner_name || "",
      c.client_id,
      c.client_shop_name || "",
      c.amount,
      c.status,
      c.created_at,
    ]);
    downloadCSV("rsp_medibill_commissions.csv", headers, rows);
  };

  const handleExportWithdrawals = () => {
    const headers = [
      "Withdrawal ID",
      "Partner ID",
      "Partner Name",
      "Amount",
      "Status",
      "Method",
      "Payment Ref",
      "Date",
    ];
    const rows = withdrawals.map((w) => [
      w.id,
      w.partner_id,
      w.partner_name || "",
      w.amount,
      w.status,
      w.payout_method,
      w.payment_ref || "",
      w.created_at,
    ]);
    downloadCSV("rsp_medibill_withdrawals.csv", headers, rows);
  };

  return (
    <div className="space-y-8 min-w-0 w-full">
      {/* ── REPORTS & EXPORTS ─────────────────────────────────────────────── */}
      <div className="space-y-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-[#003B6F]" />
            Business Reports &amp; Data Export
          </h2>
          <p className="text-xs text-slate-500">
            Export client onboarding registries, referral bonus transactions, and payout settlements.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card className="border-slate-200 shadow-xs">
            <CardContent className="p-4 space-y-3">
              <div className="flex items-center gap-2 font-bold text-slate-900 text-sm">
                <FileSpreadsheet className="h-4 w-4 text-blue-600" />
                Clients Registry CSV
              </div>
              <p className="text-xs text-slate-500">
                Full list of all registered medical shops, owner contacts, installation stages, and partner tags.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={handleExportClients}
                className="w-full text-xs font-semibold gap-1.5"
              >
                <Download className="h-3.5 w-3.5" /> Download Clients CSV
              </Button>
            </CardContent>
          </Card>

          <Card className="border-slate-200 shadow-xs">
            <CardContent className="p-4 space-y-3">
              <div className="flex items-center gap-2 font-bold text-slate-900 text-sm">
                <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                Referral Commissions CSV
              </div>
              <p className="text-xs text-slate-500">
                Comprehensive ledger of all ₹1,000 installation bonuses earned by field partners.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={handleExportCommissions}
                className="w-full text-xs font-semibold gap-1.5 text-emerald-700"
              >
                <Download className="h-3.5 w-3.5" /> Download Commissions CSV
              </Button>
            </CardContent>
          </Card>

          <Card className="border-slate-200 shadow-xs">
            <CardContent className="p-4 space-y-3">
              <div className="flex items-center gap-2 font-bold text-slate-900 text-sm">
                <FileSpreadsheet className="h-4 w-4 text-purple-600" />
                Withdrawal Payouts CSV
              </div>
              <p className="text-xs text-slate-500">
                Log of all bank &amp; UPI withdrawal requests, approval records, and UTR transaction codes.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={handleExportWithdrawals}
                className="w-full text-xs font-semibold gap-1.5 text-purple-700"
              >
                <Download className="h-3.5 w-3.5" /> Download Payouts CSV
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* ── SECURITY AUDIT LOG ────────────────────────────────────────────── */}
      <div className="space-y-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-[#00A86B]" />
            Administrative Security Audit Trail
          </h2>
          <p className="text-xs text-slate-500">
            Immutable log of all administrative and financial actions performed across the portal.
          </p>
        </div>

        <Card className="border-slate-200 shadow-xs">
          <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-row items-center justify-between">
            <CardTitle className="text-xs font-bold text-slate-700 uppercase tracking-wider">
              Recent System Events ({auditLogs.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
              {auditLogs.length === 0 ? (
                <div className="p-8 text-center text-slate-400 text-xs">
                  No security events logged yet.
                </div>
              ) : (
                auditLogs.map((log) => (
                  <div key={log.id} className="p-3 hover:bg-slate-50/80 transition-colors flex items-start justify-between gap-3 text-xs">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900">{log.action}</span>
                        <Badge variant="outline" className="text-[9px] bg-slate-50 text-slate-600">
                          {log.entity_type}: {log.entity_id}
                        </Badge>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Actor: <strong className="text-slate-700">{log.actor_name}</strong> ({log.actor_role})
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="text-[10px] text-slate-400 font-mono">
                        {new Date(log.created_at).toLocaleString("en-IN")}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

