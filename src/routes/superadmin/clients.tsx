import { createFileRoute } from "@tanstack/react-router";
import { useSuperAdminData } from "@/components/admin/SuperAdminPortalLayout";
import { ClientsTab } from "@/components/admin/ClientsTab";

export const Route = createFileRoute("/superadmin/clients")({
  head: () => ({
    meta: [
      { title: "Medical Shops & Clients · Super Admin · RSP MediBill" },
      { name: "description", content: "Master registry and provisioning directory for medical shops." },
    ],
  }),
  component: ClientsPage,
});

function ClientsPage() {
  const {
    clients,
    partners,
    plans,
    subscriptionPayments,
    coupons,
    couponRedemptions,
    loadAllData,
    onOpenAddClient,
  } = useSuperAdminData();

  return (
    <ClientsTab
      clients={clients}
      partners={partners}
      plans={plans}
      subscriptionPayments={subscriptionPayments}
      coupons={coupons}
      couponRedemptions={couponRedemptions}
      onRefresh={loadAllData}
      onOpenAddClient={onOpenAddClient}
    />
  );
}
