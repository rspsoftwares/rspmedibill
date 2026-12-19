import { createFileRoute } from "@tanstack/react-router";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { History } from "lucide-react";
import { useSupplierErp } from "@/components/supplier/SupplierPortalLayout";

export const Route = createFileRoute("/supplier/audit")({
  head: () => ({ meta: [{ title: "Audit History · RSP MediBill ERP" }] }),
  component: SupplierAuditPage,
});

function SupplierAuditPage() {
  const { state } = useSupplierErp();

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-black text-slate-900 flex items-center gap-2">
          <History className="h-5 w-5 text-[#003B6F]" /> Audit Trail History
        </h1>
        <p className="text-xs text-slate-500">Immutable record of invoices, cancellations, stock transfers, and branch actions.</p>
      </div>

      <Card className="border-slate-200">
        <CardHeader className="py-3"><CardTitle className="text-sm font-bold">Audit Events ({state.auditLogs.length})</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b text-slate-500 text-left">
                <th className="py-2 pr-3">Timestamp</th>
                <th className="py-2 pr-3">Actor</th>
                <th className="py-2 pr-3">Action</th>
                <th className="py-2 pr-3">Entity</th>
                <th className="py-2">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {state.auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="py-2 pr-3 font-mono text-[11px]">{new Date(log.createdAt).toLocaleString()}</td>
                  <td className="py-2 pr-3 font-semibold">{log.actorName}</td>
                  <td className="py-2 pr-3 font-mono">{log.action}</td>
                  <td className="py-2 pr-3 text-slate-500">{log.entityType}</td>
                  <td className="py-2">{log.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
