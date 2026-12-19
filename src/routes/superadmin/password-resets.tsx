import { createFileRoute } from "@tanstack/react-router";
import { useSuperAdminData } from "@/components/admin/SuperAdminPortalLayout";
import { PasswordResetsTab } from "@/components/admin/PasswordResetsTab";

export const Route = createFileRoute("/superadmin/password-resets")({
  head: () => ({
    meta: [
      { title: "Password Resets · Super Admin · RSP MediBill" },
      { name: "description", content: "Review and process referral partner password reset requests securely." },
    ],
  }),
  component: PasswordResetsPage,
});

function PasswordResetsPage() {
  const { passwordResets, partners, clients, loadAllData } = useSuperAdminData();

  return (
    <PasswordResetsTab
      requests={passwordResets}
      partners={partners}
      clients={clients}
      onRefresh={loadAllData}
    />
  );
}
