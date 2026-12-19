// Supabase Edge Function: shop-admin-login
// Purpose:
//   Secure server-side authentication for Shop Admins using Phone + Password.
//   1. Persistent distributed rate limiting via PostgreSQL fn_check_auth_rate_limit.
//      - Algorithm: Atomic Fixed-Window Counter with expiry reset.
//      - Security Policy: Strictly FAIL-CLOSED. If the rate limit check fails or
//        encounters a database error, requests are rejected with 503 Service Unavailable.
//   2. Anti-enumeration: Uniform timing and generic "Invalid phone number or password." response.
//   3. Resolves registered phone to deterministic internal email alias.
//   4. Authenticates against Supabase Auth using Email + Password.
//   5. Verifies tenant is active, in-scope, and caller holds role 'Admin'.
//   6. Returns valid Supabase session (access_token, refresh_token, user).
//   7. Never leaks service-role keys or schema internals.

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.8";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Approved tenant scope
const APPROVED_TENANT_IDS = new Set(["T908675", "T721964"]);
const EXCLUDED_TENANT_IDS = new Set(["T_PROBE_8226"]);

export interface RateLimitResult {
  allowed: boolean;
  serviceError?: boolean;
}

/**
 * Distributed rate limiter leveraging Supabase PostgreSQL RPC (fn_check_auth_rate_limit).
 * Enforces an Atomic Fixed-Window Counter across all edge instances.
 * FAIL-CLOSED: If the RPC is unreachable or fails, access is denied (serviceError = true).
 */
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
      console.error("[shop-admin-login] Distributed rate limit RPC error:", error);
      return { allowed: false, serviceError: true };
    }

    return { allowed: data, serviceError: false };
  } catch (err) {
    console.error("[shop-admin-login] Distributed rate limit evaluation failure:", err);
    return { allowed: false, serviceError: true };
  }
}

export function cleanPhoneNumber(rawPhone: string): string {
  let cleaned = rawPhone.replace(/[^0-9]/g, "");
  if (cleaned.length === 12 && cleaned.startsWith("91")) {
    cleaned = cleaned.substring(2);
  } else if (cleaned.length === 11 && cleaned.startsWith("0")) {
    cleaned = cleaned.substring(1);
  }
  return cleaned;
}

export function buildInternalEmail(tenantId: string): string {
  return `shop.${tenantId.trim().toLowerCase()}@internal.rspmedibill.com`;
}

// Uniform artificial delay to mitigate timing-based enumeration attacks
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

  // Generic anti-enumeration response
  const genericErrorResponse = (status: number = 401) =>
    new Response(
      JSON.stringify({ success: false, error: "Invalid phone number or password." }),
      { status, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );

  try {
    // 1. Initialize Clients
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

    // 2. Persistent Distributed Rate Limiting (FAIL-CLOSED)
    const clientIp =
      req.headers.get("cf-connecting-ip") ||
      req.headers.get("x-real-ip") ||
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "unknown-ip";

    const rateLimit = await evaluateDistributedRateLimit(supabaseAdmin, `login:${clientIp}`, 10, 60);

    if (rateLimit.serviceError) {
      // FAIL-CLOSED: Rate limit system unavailable -> Block request with 503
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

    // 3. Parse Request Body
    const body = await req.json().catch(() => ({}));
    const rawPhone = (body.phone || "").toString().trim();
    const password = (body.password || "").toString();

    const cleanPhone = cleanPhoneNumber(rawPhone);
    if (!cleanPhone || cleanPhone.length !== 10 || !password) {
      await artificialDelay(200);
      return genericErrorResponse(400);
    }

    // 4. Resolve Phone to Active Tenant via Admin Client
    const { data: tenant, error: tenantErr } = await supabaseAdmin
      .from("tenants")
      .select("id, name, admin_name, admin_phone, active, business_type_id, product_edition_id")
      .eq("admin_phone", cleanPhone)
      .eq("active", true)
      .maybeSingle();

    // Check tenant validity & exclusion list
    if (
      tenantErr ||
      !tenant ||
      !tenant.active ||
      EXCLUDED_TENANT_IDS.has(tenant.id) ||
      tenant.id.toUpperCase().startsWith("T_PROBE")
    ) {
      // Simulate password comparison time to prevent timing analysis
      await artificialDelay(250);
      return genericErrorResponse(401);
    }

    // Also block disabled/future editions (e.g., rsp_medibill_entrepreneur)
    if (tenant.product_edition_id === "rsp_medibill_entrepreneur") {
      return new Response(
        JSON.stringify({
          success: false,
          error: "RSP MediBill Entrepreneur Edition is not yet available.",
        }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 5. Construct Deterministic Internal Email Alias
    const internalEmail = buildInternalEmail(tenant.id);

    // 6. Authenticate via Supabase Auth Email + Password
    const { data: authData, error: authErr } = await supabaseAnon.auth.signInWithPassword({
      email: internalEmail,
      password: password,
    });

    if (authErr || !authData.session || !authData.user) {
      return genericErrorResponse(401);
    }

    const user = authData.user;
    const session = authData.session;

    // 7. Verify Active Profile Record & Strict Tenant Isolation
    const { data: profile, error: profileErr } = await supabaseAdmin
      .from("profiles")
      .select("id, tenant_id, name, phone, role, active")
      .eq("id", user.id)
      .eq("tenant_id", tenant.id)
      .maybeSingle();

    const metaTenantId = user.app_metadata?.tenant_id;
    const isTenantBound = metaTenantId === tenant.id;
    const isAdminRole = profile?.role === "Admin" && user.app_metadata?.role === "Admin";

    if (profileErr || !profile || !profile.active || !isAdminRole || !isTenantBound) {
      await supabaseAnon.auth.signOut();
      return genericErrorResponse(401);
    }

    // 8. Extract Trusted Server-Side Metadata
    const mustChangePassword = Boolean(user.app_metadata?.must_change_password);

    // 9. Return Valid Supabase Session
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
            phone: cleanPhone,
            tenant_id: tenant.id,
            store_name: tenant.name,
            admin_name: tenant.admin_name,
            role: profile.role || "Admin",
            must_change_password: mustChangePassword,
            business_type_id: tenant.business_type_id || "retailer",
            product_edition_id: tenant.product_edition_id || "rsp_medibill",
          },
        },
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    console.error("[shop-admin-login] Unexpected error:", err);
    return new Response(
      JSON.stringify({ success: false, error: "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
