import { createFileRoute } from "@tanstack/react-router";
import { useSuperAdminData } from "@/components/admin/SuperAdminPortalLayout";
import { InstallationsTab } from "@/components/admin/InstallationsTab";

export const Route = createFileRoute("/superadmin/installations")({
  head: () => ({
    meta: [
      { title: "Installations (Stages 1-5) · Super Admin · RSP MediBill" },
      { name: "description", content: "Progressive installation lifecycle and deployment management." },
    ],
  }),
  component: InstallationsPage,
});

function InstallationsPage() {
  const {
    clients,
    commissions,
    walletTransactions,
    subscriptionPayments,
    coupons,
    couponRedemptions,
    plans,
    partners,
    loadAllData,
  } = useSuperAdminData();

  return (
    <InstallationsTab
      clients={clients}
      commissions={commissions}
      walletTransactions={walletTransactions}
      subscriptionPayments={subscriptionPayments}
      coupons={coupons}
      couponRedemptions={couponRedemptions}
      plans={plans}
      partners={partners}
      onRefresh={loadAllData}
    />
  );
}
