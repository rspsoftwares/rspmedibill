import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useSuperAdminData } from "@/components/admin/SuperAdminPortalLayout";
import { PartnersTab } from "@/components/admin/PartnersTab";
import { LeadsTab } from "@/components/admin/LeadsTab";
import { PasswordResetsTab } from "@/components/admin/PasswordResetsTab";
import { Users2, Sparkles, KeyRound } from "lucide-react";

export const Route = createFileRoute("/superadmin/referral-partners")({
  head: () => ({
    meta: [
      { title: "Referral Partners · Super Admin · RSP MediBill" },
      { name: "description", content: "Referral partner network, partner shop leads, and password management." },
    ],
  }),
  component: ReferralPartnersPage,
});

function ReferralPartnersPage() {
  const { partners, clients, commissions, leads, passwordResets, loadAllData, onOpenAddPartner, handleConvertLead } = useSuperAdminData();
  const [subTab, setSubTab] = useState<"partners" | "leads" | "resets">("partners");

  return (
    <div className="space-y-6">
      {/* Sub-navigation tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
        <button
          onClick={() => setSubTab("partners")}
          className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
            subTab === "partners"
              ? "bg-[#00A86B] text-white shadow-xs"
              : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
          }`}
        >
          <Users2 className="h-3.5 w-3.5" />
          <span>Referral Partners ({partners.length})</span>
        </button>

        <button
          onClick={() => setSubTab("leads")}
          className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
            subTab === "leads"
              ? "bg-[#00A86B] text-white shadow-xs"
              : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>Shop Leads ({leads.length})</span>
        </button>

        <button
          onClick={() => setSubTab("resets")}
          className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
            subTab === "resets"
              ? "bg-[#00A86B] text-white shadow-xs"
              : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
          }`}
        >
          <KeyRound className="h-3.5 w-3.5" />
          <span>Password Resets ({passwordResets.filter((r) => r.status === "pending").length})</span>
        </button>
      </div>

      {subTab === "partners" && (
        <PartnersTab
          partners={partners}
          clients={clients}
          commissions={commissions}
          onRefresh={loadAllData}
          onOpenAddPartner={onOpenAddPartner}
        />
      )}

      {subTab === "leads" && (
        <LeadsTab
          leads={leads}
          clients={clients}
          partners={partners}
          onRefresh={loadAllData}
          onConvertLead={handleConvertLead}
        />
      )}

      {subTab === "resets" && (
        <PasswordResetsTab
          requests={passwordResets}
          partners={partners}
          clients={clients}
          onRefresh={loadAllData}
        />
      )}
    </div>
  );
}
