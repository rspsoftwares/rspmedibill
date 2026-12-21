// Super Admin initiated reset for a specific isolated Supplier ERP owner.
// This endpoint never searches legacy profiles or Retailer identities by email/mobile.
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.8";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const json = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers });

async function deriveTemporaryPassword(requestId: string, version: number, secretHex: string): Promise<string> {
  if (!/^[0-9a-f]{64}$/i.test(secretHex)) throw new Error("Supplier temporary-password recovery key is not configured.");
  const secret = new Uint8Array(secretHex.match(/.{2}/g)!.map((part) => Number.parseInt(part, 16)));
  const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`supplier-temporary-password:${requestId}:${version}`)));
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%&*_-";
  const all = upper + lower + digits + symbols;
  return upper[digest[0] % upper.length] + lower[digest[1] % lower.length] +
    digits[digest[2] % digits.length] + symbols[digest[3] % symbols.length] +
    Array.from(digest.slice(4, 24), (byte) => all[byte % all.length]).join("");
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return json(405, { success: false, error: "Method not allowed." });
  try {
    const url = Deno.env.get("SUPABASE_URL") ?? "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const recoveryKey = Deno.env.get("SUPPLIER_TEMP_PASSWORD_HMAC_KEY") ?? "";
    if (!url || !anonKey || !serviceKey || !/^[0-9a-f]{64}$/i.test(recoveryKey)) {
      return json(503, { success: false, error: "Supplier password reset is not configured." });
    }
    const token = req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) return json(401, { success: false, error: "Super Admin authentication required." });
    const anon = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: authData, error: authError } = await anon.auth.getUser(token);
    if (authError || !authData.user) return json(401, { success: false, error: "Invalid administrator session." });
    const adminId = authData.user.id;
    const { data: adminRow, error: adminError } = await admin.from("portal_admin_users")
      .select("user_id").eq("user_id", adminId).eq("is_active", true).eq("role", "super_admin").maybeSingle();
    if (adminError || !adminRow) return json(403, { success: false, error: "Active Super Admin authorization required." });

    const body = await req.json().catch(() => ({}));
    if (body.action !== "reset_password") return json(400, { success: false, error: "Unsupported Supplier password reset action." });
    const requestId = String(body.request_id ?? "").trim();
    const tenantId = String(body.tenant_id ?? "").trim();
    const companyId = String(body.company_id ?? "").trim();
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuidPattern.test(requestId) || !uuidPattern.test(tenantId) || !uuidPattern.test(companyId)) {
      return json(400, { success: false, error: "A valid Supplier request, tenant, and company are required." });
    }

    const { data: target, error: targetError } = await admin.from("supplier_provisioning_requests")
      .select("auth_user_id,tenant_id,company_id,state")
      .eq("id", requestId).eq("tenant_id", tenantId).eq("company_id", companyId).eq("state", "complete").maybeSingle();
    if (targetError || !target?.auth_user_id) {
      return json(409, { success: false, error: "Supplier reset target was not found or does not match the supplied tenant and company." });
    }
    const { data: authResult, error: lookupError } = await admin.auth.admin.getUserById(target.auth_user_id);
    const authUser = authResult?.user;
    const metadata = authUser?.app_metadata ?? {};
    const expectedAlias = `supplier.${requestId}@internal.rspmedibill.com`;
    if (lookupError || !authUser || authUser.email?.toLowerCase() !== expectedAlias ||
      metadata.supplier_provisioning_id !== requestId || metadata.product_edition_id !== "rsp_medibill_erp" || metadata.supplier_role !== "supplier_owner") {
      return json(409, { success: false, error: "The existing Auth identity could not be verified against this Supplier request; no replacement account was created." });
    }

    const leaseToken = crypto.randomUUID();
    const { data: reset, error: beginError } = await admin.rpc("fn_supplier_erp_begin_password_reset", {
      p_admin_id: adminId,
      p_request_id: requestId,
      p_tenant_id: tenantId,
      p_company_id: companyId,
      p_lease_token: leaseToken,
    });
    if (beginError || !reset?.auth_user_id || reset.auth_user_id !== target.auth_user_id || !Number.isInteger(reset?.credential_version)) {
      return json(409, { success: false, error: "Supplier reset target is inactive or does not match its existing Auth/profile mapping." });
    }

    const temporaryPassword = await deriveTemporaryPassword(requestId, reset.credential_version, recoveryKey);
    const { error: updateError } = await admin.auth.admin.updateUserById(reset.auth_user_id, {
      password: temporaryPassword,
      app_metadata: { ...metadata, must_change_password: true },
    });
    if (updateError) return json(503, { success: false, error: "Could not update the existing Supplier Auth identity. The reset can be safely retried." });

    const { data: finished, error: finishError } = await admin.rpc("fn_supplier_erp_finish_password_reset", {
      p_admin_id: adminId,
      p_request_id: requestId,
      p_tenant_id: tenantId,
      p_company_id: companyId,
      p_auth_user_id: reset.auth_user_id,
      p_lease_token: leaseToken,
    });
    if (finishError || finished !== true) {
      return json(503, { success: false, error: "The password was updated, but reset finalization is pending. Retry the same Supplier request; access remains restricted until first-password change." });
    }

    return json(200, {
      success: true,
      request_id: requestId,
      tenant_id: tenantId,
      company_id: companyId,
      owner_user_id: reset.owner_user_id,
      login_mobile: reset.mobile,
      temporary_password: temporaryPassword,
      must_change_password: true,
      message: "The existing Supplier owner credential was reset. Deliver this one-time password securely; it must be changed at next sign-in.",
    });
  } catch {
    // Never log passwords, tokens, or Supplier data.
    return json(500, { success: false, error: "Supplier password reset failed." });
  }
});
