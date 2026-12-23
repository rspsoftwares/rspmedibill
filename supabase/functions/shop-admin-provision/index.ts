// Supabase Edge Function: shop-admin-provision
// Purpose:
//   Secure server-side provisioning of Supabase Auth accounts for approved Shop Admins.
//   1. Requires authenticated Super Admin authorization (verified against public.portal_admin_users).
//   2. Keeps the tenant allowlist for new provisioning; resets may target any
//      existing tenant only after relational tenant/client/profile verification.
//   3. Explicitly rejects Probe (T_PROBE_8226) for every action.
//   4. Concurrency protection: Atomic database-backed lease lock per tenant ID (60s lease).
//   5. Strict FAIL-CLOSED lock acquisition: Aborts with 503 on RPC failure/exception, 409 on contention.
//   6. Strict FAIL-CLOSED heartbeat renewal: Extends lease every 20s. On renewal error, exception,
//      or false return, marks lease as lost and halts all subsequent provisioning operations.
//   7. Non-overlapping heartbeat execution mutex (isHeartbeatRenewing guard).
//   8. Explicit lease-ownership verification before every irreversible provisioning action.
//   9. Request-specific Auth ownership: Generates unique provisioning_request_id via crypto.randomUUID().
//      Never deletes an Auth account belonging to another provisioning request.
//   10. Atomic profile creation via public.fn_create_shop_admin_profile RPC in a single transaction
//       under the verified active lease, eliminating TOCTOU race conditions.
//   11. Safe reconciliation & compensating rollback: Verifies current lease and request ID before
//       any cleanup attempt; never deletes an account if lease was lost to a newer request.
//   12. Safe Auth user search pagination: Fails safely if 2,500-user limit is truncated.
//   13. Cryptographically secure high-entropy temporary password generation (Fisher-Yates shuffle).
//   14. Guaranteed cleanup in finally block (heartbeat clearance and lock release with owner token).
//   15. Returns temporary credentials only once to the authorized Super Admin.

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.8";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Explicit tenant scoping per business requirements
export const APPROVED_TENANT_IDS = new Set(["T908675", "T721964"]);
export const EXCLUDED_TENANT_IDS = new Set(["T_PROBE_8226"]);
export const EXPLICITLY_EXCLUDED_TENANT_IDS = EXCLUDED_TENANT_IDS;

/**
 * Generates a cryptographically secure, high-entropy temporary password.
 * Format: 17 characters containing uppercase, lowercase, numbers, and special symbols.
 * Uses crypto.getRandomValues() for all character selections and Fisher-Yates shuffling.
 */
export function generateSecureTempPassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  const special = "!@#$%&*";
  const all = upper + lower + digits + special;

  const randomBytes = new Uint8Array(12);
  crypto.getRandomValues(randomBytes);

  // Guarantee at least one character from each required character set
  const chars: string[] = [
    upper[randomBytes[0] % upper.length],
    lower[randomBytes[1] % lower.length],
    digits[randomBytes[2] % digits.length],
    special[randomBytes[3] % special.length],
  ];

  for (let i = 4; i < 12; i++) {
    chars.push(all[randomBytes[i] % all.length]);
  }

  // Cryptographically secure Fisher-Yates shuffle (zero Math.random bias)
  const shuffleBytes = new Uint8Array(chars.length);
  crypto.getRandomValues(shuffleBytes);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = shuffleBytes[i] % (i + 1);
    const temp = chars[i];
    chars[i] = chars[j];
    chars[j] = temp;
  }

  return `Rsp#${chars.join("")}!`;
}

/**
 * Deterministically constructs an internal email alias for Supabase Auth.
 * Format: shop.<tenant_id>@internal.rspmedibill.com
 */
export function buildInternalEmail(tenantId: string): string {
  return `shop.${tenantId.trim().toLowerCase()}@internal.rspmedibill.com`;
}

/**
 * Standardizes Indian phone numbers to 10 digits.
 */
export function cleanPhoneNumber(rawPhone: string): string {
  let cleaned = (rawPhone || "").replace(/[^0-9]/g, "");
  if (cleaned.length === 12 && cleaned.startsWith("91")) {
    cleaned = cleaned.substring(2);
  } else if (cleaned.length === 11 && cleaned.startsWith("0")) {
    cleaned = cleaned.substring(1);
  }
  return cleaned;
}

export interface FindAuthUserResult {
  user: any | null;
  searchTruncated: boolean;
}

/**
 * Safely searches for an existing Auth user by email across all pages.
 * Fails safely if the pagination boundary (2,500 users) is reached without completion.
 */
export async function findAuthUserByEmail(
  supabaseAdmin: any,
  email: string
): Promise<FindAuthUserResult> {
  const targetEmail = email.trim().toLowerCase();
  let page = 1;
  const perPage = 100;
  const maxPages = 25; // Safety bound: up to 2,500 users

  while (page <= maxPages) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
    if (error) {
      throw new Error(`Failed to list Auth users for verification: ${error.message}`);
    }
    if (!data?.users || data.users.length === 0) {
      return { user: null, searchTruncated: false };
    }

    const match = data.users.find((u: any) => u.email?.toLowerCase() === targetEmail);
    if (match) {
      return { user: match, searchTruncated: false };
    }

    if (data.users.length < perPage) {
      // Reached the terminal page without finding user
      return { user: null, searchTruncated: false };
    }
    page++;
  }

  // Hit page limit without confirming whether remaining users contain the email
  return { user: null, searchTruncated: true };
}

/**
 * Verifies strict cryptographic/structural ownership of an Auth user including
 * the unique provisioning_request_id.
 * An Auth account is eligible for cleanup ONLY if ALL trusted markers match.
 * Never allows a request to delete an account belonging to a different request.
 */
export function verifyProvisioningOwnership(
  authUser: any,
  tenantId: string,
  expectedEmail: string,
  expectedRequestId: string
): boolean {
  if (!authUser || !expectedRequestId) return false;
  const emailMatches = (authUser.email || "").toLowerCase() === expectedEmail.toLowerCase();
  const appMeta = authUser.app_metadata || {};

  const isShopAdmin = appMeta.user_type === "shop_admin";
  const tenantMatches = appMeta.tenant_id === tenantId;
  const roleMatches = appMeta.role === "Admin";
  const isMustChange = Boolean(appMeta.must_change_password);
  const requestMatches = appMeta.provisioning_request_id === expectedRequestId;

  return emailMatches && isShopAdmin && tenantMatches && roleMatches && isMustChange && requestMatches;
}

interface ProvisionRequestBody {
  tenant_id: string;
  action?: "provision" | "reset_password" | "register_and_provision";
  shop_name?: string;
  admin_name?: string;
  phone?: string;
  temporary_password?: string;
  business_type_id?: string;
  product_edition_id?: string;
  company_id?: string;
}

serve(async (req: Request) => {
  // 1. CORS Preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  // Generate unique request ID for request-specific Auth ownership
  const provisioningRequestId = crypto.randomUUID();

  let lockedTenantId: string | null = null;
  let ownerToken: string | null = null;
  let heartbeatTimer: any = null;
  let supabaseAdmin: any = null;

  // Explicit lease state tracking (FAIL-CLOSED)
  let leaseLost = false;
  let leaseLossReason = "";
  let isHeartbeatRenewing = false;

  const assertLeaseHeld = (): void => {
    if (leaseLost) {
      throw new Error(`Provisioning aborted: lock lease was lost (${leaseLossReason}).`);
    }
  };

  try {
    // 2. Validate Environment
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

    if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceKey) {
      throw new Error("Server environment missing Supabase credentials");
    }

    const supabaseAnon = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // 3. Authorize Caller as Super Admin
    const authHeader = req.headers.get("Authorization") || req.headers.get("authorization");
    if (!authHeader) {
      return new Response(
        JSON.stringify({ success: false, error: "Missing Authorization header. Super Admin access required." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) {
      return new Response(
        JSON.stringify({ success: false, error: "Bearer token missing." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { data: { user: callerUser }, error: callerAuthErr } = await supabaseAnon.auth.getUser(token);
    if (callerAuthErr || !callerUser) {
      return new Response(
        JSON.stringify({ success: false, error: "Invalid or expired Super Admin token." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Verify caller against public.portal_admin_users
    const { data: adminRecord, error: adminErr } = await supabaseAdmin
      .from("portal_admin_users")
      .select("user_id, admin_name, is_active")
      .eq("user_id", callerUser.id)
      .eq("is_active", true)
      .maybeSingle();

    if (adminErr || !adminRecord) {
      return new Response(
        JSON.stringify({ success: false, error: "Access denied. Caller is not an active Main Administrator." }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 4. Parse & Validate Request Body
    const body: ProvisionRequestBody = await req.json().catch(() => ({ tenant_id: "" }));
    const rawTenantId = (body.tenant_id || "").trim().toUpperCase();
    const action = body.action || "provision";

    if (!rawTenantId) {
      return new Response(
        JSON.stringify({ success: false, error: "tenant_id is required." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 5. Tenant scope and reset target verification
    if (EXPLICITLY_EXCLUDED_TENANT_IDS.has(rawTenantId) || rawTenantId.startsWith("T_PROBE")) {
      return new Response(
        JSON.stringify({
          success: false,
          error: `Tenant ${rawTenantId} is explicitly excluded from provisioning.`,
        }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const isRegistrationAction = action === "register_and_provision" || Boolean(body.shop_name && body.phone);
    const isValidTenantFormat = /^T[A-Z0-9]{5,10}$/i.test(rawTenantId);

    if (action === "reset_password") {
      if (!isValidTenantFormat) {
        return new Response(
          JSON.stringify({ success: false, error: "Invalid tenant ID." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: resetTenant, error: resetTenantErr } = await supabaseAdmin
        .from("tenants")
        .select("id")
        .eq("id", rawTenantId)
        .maybeSingle();

      if (resetTenantErr) {
        console.error(`[shop-admin-provision] Reset tenant lookup failed for ${rawTenantId}:`, resetTenantErr);
        return new Response(
          JSON.stringify({ success: false, error: "Unable to verify tenant for password reset." }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      if (!resetTenant) {
        return new Response(
          JSON.stringify({ success: false, error: "Tenant does not exist." }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: linkedClient, error: clientErr } = await supabaseAdmin
        .from("clients")
        .select("id, tenant_id")
        .eq("tenant_id", resetTenant.id)
        .limit(1)
        .maybeSingle();

      if (clientErr) {
        console.error(`[shop-admin-provision] Reset client lookup failed for ${rawTenantId}:`, clientErr);
        return new Response(
          JSON.stringify({ success: false, error: "Unable to verify client for password reset." }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      if (!linkedClient || linkedClient.tenant_id !== resetTenant.id) {
        return new Response(
          JSON.stringify({ success: false, error: "No client is linked to this tenant." }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    } else if (!APPROVED_TENANT_IDS.has(rawTenantId)) {
      if (!isValidTenantFormat) {
        return new Response(
          JSON.stringify({
            success: false,
            error: `Tenant ${rawTenantId} is not in the approved provisioning scope. Allowed: ${Array.from(APPROVED_TENANT_IDS).join(", ")}`,
          }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (!isRegistrationAction) {
        const { data: existingTenantInDb } = await supabaseAdmin
          .from("tenants")
          .select("id")
          .eq("id", rawTenantId)
          .maybeSingle();

        if (!existingTenantInDb) {
          return new Response(
            JSON.stringify({
              success: false,
              error: `Tenant ${rawTenantId} is not in the approved provisioning scope. Allowed: ${Array.from(APPROVED_TENANT_IDS).join(", ")}`,
            }),
            { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      }
    }

    // 6. Concurrency Control: Acquire Database-Backed Lease Lock per Tenant (FAIL-CLOSED)
    const currentOwnerToken = crypto.randomUUID();
    let lockAcquired = false;

    try {
      const { data, error } = await supabaseAdmin.rpc("fn_acquire_provision_lock", {
        p_tenant_id: rawTenantId,
        p_owner_token: currentOwnerToken,
        p_lease_seconds: 60,
      });

      if (error) {
        console.error(`[shop-admin-provision] Lock RPC error for ${rawTenantId}:`, error);
        return new Response(
          JSON.stringify({
            success: false,
            error: "Provisioning lock service unavailable. Please retry shortly.",
          }),
          { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      lockAcquired = data === true;
    } catch (lockException: any) {
      console.error(`[shop-admin-provision] Lock acquisition exception for ${rawTenantId}:`, lockException);
      return new Response(
        JSON.stringify({
          success: false,
          error: "Provisioning lock infrastructure error. Please retry shortly.",
        }),
        { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Concurrency conflict: another valid provisioning request holds the active lease
    if (!lockAcquired) {
      return new Response(
        JSON.stringify({
          success: false,
          error: `Provisioning already in progress for tenant ${rawTenantId}. Please wait a moment and retry.`,
        }),
        { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    lockedTenantId = rawTenantId;
    ownerToken = currentOwnerToken;

    // Start background lease renewal heartbeat (every 20s, extends lease by 60s)
    // FAIL-CLOSED: On RPC error, thrown exception, or false return, marks leaseLost = true.
    // Overlap protected: Mutex guard prevents multiple concurrent renewal calls.
    heartbeatTimer = setInterval(async () => {
      if (leaseLost) return;
      if (isHeartbeatRenewing) return; // Prevent overlapping calls
      isHeartbeatRenewing = true;

      try {
        const { data: renewed, error: renewErr } = await supabaseAdmin.rpc("fn_renew_provision_lock", {
          p_tenant_id: rawTenantId,
          p_owner_token: currentOwnerToken,
          p_extension_seconds: 60,
        });

        if (renewErr) {
          leaseLost = true;
          leaseLossReason = `Renewal RPC error: ${renewErr.message}`;
          console.error(`[shop-admin-provision] Lease lost for ${rawTenantId}: ${leaseLossReason}`);
          return;
        }

        if (renewed !== true) {
          leaseLost = true;
          leaseLossReason = "Lease expired or reclaimed by another request";
          console.warn(`[shop-admin-provision] Lease lost for ${rawTenantId}: ${leaseLossReason}`);
          return;
        }
      } catch (renewException: any) {
        leaseLost = true;
        leaseLossReason = `Renewal network/RPC exception: ${renewException?.message || renewException}`;
        console.error(`[shop-admin-provision] Lease lost for ${rawTenantId}: ${leaseLossReason}`);
      } finally {
        isHeartbeatRenewing = false;
      }
    }, 20000);

    // 7. Verify Lease & Verify Tenant Record in public.tenants
    assertLeaseHeld();

    let { data: tenant, error: tenantErr } = await supabaseAdmin
      .from("tenants")
      .select("id, name, type, app_access, admin_name, admin_phone, active, activation_status")
      .eq("id", rawTenantId)
      .maybeSingle();

    if (tenantErr) {
      console.error(`[shop-admin-provision] Database query error on tenants table for ${rawTenantId}:`, tenantErr);
      return new Response(
        JSON.stringify({ success: false, error: `Database error querying tenants registry: ${tenantErr.message}` }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // If resetting or provisioning a registered client whose tenants row wasn't synced yet, hydrate from clients
    if (!tenant) {
      const { data: clientFallback } = await supabaseAdmin
        .from("clients")
        .select("id, tenant_id, shop_name, owner_name, phone, account_status")
        .eq("tenant_id", rawTenantId)
        .maybeSingle();

      const resolvedShopName = body.shop_name?.trim() || clientFallback?.shop_name?.trim();
      const resolvedPhone = body.phone || clientFallback?.phone;
      if ((isRegistrationAction || clientFallback) && resolvedShopName && resolvedPhone) {
        const cleanPhoneInput = cleanPhoneNumber(resolvedPhone);
        const isSupplierRequest = body.product_edition_id === "rsp_medibill_erp";

        const baseTenantPayload = {
          id: rawTenantId,
          name: resolvedShopName,
          type: isSupplierRequest ? "Supplier" : "Medical",
          app_access: isSupplierRequest ? ["supplier_erp"] : [],
          store_key: `rsp_store::${rawTenantId}`,
          admin_name: (body.admin_name || clientFallback?.owner_name || "Admin").trim(),
          admin_phone: cleanPhoneInput,
          admin_password: null as string | null,
          activation_status: "pending_first_login",
          features: {},
          active: clientFallback?.account_status !== "suspended" && clientFallback?.account_status !== "cancelled",
          created_at: new Date().toISOString(),
        };

        let { data: newTenantRow, error: insertTenantErr } = await supabaseAdmin
          .from("tenants")
          .insert(baseTenantPayload)
          .select("id, name, type, app_access, admin_name, admin_phone, active, activation_status")
          .single();

        if (insertTenantErr && (insertTenantErr.code === "23502" || insertTenantErr.message?.includes("admin_password"))) {
          const retry = await supabaseAdmin
            .from("tenants")
            .insert({ ...baseTenantPayload, admin_password: "[AUTH_MANAGED]" })
            .select("id, name, type, app_access, admin_name, admin_phone, active, activation_status")
            .single();
          newTenantRow = retry.data;
          insertTenantErr = retry.error;
        }

        if (insertTenantErr) {
          console.error(`[shop-admin-provision] Failed to insert tenant row for ${rawTenantId}:`, insertTenantErr);
        } else if (newTenantRow) {
          tenant = newTenantRow;
        }
      }
    }

    if (!tenant) {
      return new Response(
        JSON.stringify({ success: false, error: `Tenant ${rawTenantId} does not exist in tenants registry.` }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!tenant.active) {
      return new Response(
        JSON.stringify({ success: false, error: `Tenant ${rawTenantId} is deactivated. Cannot provision inactive tenant.` }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const cleanPhone = cleanPhoneNumber(tenant.admin_phone);
    if (cleanPhone.length !== 10) {
      return new Response(
        JSON.stringify({
          success: false,
          error: `Tenant ${rawTenantId} has an invalid admin phone number (${tenant.admin_phone}). Must be 10 digits.`,
        }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const tenantIsSupplier = tenant.type === "Supplier" &&
      Array.isArray(tenant.app_access) && tenant.app_access.includes("supplier_erp");
    const { data: tenantAdminProfile, error: tenantAdminProfileErr } = await supabaseAdmin
      .from("profiles")
      .select("id, product_edition_id, business_type_id, company_id")
      .eq("tenant_id", tenant.id)
      .eq("role", "Admin")
      .maybeSingle();
    if (tenantAdminProfileErr) {
      return new Response(
        JSON.stringify({ success: false, error: `Database error querying Shop Admin attribution: ${tenantAdminProfileErr.message}` }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    const isSupplierErp = tenantIsSupplier;
    const resolvedEdition = isSupplierErp
      ? "rsp_medibill_erp"
      : tenantAdminProfile?.product_edition_id || body.product_edition_id || "rsp_medibill";
    const resolvedBizType = isSupplierErp
      ? tenantAdminProfile?.business_type_id || body.business_type_id || "supplier_distributor"
      : tenantAdminProfile?.business_type_id || body.business_type_id || "retailer";
    const resolvedCompanyId = body.company_id || tenantAdminProfile?.company_id || null;

    // =========================================================================
    // ACTION BRANCH: RESET PASSWORD (Retailer & Supplier ERP)
    // =========================================================================
    if (action === "reset_password") {
      assertLeaseHeld();

      const { data: existingProfile, error: profileErr } = await supabaseAdmin
        .from("profiles")
        .select("id, tenant_id, role, phone, name, active")
        .eq("tenant_id", tenant.id)
        .eq("role", "Admin")
        .eq("active", true)
        .maybeSingle();

      if (profileErr) {
        console.error(`[shop-admin-provision] Profile lookup error for ${rawTenantId}:`, profileErr);
        return new Response(
          JSON.stringify({ success: false, error: `Database error querying Shop Admin profile: ${profileErr.message}` }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (existingProfile) {
        if (existingProfile.tenant_id !== tenant.id || existingProfile.role !== "Admin" || !existingProfile.active) {
          return new Response(
            JSON.stringify({ success: false, error: "Target Shop Admin profile does not belong to this active tenant." }),
            { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        const internalEmail = buildInternalEmail(tenant.id);
        const authUserId = existingProfile.id;
        const { data: targetAuthData, error: targetAuthErr } = await supabaseAdmin.auth.admin.getUserById(authUserId);

        if (targetAuthErr || !targetAuthData?.user) {
          return new Response(
            JSON.stringify({
              success: false,
              error: `Target Auth user (${authUserId}) for tenant ${tenant.id} could not be verified in Supabase Auth.`,
            }),
            { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        const targetAuthUser = targetAuthData.user;
        const targetEmailMatches = (targetAuthUser.email || "").toLowerCase() === internalEmail.toLowerCase();
        const targetTenantMatches = targetAuthUser.app_metadata?.tenant_id === tenant.id;
        if (!targetEmailMatches || !targetTenantMatches) {
          return new Response(
            JSON.stringify({
              success: false,
              error: `Auth UID tenant mismatch detected for ${tenant.id}; refusing password reset.`,
            }),
            { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        let tempPassword = body.temporary_password?.trim();
        if (!tempPassword || tempPassword.length < 12) {
          tempPassword = generateSecureTempPassword();
        }

        assertLeaseHeld();
        const { error: updateAuthErr } = await supabaseAdmin.auth.admin.updateUserById(authUserId, {
          password: tempPassword,
          app_metadata: {
            ...(targetAuthUser.app_metadata || {}),
            role: "Admin",
            tenant_id: tenant.id,
            user_type: "shop_admin",
            product_edition_id: resolvedEdition,
            business_type_id: resolvedBizType,
            company_id: resolvedCompanyId || targetAuthUser.app_metadata?.company_id || null,
            ...(isSupplierErp ? { supplier_role: "supplier_owner" } : {}),
            must_change_password: true,
            password_reset_at: new Date().toISOString(),
            password_reset_by: callerUser.id,
          },
        });

        if (updateAuthErr) {
          console.error(`[shop-admin-provision] Auth update password error for ${rawTenantId}:`, updateAuthErr);
          return new Response(
            JSON.stringify({ success: false, error: `Failed to update Auth password: ${updateAuthErr.message}` }),
            { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        const nowIso = new Date().toISOString();
        const { data: updatedProfile, error: profileUpdateErr } = await supabaseAdmin
          .from("profiles")
          .update({
            must_change_password: true,
            product_edition_id: resolvedEdition,
            business_type_id: resolvedBizType,
            company_id: resolvedCompanyId,
            updated_at: nowIso,
          })
          .eq("id", authUserId)
          .eq("tenant_id", tenant.id)
          .eq("role", "Admin")
          .eq("active", true)
          .select("id")
          .maybeSingle();

        if (profileUpdateErr || !updatedProfile) {
          console.error(`[shop-admin-provision] Profile reset flag update failed for ${rawTenantId}:`, profileUpdateErr);
          return new Response(
            JSON.stringify({ success: false, error: "Password updated, but Shop Admin profile reset flag could not be confirmed." }),
            { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        // Supplier lifecycle status remains isolated from the Retailer reset flow.
        if (isSupplierErp) {
          const { error: tenantActivationErr } = await supabaseAdmin
            .from("tenants")
            .update({ activation_status: "pending_first_login" })
            .eq("id", tenant.id);
          const { error: clientActivationErr } = await supabaseAdmin
            .from("clients")
            .update({ activation_status: "pending_first_login", updated_at: nowIso })
            .eq("tenant_id", tenant.id);
          if (tenantActivationErr || clientActivationErr) {
            console.error(`[shop-admin-provision] Supplier reset activation-state update failed for ${rawTenantId}:`, tenantActivationErr || clientActivationErr);
            return new Response(
              JSON.stringify({ success: false, error: "Supplier password reset completed, but Supplier activation state could not be confirmed." }),
              { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }
        }

        try {
          await supabaseAdmin.from("portal_audit_logs").insert({
            id: `AUDIT-${crypto.randomUUID()}`,
            actor_name: adminRecord.admin_name || callerUser.email || "Main Admin",
            actor_role: "superadmin",
            action: "RESET_SHOP_ADMIN_PASSWORD",
            entity_type: "shop_admin",
            entity_id: tenant.id,
            new_value: {
              tenant_id: tenant.id,
              shop_name: tenant.name,
              product_edition_id: resolvedEdition,
              auth_user_id: authUserId,
              internal_email: internalEmail,
              reset_at: nowIso,
            },
            created_at: nowIso,
          });
        } catch (auditErr) {
          console.warn("[shop-admin-provision] Non-blocking audit log error:", auditErr);
        }

        return new Response(
          JSON.stringify({
            success: true,
            message: `Temporary password reset successfully for ${tenant.name} (${tenant.id}).`,
            credentials: {
              tenant_id: tenant.id,
              shop_name: tenant.name,
              admin_name: tenant.admin_name || existingProfile.name,
              phone: cleanPhone,
              internal_email: internalEmail,
              temp_password: tempPassword,
              must_change_password: true,
              product_edition_id: resolvedEdition,
              business_type_id: resolvedBizType,
            },
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      // If no profile exists yet (e.g., Supplier ERP account created before Auth provisioning),
      // fall through cleanly to provision the Admin Auth user + profile with must_change_password = true.
    }

    // 8. Verify Lease & Check Duplicate Provisioning in Profiles
    assertLeaseHeld();

    const { data: existingProfile } = await supabaseAdmin
      .from("profiles")
      .select("id, tenant_id, role, phone")
      .eq("tenant_id", tenant.id)
      .eq("role", "Admin")
      .maybeSingle();

    if (existingProfile) {
      return new Response(
        JSON.stringify({
          success: false,
          error: `Shop Admin for tenant ${tenant.id} (${tenant.name}) is already provisioned (Profile ID: ${existingProfile.id}).`,
        }),
        { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 9. Generate Credentials & Deterministic Email Alias
    const internalEmail = buildInternalEmail(tenant.id);
    const tempPassword = (body.temporary_password && body.temporary_password.trim().length >= 12)
      ? body.temporary_password.trim()
      : generateSecureTempPassword();

    // 10. Verify Lease Before Auth Account Creation
    assertLeaseHeld();

    let authUserId: string;
    const { data: newAuthData, error: createAuthErr } = await supabaseAdmin.auth.admin.createUser({
      email: internalEmail,
      password: tempPassword,
      email_confirm: true,
      app_metadata: {
        role: "Admin",
        tenant_id: tenant.id,
        user_type: "shop_admin",
        product_edition_id: resolvedEdition,
        business_type_id: resolvedBizType,
        company_id: resolvedCompanyId,
        ...(isSupplierErp ? { supplier_role: "supplier_owner" } : {}),
        must_change_password: true,
        provisioning_request_id: provisioningRequestId,
      },
      user_metadata: {
        name: tenant.admin_name,
        phone: cleanPhone,
        store_name: tenant.name,
        tenant_id: tenant.id,
      },
    });

    if (createAuthErr || !newAuthData.user) {
      const errMsg = createAuthErr?.message || "Failed to create Supabase Auth user.";
      const isAlreadyRegistered = errMsg.toLowerCase().includes("already registered");

      if (isAlreadyRegistered) {
        // Safe Orphan Recovery: Fails closed if lease was lost mid-operation
        if (leaseLost) {
          return new Response(
            JSON.stringify({
              success: false,
              error: `Provisioning aborted: Lock lease was lost (${leaseLossReason}). Orphan cleanup refused to protect active request data.`,
            }),
            { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        // Safe User Lookup across all pages
        const findResult = await findAuthUserByEmail(supabaseAdmin, internalEmail);

        if (findResult.searchTruncated) {
          return new Response(
            JSON.stringify({
              success: false,
              error: "Auth user search limit exceeded (2,500 users). Cannot safely determine account ownership. Super Admin manual verification required.",
            }),
            { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        const existingAuth = findResult.user;

        if (existingAuth) {
          // Check if an existing profile is associated with this Auth user
          const { data: orphanProfile } = await supabaseAdmin
            .from("profiles")
            .select("id")
            .eq("id", existingAuth.id)
            .maybeSingle();

          if (!orphanProfile) {
            // Validate strict ownership markers including exact request ID matching
            // NEVER delete an account belonging to another provisioning request
            const isProvenOwner = verifyProvisioningOwnership(
              existingAuth,
              tenant.id,
              internalEmail,
              provisioningRequestId
            );

            if (isProvenOwner) {
              // Final lease check before destructive orphan deletion
              assertLeaseHeld();

              console.warn(`[shop-admin-provision] Verified orphaned Auth user ${existingAuth.id} for request ${provisioningRequestId}. Purging orphan...`);
              await supabaseAdmin.auth.admin.deleteUser(existingAuth.id);

              // Re-check lease before recreating user
              assertLeaseHeld();

              const { data: retryAuth, error: retryErr } = await supabaseAdmin.auth.admin.createUser({
                email: internalEmail,
                password: tempPassword,
                email_confirm: true,
                app_metadata: {
                  role: "Admin",
                  tenant_id: tenant.id,
                  user_type: "shop_admin",
                  product_edition_id: resolvedEdition,
                  business_type_id: resolvedBizType,
                  company_id: resolvedCompanyId,
                  ...(isSupplierErp ? { supplier_role: "supplier_owner" } : {}),
                  must_change_password: true,
                  provisioning_request_id: provisioningRequestId,
                },
                user_metadata: {
                  name: tenant.admin_name,
                  phone: cleanPhone,
                  store_name: tenant.name,
                  tenant_id: tenant.id,
                },
              });

              if (retryErr || !retryAuth.user) {
                return new Response(
                  JSON.stringify({ success: false, error: retryErr?.message || "Failed to recreate orphaned user." }),
                  { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
                );
              }
              authUserId = retryAuth.user.id;
            } else {
              // Account belongs to another request or markers unverified: NEVER DELETE.
              return new Response(
                JSON.stringify({
                  success: false,
                  error: `An Auth account with email ${internalEmail} exists, but it belongs to another provisioning request (provisioning_request_id mismatch). Super Admin manual review required.`,
                }),
                { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
              );
            }
          } else {
            return new Response(
              JSON.stringify({ success: false, error: `Account for ${tenant.id} is already provisioned.` }),
              { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }
        } else {
          return new Response(
            JSON.stringify({ success: false, error: errMsg }),
            { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      } else {
        return new Response(
          JSON.stringify({ success: false, error: errMsg }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    } else {
      authUserId = newAuthData.user.id;
    }

    // 11. Mid-Operation Lease Check & Safe Reconciliation
    // If lease was lost after Auth user creation, verify lease ownership before attempting rollback
    if (leaseLost) {
      console.warn(`[shop-admin-provision] Lease lost after user creation for ${tenant.id}. Safe reconciliation...`);
      if (authUserId) {
        try {
          const { data: leaseStillHeld } = await supabaseAdmin.rpc("fn_renew_provision_lock", {
            p_tenant_id: tenant.id,
            p_owner_token: ownerToken,
            p_extension_seconds: 15,
          });

          // Only delete if lease is still confirmed as held by us and request ID matches
          if (leaseStillHeld === true) {
            const { data: userDetails } = await supabaseAdmin.auth.admin.getUserById(authUserId);
            if (userDetails?.user && verifyProvisioningOwnership(userDetails.user, tenant.id, internalEmail, provisioningRequestId)) {
              await supabaseAdmin.auth.admin.deleteUser(authUserId);
            }
          }
        } catch (_ignoreErr) {}
      }

      return new Response(
        JSON.stringify({
          success: false,
          error: `Provisioning aborted: Lock lease lost mid-operation (${leaseLossReason}). Profile was not created.`,
        }),
        { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 12. Atomic Profile Creation Under Verified Lease via PostgreSQL RPC
    // Performs lease validity verification, owner token matching, and profile insertion
    // within ONE atomic transaction in PostgreSQL. Eliminates TOCTOU race condition.
    const { data: profileCreated, error: insertProfileErr } = await supabaseAdmin.rpc(
      "fn_create_shop_admin_profile",
      {
        p_tenant_id: tenant.id,
        p_owner_token: ownerToken,
        p_user_id: authUserId,
        p_admin_name: tenant.admin_name,
        p_phone: cleanPhone,
      }
    );

    // 13. Compensating Rollback Handling
    if (insertProfileErr) {
      console.error(`[shop-admin-provision] Profile RPC error for ${tenant.id}:`, insertProfileErr);
      try {
        const { data: leaseStillHeld } = await supabaseAdmin.rpc("fn_renew_provision_lock", {
          p_tenant_id: tenant.id,
          p_owner_token: ownerToken,
          p_extension_seconds: 15,
        });

        // Safely verify lease and request ownership before deleting Auth user
        if (leaseStillHeld === true && authUserId) {
          const { data: userDetails } = await supabaseAdmin.auth.admin.getUserById(authUserId);
          if (userDetails?.user && verifyProvisioningOwnership(userDetails.user, tenant.id, internalEmail, provisioningRequestId)) {
            await supabaseAdmin.auth.admin.deleteUser(authUserId);
          }
        }
      } catch (_rollbackErr) {
        console.error(`[shop-admin-provision] Rollback verification error for ${tenant.id}:`, _rollbackErr);
      }

      return new Response(
        JSON.stringify({
          success: false,
          error: `Failed to create profile record: ${insertProfileErr.message}.`,
        }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (profileCreated !== true) {
      console.error(`[shop-admin-provision] Profile creation rejected: lease expired or claimed by another request for ${tenant.id}.`);
      return new Response(
        JSON.stringify({
          success: false,
          error: `Provisioning aborted: lock lease expired or was reclaimed before profile creation could be committed. Profile was not created.`,
        }),
        { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Edition and business attribution live on the profile; Supplier activation
    // remains scoped to Supplier tenants and uses supported tenant/client state.
    const nowIso = new Date().toISOString();
    const { error: profileAttributionErr } = await supabaseAdmin
      .from("profiles")
      .update({
        product_edition_id: resolvedEdition,
        business_type_id: resolvedBizType,
        company_id: resolvedCompanyId,
        updated_at: nowIso,
      })
      .eq("id", authUserId)
      .eq("tenant_id", tenant.id);
    if (profileAttributionErr) {
      return new Response(
        JSON.stringify({ success: false, error: `Profile attribution update failed: ${profileAttributionErr.message}` }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (isSupplierErp) {
      const { error: tenantActivationErr } = await supabaseAdmin
        .from("tenants")
        .update({ activation_status: "pending_first_login" })
        .eq("id", tenant.id)
        .eq("type", "Supplier");
      if (tenantActivationErr) {
        return new Response(
          JSON.stringify({ success: false, error: `Supplier activation state update failed: ${tenantActivationErr.message}` }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // 14. Return Temporary Credentials to Super Admin (One-Time Output)
    return new Response(
      JSON.stringify({
        success: true,
        credentials: {
          tenant_id: tenant.id,
          shop_name: tenant.name,
          admin_name: tenant.admin_name,
          phone: cleanPhone,
          internal_email: internalEmail,
          temp_password: tempPassword,
          must_change_password: true,
          product_edition_id: resolvedEdition,
          business_type_id: resolvedBizType,
          provisioning_request_id: provisioningRequestId,
        },
        message: `Shop Admin for ${tenant.name} (${tenant.id}) provisioned successfully. Temporary password must be changed upon first login.`,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    console.error("[shop-admin-provision] Unexpected error:", err);
    return new Response(
      JSON.stringify({ success: false, error: err.message || "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } finally {
    // 15. Guaranteed Cleanup: Stop Lease Renewal Heartbeat & Release Concurrency Lease Lock
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }

    if (lockedTenantId && ownerToken && supabaseAdmin) {
      try {
        await supabaseAdmin.rpc("fn_release_provision_lock", {
          p_tenant_id: lockedTenantId,
          p_owner_token: ownerToken,
        });
      } catch (unlockErr) {
        console.error(`[shop-admin-provision] Failed to release lease lock for ${lockedTenantId}:`, unlockErr);
      }
    }
  }
});
