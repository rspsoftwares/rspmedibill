import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { TAB_TO_ROUTE, useSuperAdminData } from "@/components/admin/SuperAdminPortalLayout";
import { DashboardTab } from "@/components/admin/DashboardTab";
import { type AdminTabKey } from "@/components/admin/AdminSidebar";

export const Route = createFileRoute("/superadmin/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard · Super Admin · RSP MediBill" },
      { name: "description", content: "Overview of RSP MediBill referral program and business performance." },
    ],
  }),
  component: DashboardPage,
});

function DashboardPage() {
  const {
    clients,
    partners,
    commissions,
    withdrawals,
    leads,
    loading,
    loadAllData,
    onOpenAddClient,
    onOpenAddPartner,
  } = useSuperAdminData();
  const navigate = useNavigate();

  const handleNavigateTab = (tab: AdminTabKey, query?: Record<string, string>) => {
    const baseRoute = TAB_TO_ROUTE[tab] || "/superadmin/dashboard";
    if (query && Object.keys(query).length > 0) {
      navigate({ to: baseRoute as any, search: query as any });
    } else {
      navigate({ to: baseRoute as any });
    }
  };

  return (
    <DashboardTab
      clients={clients}
      partners={partners}
      commissions={commissions}
      withdrawals={withdrawals}
      leads={leads}
      loading={loading}
      onRetry={loadAllData}
      onNavigateTab={handleNavigateTab}
      onOpenAddClient={onOpenAddClient}
      onOpenAddPartner={onOpenAddPartner}
    />
  );
}
