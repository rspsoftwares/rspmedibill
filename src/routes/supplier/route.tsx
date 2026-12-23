import { createFileRoute, Outlet, redirect, useRouterState } from "@tanstack/react-router";
import { SupplierPortalLayout } from "@/components/supplier/SupplierPortalLayout";
import { getOrRestoreSession } from "@/lib/auth";
import { listTenants } from "@/lib/tenant";
import { supabase } from "@/lib/supabase";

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
      // Enforce mandatory first-login / reset password change before accessing any ERP route
      try {
        const { data } = await supabase.auth.getSession();
        if (data?.session?.user?.app_metadata?.must_change_password === true) {
          throw redirect({ to: "/login" });
        }
      } catch (err: any) {
        if (err?.to === "/login") throw err;
      }

      const tenant = listTenants().find((t) => t.id === user.tenantId);
      const edition = user.productEditionId || tenant?.productEditionId;
      if (edition !== "rsp_medibill_erp") {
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
