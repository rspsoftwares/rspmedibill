import { createFileRoute } from "@tanstack/react-router";
import { useSuperAdminData } from "@/components/admin/SuperAdminPortalLayout";
import { SubscriptionsOverviewTab } from "@/components/admin/SubscriptionsOverviewTab";
import { LocationsAndPlansTab } from "@/components/admin/LocationsAndPlansTab";

export const Route = createFileRoute("/superadmin/subscriptions")({
  head: () => ({
    meta: [
      { title: "Subscriptions & Billing · Super Admin · RSP MediBill" },
      { name: "description", content: "Subscription management, verified payment ledger, and coupon management." },
    ],
  }),
  component: SubscriptionsPage,
});

function SubscriptionsPage() {
  const {
    clients,
    partners,
    locations,
    plans,
    subscriptionPayments,
    coupons,
    couponRedemptions,
    loadAllData,
  } = useSuperAdminData();

  return (
    <div className="space-y-8">
      <SubscriptionsOverviewTab
        clients={clients}
        partners={partners}
        plans={plans}
        subscriptionPayments={subscriptionPayments}
        coupons={coupons}
        couponRedemptions={couponRedemptions}
        onRefresh={loadAllData}
      />
      <LocationsAndPlansTab locations={locations} plans={plans} onRefresh={loadAllData} />
    </div>
  );
}
