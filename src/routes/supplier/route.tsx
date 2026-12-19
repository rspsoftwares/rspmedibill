import { createFileRoute, Outlet, redirect, useRouterState } from "@tanstack/react-router";
import { SupplierPortalLayout } from "@/components/supplier/SupplierPortalLayout";
import { getOrRestoreSession } from "@/lib/auth";
import { listTenants } from "@/lib/tenant";

export const Route = createFileRoute("/supplier")({
  beforeLoad: async ({ location }) => {
    if (location.pathname.startsWith("/supplier/activate")) {
      return;
    }
    if (typeof window !== "undefined") {
      const user = await getOrRestoreSession();
      if (!user) {
        throw redirect({ to: "/login" });
      }
      const tenant = listTenants().find((t) => t.id === user.tenantId);
      const edition = user.productEditionId || tenant?.productEditionId;
      if (edition && edition !== "rsp_medibill_erp") {
        throw redirect({ to: "/" });
      }
    }
  },
  component: SupplierRouteShell,
});

function SupplierRouteShell() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  if (pathname.startsWith("/supplier/activate")) {
    return <Outlet />;
  }
  return (
    <SupplierPortalLayout>
      <Outlet />
    </SupplierPortalLayout>
  );
}
