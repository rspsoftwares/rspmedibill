import { createFileRoute } from "@tanstack/react-router";
import { useSuperAdminData } from "@/components/admin/SuperAdminPortalLayout";
import { WorkingLocationsTab } from "@/components/admin/WorkingLocationsTab";

export const Route = createFileRoute("/superadmin/working-locations")({
  head: () => ({
    meta: [
      { title: "Working Locations · Super Admin · RSP MediBill" },
      { name: "description", content: "Manage active service cities, referral partner territories, and regional shop counts." },
    ],
  }),
  component: WorkingLocationsPage,
});

function WorkingLocationsPage() {
  const { locations, partners, clients, loadAllData } = useSuperAdminData();

  return (
    <WorkingLocationsTab
      locations={locations}
      partners={partners}
      clients={clients}
      onRefresh={loadAllData}
    />
  );
}
