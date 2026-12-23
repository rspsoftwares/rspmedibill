// Supabase Edge Function: shop-user-login
// Purpose:
//   Unified server-side authentication for all shop personnel:
//   - Shop Admin (Admin)
//   - Shop Employees (Manager, Pharmacist, Cashier)
//
// Key Features:
//   1. Persistent distributed rate limiting via PostgreSQL fn_check_auth_rate_limit.
//   2. Anti-enumeration: Uniform timing and generic "Invalid phone number or password." response.
//   3. Resolves phone to deterministic internal email alias (shop.<tenant> or emp.<tenant>.<phone>).
//   4. Authenticates against Supabase Auth using Email + Password.
//   5. Verifies tenant and profile active status and matching tenant bounds.
//   6. Returns valid Supabase session and user context.

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.8";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export const EXCLUDED_TENANT_IDS = new Set(["T_PROBE_8226"]);

export interface RateLimitResult {
  allowed: boolean;
  serviceError?: boolean;
}

export async function evaluateDistributedRateLimit(
  supabaseAdmin: any,
  key: string,
  maxAttempts = 10,
  windowSeconds = 60
): Promise<RateLimitResult> {
  try {
    const { data, error } = await supabaseAdmin.rpc("fn_check_auth_rate_limit", {
      p_key: key,
      p_max_attempts: maxAttempts,
      p_window_seconds: windowSeconds,
    });

    if (error || typeof data !== "boolean") {
      console.error("[shop-user-login] Rate limit RPC error:", error);
      return { allowed: false, serviceError: true };
    }

    return { allowed: data, serviceError: false };
  } catch (err) {
    console.error("[shop-user-login] Rate limit evaluation failure:", err);
    return { allowed: false, serviceError: true };
  }
}

export function cleanPhoneNumber(rawPhone: string): string {
  let cleaned = (rawPhone || "").replace(/[^0-9]/g, "");
  if (cleaned.length === 12 && cleaned.startsWith("91")) {
    cleaned = cleaned.substring(2);
  } else if (cleaned.length === 11 && cleaned.startsWith("0")) {
    cleaned = cleaned.substring(1);
  }
  return cleaned.slice(-10);
}

export function buildShopAdminEmail(tenantId: string): string {
  return `shop.${tenantId.trim().toLowerCase()}@internal.rspmedibill.com`;
}

export function buildEmployeeEmail(tenantId: string, phone: string): string {
  return `emp.${tenantId.trim().toLowerCase()}.${phone.trim()}@internal.rspmedibill.com`;
}

async function artificialDelay(ms: number = 250): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const genericErrorResponse = (status: number = 401) =>
    new Response(
      JSON.stringify({ success: false, error: "Invalid phone number or password." }),
      { status, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

    if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceKey) {
      throw new Error("Server environment missing required credentials");
    }

    const supabaseAnon = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // 1. Rate Limiting (FAIL-CLOSED)
    const clientIp =
      req.headers.get("cf-connecting-ip") ||
      req.headers.get("x-real-ip") ||
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "unknown-ip";

    const rateLimit = await evaluateDistributedRateLimit(supabaseAdmin, `user_login:${clientIp}`, 10, 60);

    if (rateLimit.serviceError) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Authentication service temporarily unavailable. Please try again shortly.",
        }),
        { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!rateLimit.allowed) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Too many login attempts. Please wait a minute before trying again.",
        }),
        { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 2. Parse Request Body
    const body = await req.json().catch(() => ({}));
    const rawPhone = (body.phone || "").toString().trim();
    const password = (body.password || "").toString();
    const roleType = (body.role_type || "").toString().toLowerCase().trim(); // "employee" | "admin" | ""

    const cleanPhone = cleanPhoneNumber(rawPhone);
    if (!cleanPhone || cleanPhone.length !== 10 || !password) {
      await artificialDelay(200);
      return genericErrorResponse(400);
    }

    // 3. Resolve Phone to Active Profile
    // Check profiles where phone = cleanPhone and active = true
    const { data: profileList, error: profileErr } = await supabaseAdmin
      .from("profiles")
      .select("id, tenant_id, employee_id, name, phone, email, role, active, must_change_password, product_edition_id, business_type_id, company_id")
      .eq("phone", cleanPhone)
      .eq("active", true);

    if (profileErr || !profileList || profileList.length === 0) {
      // If roleType is "employee", only profiles table can authenticate employees
      if (roleType === "employee") {
        await artificialDelay(250);
        return genericErrorResponse(401);
      }

      // Also check tenants table if this is a legacy or admin phone
      const { data: tenantByAdminPhone } = await supabaseAdmin
        .from("tenants")
        .select("id, name, admin_name, admin_phone, active")
        .eq("admin_phone", cleanPhone)
        .eq("active", true)
        .maybeSingle();

      if (!tenantByAdminPhone || EXCLUDED_TENANT_IDS.has(tenantByAdminPhone.id)) {
        await artificialDelay(250);
        return genericErrorResponse(401);
      }
    }

    // Pick active profile
    const profile = (profileList || [])[0];

    // Strict Role Separation: Never accept Shop Admin accounts as employees, and never accept employee accounts as Shop Admin
    if (roleType === "employee") {
      if (!profile || profile.role === "Admin" || !["Manager", "Pharmacist", "Cashier"].includes(profile.role)) {
        await artificialDelay(250);
        return genericErrorResponse(401);
      }
    } else if (roleType === "admin") {
      if (profile && profile.role !== "Admin") {
        await artificialDelay(250);
        return genericErrorResponse(401);
      }
    }

    let targetTenantId = profile?.tenant_id;
    if (!targetTenantId) {
      const { data: t } = await supabaseAdmin
        .from("tenants")
        .select("id")
        .eq("admin_phone", cleanPhone)
        .eq("active", true)
        .maybeSingle();
      targetTenantId = t?.id;
    }

    if (!targetTenantId || EXCLUDED_TENANT_IDS.has(targetTenantId) || targetTenantId.toUpperCase().startsWith("T_PROBE")) {
      await artificialDelay(250);
      return genericErrorResponse(401);
    }

    // Verify tenant is active
    const { data: tenant, error: tenantErr } = await supabaseAdmin
      .from("tenants")
      .select("id, name, admin_name, active, type, app_access")
      .eq("id", targetTenantId)
      .eq("active", true)
      .maybeSingle();

    if (tenantErr || !tenant) {
      await artificialDelay(250);
      return genericErrorResponse(401);
    }

    if (profile?.product_edition_id === "rsp_medibill_entrepreneur") {
      await artificialDelay(250);
      return new Response(
        JSON.stringify({ success: false, error: "RSP MediBill Entrepreneur Edition is not available yet." }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // If profile is an employee, verify matching active employee record in public.employees
    if (profile && profile.role !== "Admin") {
      const { data: empRecord, error: empErr } = await supabaseAdmin
        .from("employees")
        .select("id, tenant_id, role, active, auth_user_id")
        .eq("id", profile.employee_id)
        .eq("tenant_id", targetTenantId)
        .maybeSingle();

      if (empErr || !empRecord || !empRecord.active) {
        await artificialDelay(250);
        return genericErrorResponse(401);
      }
    }

    // 4. Construct Email Candidate(s)
    const role = profile?.role || "Admin";
    const candidateEmails: string[] = [];

    // 1. If profile has an actual email, prioritize it
    if (profile?.email) {
      candidateEmails.push(profile.email.trim().toLowerCase());
    }

    // 2. Fetch direct email from Auth user if profile exists
    if (profile?.id) {
      const { data: authUserRecord } = await supabaseAdmin.auth.admin.getUserById(profile.id);
      const authEmail = authUserRecord?.user?.email?.trim().toLowerCase();
      if (authEmail && !candidateEmails.includes(authEmail)) {
        candidateEmails.push(authEmail);
      }
    }

    // 3. Fallbacks for Shop Admin and legacy internal aliases
    if (role === "Admin" && roleType !== "employee") {
      const adminEmail = buildShopAdminEmail(targetTenantId);
      if (!candidateEmails.includes(adminEmail)) candidateEmails.push(adminEmail);
    }
    if (role !== "Admin" && roleType !== "admin") {
      const legacyEmpEmail = buildEmployeeEmail(targetTenantId, cleanPhone);
      if (!candidateEmails.includes(legacyEmpEmail)) candidateEmails.push(legacyEmpEmail);
    }

    let authData: any = null;
    let authErr: any = null;

    for (const email of candidateEmails) {
      const res = await supabaseAnon.auth.signInWithPassword({
        email,
        password,
      });
      if (!res.error && res.data?.session) {
        authData = res.data;
        authErr = null;
        break;
      }
      authErr = res.error;
    }

    if (authErr || !authData?.session || !authData?.user) {
      return genericErrorResponse(401);
    }

    const user = authData.user;
    const session = authData.session;

    // 5. Verify App Metadata & Strict Profile Matching
    const metaTenantId = user.app_metadata?.tenant_id;
    if (metaTenantId && metaTenantId !== targetTenantId) {
      await supabaseAnon.auth.signOut();
      return genericErrorResponse(401);
    }

    // Strict profile linkage verification
    if (profile && user.id !== profile.id) {
      await supabaseAnon.auth.signOut();
      return genericErrorResponse(401);
    }

    // Strict role check post-authentication
    if (roleType === "employee") {
      if (
        user.app_metadata?.role === "Admin" ||
        user.app_metadata?.user_type === "shop_admin" ||
        profile?.role === "Admin"
      ) {
        await supabaseAnon.auth.signOut();
        return genericErrorResponse(401);
      }
    } else if (roleType === "admin") {
      if (
        user.app_metadata?.role !== "Admin" ||
        profile?.role !== "Admin"
      ) {
        await supabaseAnon.auth.signOut();
        return genericErrorResponse(401);
      }
    }

    // 6. Determine must_change_password
    const mustChangePassword =
      Boolean(user.app_metadata?.must_change_password) ||
      Boolean(profile?.must_change_password);
    const isSupplierErp = tenant.type === "Supplier" &&
      Array.isArray(tenant.app_access) && tenant.app_access.includes("supplier_erp");
    const productEditionId = isSupplierErp
      ? "rsp_medibill_erp"
      : profile?.product_edition_id || user.app_metadata?.product_edition_id || "rsp_medibill";
    if (productEditionId === "rsp_medibill_entrepreneur") {
      await supabaseAnon.auth.signOut();
      return new Response(
        JSON.stringify({ success: false, error: "RSP MediBill Entrepreneur Edition is not available yet." }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 7. Return Authenticated Session
    return new Response(
      JSON.stringify({
        success: true,
        session: {
          access_token: session.access_token,
          refresh_token: session.refresh_token,
          expires_in: session.expires_in,
          token_type: session.token_type,
          user: {
            id: user.id,
            employee_id: profile?.employee_id || (role === "Admin" ? "ADMIN" : user.id),
            phone: cleanPhone,
            name: profile?.name || tenant.admin_name,
            tenant_id: tenant.id,
            store_name: tenant.name,
            admin_name: tenant.admin_name,
            role: profile?.role || role,
            must_change_password: mustChangePassword,
            business_type_id: isSupplierErp
              ? profile?.business_type_id || user.app_metadata?.business_type_id || "supplier_distributor"
              : profile?.business_type_id || user.app_metadata?.business_type_id || "retailer",
            product_edition_id: productEditionId,
            company_id: profile?.company_id || user.app_metadata?.company_id || null,
            supplier_role:
              isSupplierErp
                ? user.app_metadata?.supplier_role || "supplier_owner"
                : undefined,
          },
        },
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    console.error("[shop-user-login] Unexpected error:", err);
    return new Response(
      JSON.stringify({ success: false, error: "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});

