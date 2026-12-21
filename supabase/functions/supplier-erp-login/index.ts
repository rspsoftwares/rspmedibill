// Supplier-only mobile/password login. Forced first-password updates are handled by supplier-change-password.
// This function is intentionally separate from shop-admin-login/shop-user-login.
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.8";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const reply = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers });

function normalizeMobile(value: unknown): string {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}
async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply(405, { success: false, error: "Method not allowed." });
  const genericLoginFailure = () => reply(401, { success: false, error: "Invalid mobile number or password." });
  try {
    const url = Deno.env.get("SUPABASE_URL") ?? "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!url || !anonKey || !serviceKey) return reply(503, { success: false, error: "Supplier authentication is not configured." });
    const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const anon = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? "login");

    if (action === "login") {
      const mobile = normalizeMobile(body.mobile);
      const password = String(body.password ?? "");
      if (mobile.length < 10 || mobile.length > 15 || !password) return genericLoginFailure();
      const ip = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
      const rateKey = await sha256Hex(`supplier-login:${ip}:${mobile}`);
      const { data: allowed, error: rateError } = await admin.rpc("fn_supplier_erp_check_login_rate_limit", {
        p_key_hash: rateKey, p_limit: 8, p_window_seconds: 300,
      });
      if (rateError) return reply(503, { success: false, error: "Supplier authentication is temporarily unavailable." });
      if (allowed !== true) return reply(429, { success: false, error: "Too many attempts. Please wait and try again." });

      const { data: supplierUser, error: userError } = await admin.from("supplier_users")
        .select("id,company_id,auth_user_id,login_alias,full_name,mobile,role,is_active,must_change_password")
        .eq("mobile", mobile).eq("is_active", true).maybeSingle();
      if (userError || !supplierUser?.auth_user_id || !supplierUser.login_alias) return genericLoginFailure();
      const { data: company, error: companyError } = await admin.from("supplier_companies")
        .select("id,tenant_id,company_name,status").eq("id", supplierUser.company_id).maybeSingle();
      if (companyError || !company || !["trial", "demo", "active"].includes(company.status)) return genericLoginFailure();
      const { data: tenant, error: tenantError } = await admin.from("supplier_tenants")
        .select("id,status,edition_id").eq("id", company.tenant_id).maybeSingle();
      if (tenantError || !tenant || tenant.status !== "active" || tenant.edition_id !== "rsp_medibill_erp") return genericLoginFailure();
      const now = Date.now();
      const { data: subscriptions, error: subscriptionError } = await admin.from("supplier_subscriptions")
        .select("id,status,starts_at,ends_at").eq("tenant_id", company.tenant_id)
        .in("status", ["trial", "active"]).lte("starts_at", new Date(now).toISOString());
      const hasCurrentSubscription = (subscriptions ?? []).some((subscription: any) =>
        !subscription.ends_at || Date.parse(subscription.ends_at) > now
      );
      if (subscriptionError || !hasCurrentSubscription) return genericLoginFailure();

      const { data: authResult, error: authError } = await anon.auth.signInWithPassword({ email: supplierUser.login_alias, password });
      if (authError || !authResult.user || !authResult.session || authResult.user.id !== supplierUser.auth_user_id) return genericLoginFailure();
      const meta = authResult.user.app_metadata ?? {};
      if (meta.product_edition_id !== "rsp_medibill_erp" || meta.supplier_role !== "supplier_owner") {
        await anon.auth.signOut();
        return genericLoginFailure();
      }
      return reply(200, {
        success: true,
        must_change_password: supplierUser.must_change_password,
        session: { access_token: authResult.session.access_token, refresh_token: authResult.session.refresh_token, expires_at: authResult.session.expires_at, expires_in: authResult.session.expires_in, token_type: authResult.session.token_type },
        user: {
          id: supplierUser.id,
          auth_user_id: authResult.user.id,
          tenant_id: company.tenant_id,
          company_id: company.id,
          phone: supplierUser.mobile,
          admin_name: supplierUser.full_name,
          store_name: company.company_name,
          role: "Admin",
          product_edition_id: "rsp_medibill_erp",
          business_type_id: "supplier_distributor",
          must_change_password: supplierUser.must_change_password,
        },
      });
    }

    return reply(400, { success: false, error: "Unsupported Supplier authentication action." });
  } catch {
    // Deliberately do not log passwords, tokens, or Supplier PII.
    return reply(500, { success: false, error: "Supplier authentication failed." });
  }
});
