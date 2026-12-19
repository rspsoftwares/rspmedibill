import { createFileRoute } from "@tanstack/react-router";
import { useSuperAdminData } from "@/components/admin/SuperAdminPortalLayout";
import { LeadsTab } from "@/components/admin/LeadsTab";

export const Route = createFileRoute("/superadmin/partner-leads")({
  head: () => ({
    meta: [
      { title: "Partner Leads · Super Admin · RSP MediBill" },
      { name: "description", content: "Partner-submitted shop leads and conversion tracking." },
    ],
  }),
  component: PartnerLeadsPage,
});

function PartnerLeadsPage() {
  const { leads, clients, partners, loadAllData, handleConvertLead } = useSuperAdminData();

  return (
    <LeadsTab
      leads={leads}
      clients={clients}
      partners={partners}
      onRefresh={loadAllData}
      onConvertLead={handleConvertLead}
    />
  );
}
