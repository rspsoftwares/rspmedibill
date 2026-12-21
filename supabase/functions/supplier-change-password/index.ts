// Supplier ERP first-password change. This endpoint is exclusive to the isolated
// Supplier owner identity and serializes Auth updates against resets via a DB lease.
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.8";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const reply = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers });

function strongPassword(value: string): boolean {
  return value.length >= 10 && /[A-Z]/.test(value) && /[a-z]/.test(value) && /[0-9]/.test(value) && /[^A-Za-z0-9]/.test(value);
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply(405, { success: false, error: "Method not allowed." });
  try {
    const url = Deno.env.get("SUPABASE_URL") ?? "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!url || !anonKey || !serviceKey) return reply(503, { success: false, error: "Supplier authentication is not configured." });
    const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const anon = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const body = await req.json().catch(() => ({}));
    if (body.action !== "change_first_password") return reply(400, { success: false, error: "Unsupported Supplier password-change action." });

    const jwt = req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!jwt) return reply(401, { success: false, error: "Supplier session required." });
    const { data: authenticated, error: authError } = await anon.auth.getUser(jwt);
    if (authError || !authenticated.user) return reply(401, { success: false, error: "Supplier session expired." });
    const userId = authenticated.user.id;
    const { data: supplierUser, error: userError } = await admin.from("supplier_users")
      .select("id,company_id,must_change_password,is_active,role").eq("auth_user_id", userId).maybeSingle();
    if (userError || !supplierUser || supplierUser.role !== "supplier_owner" || !supplierUser.is_active || !supplierUser.must_change_password) {
      return reply(403, { success: false, error: "This account is not awaiting its first password change." });
    }
    const password = String(body.new_password ?? "");
    if (!strongPassword(password)) return reply(400, { success: false, error: "Use at least 10 characters with uppercase, lowercase, number, and symbol." });
    const appMeta = authenticated.user.app_metadata ?? {};
    if (appMeta.product_edition_id !== "rsp_medibill_erp" || appMeta.supplier_role !== "supplier_owner") {
      return reply(403, { success: false, error: "Supplier identity verification failed." });
    }

    const passwordLeaseToken = crypto.randomUUID();
    const { data: leaseAcquired, error: leaseError } = await admin.rpc("fn_supplier_erp_acquire_password_change_lease", {
      p_auth_user_id: userId,
      p_lease_token: passwordLeaseToken,
    });
    if (leaseError || leaseAcquired !== true) return reply(409, { success: false, error: "A Supplier credential change is already in progress. Retry shortly." });

    const { error: passwordError } = await admin.auth.admin.updateUserById(userId, {
      password,
      app_metadata: { ...appMeta, must_change_password: false },
    });
    if (passwordError) {
      await admin.rpc("fn_supplier_erp_release_password_change_lease", { p_auth_user_id: userId, p_lease_token: passwordLeaseToken });
      return reply(500, { success: false, error: "Could not update the permanent password." });
    }
    const { data: marked, error: markError } = await admin.rpc("fn_supplier_erp_mark_password_changed", {
      p_auth_user_id: userId,
      p_lease_token: passwordLeaseToken,
    });
    if (markError || marked !== true) {
      await admin.rpc("fn_supplier_erp_release_password_change_lease", { p_auth_user_id: userId, p_lease_token: passwordLeaseToken });
      // Fail closed: Supplier RLS still denies access while must_change_password remains true.
      return reply(503, { success: false, error: "Password changed, but activation is pending. Sign in again and retry the password-change step." });
    }
    return reply(200, { success: true, must_change_password: false });
  } catch {
    // Deliberately do not log passwords, tokens, or Supplier PII.
    return reply(500, { success: false, error: "Supplier authentication failed." });
  }
});
