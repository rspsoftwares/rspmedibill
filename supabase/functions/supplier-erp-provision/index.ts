// Supplier-only Super Admin provisioning. Not deployed; requires reviewed migration 053.
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.8";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers });
}

function normalizeMobile(value: unknown): string {
  return String(value ?? "").replace(/\D/g, "");
}

function generateTemporaryPassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%&*_-";
  const all = upper + lower + digits + symbols;
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const chars = [upper[bytes[0] % upper.length], lower[bytes[1] % lower.length], digits[bytes[2] % digits.length], symbols[bytes[3] % symbols.length]];
  for (let i = 4; i < bytes.length; i++) chars.push(all[bytes[i] % all.length]);
  for (let i = chars.length - 1; i > 0; i--) {
    const b = crypto.getRandomValues(new Uint8Array(1))[0];
    const j = b % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function findAuthUserByEmail(admin: any, email: string): Promise<any | null> {
  for (let page = 1; page <= 100; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 100 });
    if (error) throw new Error("Could not safely reconcile Supplier Auth identity.");
    const users = data?.users ?? [];
    const match = users.find((user: any) => user.email?.toLowerCase() === email.toLowerCase());
    if (match) return match;
    if (users.length < 100) return null;
  }
  throw new Error("Auth user scan limit reached; refusing to create an unverified duplicate.");
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return json(405, { success: false, error: "Method not allowed." });

  let lease: { requestId: string; token: string; adminId: string; admin: any } | null = null;
  try {
    const url = Deno.env.get("SUPABASE_URL") ?? "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!url || !anonKey || !serviceKey) return json(503, { success: false, error: "Supplier provisioning is not configured." });

    const bearer = req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!bearer) return json(401, { success: false, error: "Super Admin authentication required." });
    const authClient = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: authData, error: authError } = await authClient.auth.getUser(bearer);
    if (authError || !authData.user) return json(401, { success: false, error: "Invalid administrator session." });
    const adminId = authData.user.id;
    const { data: adminRow, error: adminError } = await admin.from("portal_admin_users")
      .select("user_id,role,is_active").eq("user_id", adminId).eq("is_active", true).eq("role", "super_admin").maybeSingle();
    if (adminError || !adminRow) return json(403, { success: false, error: "Active Super Admin authorization required." });

    const body = await req.json().catch(() => ({}));
    if (body.action !== "provision") return json(400, { success: false, error: "Unsupported Supplier provisioning action." });
    const mobile = normalizeMobile(body.mobile);
    const companyName = String(body.company_name ?? "").trim();
    const ownerName = String(body.owner_name ?? "").trim();
    const idempotencyKey = String(body.idempotency_key ?? "").trim();
    if (mobile.length < 10 || mobile.length > 15 || companyName.length < 2 || companyName.length > 200 || ownerName.length < 2 || ownerName.length > 160 || idempotencyKey.length < 16 || idempotencyKey.length > 160) {
      return json(400, { success: false, error: "Please provide valid Supplier company, owner, mobile, and request details." });
    }
    if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(body.email).trim())) {
      return json(400, { success: false, error: "Enter a valid owner email address, or leave it blank." });
    }
    const requestData = {
      company_name: companyName,
      owner_name: ownerName,
      mobile,
      email: String(body.email ?? "").trim().toLowerCase() || null,
      gstin: String(body.gstin ?? "").trim().toUpperCase() || null,
      drug_license_no: String(body.drug_license_no ?? "").trim() || null,
      company_pan: String(body.company_pan ?? "").trim().toUpperCase() || null,
      logo_url: String(body.logo_url ?? "").trim() || null,
      address: String(body.address ?? "").trim() || null,
      city: String(body.city ?? "").trim() || null,
      district: String(body.district ?? "").trim() || null,
      state: String(body.state ?? "Karnataka").trim() || "Karnataka",
      pincode: String(body.pincode ?? "").trim() || null,
      invoice_prefix: String(body.invoice_prefix ?? "INV").trim() || "INV",
      company_status: ["active", "demo", "trial", "suspended"].includes(body.account_status) ? body.account_status : "trial",
      plan_id: String(body.plan_id ?? "supplier_trial").trim() || "supplier_trial",
      start_date: body.start_date ? String(body.start_date) : null,
      expiry_date: body.expiry_date ? String(body.expiry_date) : null,
      entitlements: body.entitlements && typeof body.entitlements === "object" && !Array.isArray(body.entitlements) ? body.entitlements : {},
      settings: {},
    };
    const requestHash = await sha256Hex(JSON.stringify(requestData));
    const { data: reserved, error: reserveError } = await admin.rpc("fn_supplier_erp_reserve_provision", {
      p_admin_id: adminId, p_idempotency_key: idempotencyKey, p_request_hash: requestHash, p_request_data: requestData,
    });
    if (reserveError || !reserved?.request_id) {
      const duplicate = reserveError?.code === "23505";
      return json(duplicate ? 409 : 400, { success: false, error: duplicate ? "A Supplier already uses this mobile, or this request key conflicts." : "Could not reserve Supplier registration." });
    }
    if (reserved.state === "complete") {
      return json(200, { success: true, already_provisioned: true, temporary_password: null, tenant_id: reserved.tenant_id, company_id: reserved.company_id, message: "This request is already complete. The temporary password is never replayed." });
    }
    if (reserved.credential_claimed) return json(200, { success: true, already_provisioned: true, temporary_password: null, message: "The one-time credential was already claimed. Use the authorized reset flow if it was lost." });

    const requestId = String(reserved.request_id);
    const leaseToken = crypto.randomUUID();
    const { data: leaseAcquired, error: leaseError } = await admin.rpc("fn_supplier_erp_acquire_provision_lease", {
      p_admin_id: adminId, p_request_id: requestId, p_lease_token: leaseToken,
    });
    if (leaseError || leaseAcquired !== true) return json(409, { success: false, error: "This Supplier request is already being processed. Retry shortly." });
    lease = { requestId, token: leaseToken, adminId, admin };

    const loginAlias = `supplier.${requestId}@internal.rspmedibill.com`;
    const temporaryPassword = generateTemporaryPassword();
    let authUser = await findAuthUserByEmail(admin, loginAlias);
    if (authUser) {
      const app = authUser.app_metadata ?? {};
      const userMeta = authUser.user_metadata ?? {};
      if ((app.supplier_provisioning_id !== requestId && userMeta.supplier_provisioning_id !== requestId) || (app.product_edition_id && app.product_edition_id !== "rsp_medibill_erp")) {
        return json(409, { success: false, error: "An unrelated Auth identity conflicts with this Supplier registration." });
      }
      const { error } = await admin.auth.admin.updateUserById(authUser.id, {
        password: temporaryPassword,
        email_confirm: true,
        app_metadata: { ...app, supplier_provisioning_id: requestId, product_edition_id: "rsp_medibill_erp", supplier_role: "supplier_owner", must_change_password: true },
      });
      if (error) throw new Error("Could not rotate the unclaimed temporary credential during recovery.");
    } else {
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email: loginAlias,
        password: temporaryPassword,
        email_confirm: true,
        user_metadata: { supplier_provisioning_id: requestId, product_edition_id: "rsp_medibill_erp" },
      });
      if (createError || !created.user) throw new Error("Supabase Auth could not create the Supplier owner identity.");
      authUser = created.user;
      const { error: metadataError } = await admin.auth.admin.updateUserById(authUser.id, {
        app_metadata: { supplier_provisioning_id: requestId, product_edition_id: "rsp_medibill_erp", supplier_role: "supplier_owner", must_change_password: true },
      });
      if (metadataError) throw new Error("Auth user was created but Supplier metadata binding failed; retry will reconcile this request.");
    }

    const { data: finalized, error: finalizeError } = await admin.rpc("fn_supplier_erp_finalize_provision", {
      p_admin_id: adminId, p_request_id: requestId, p_lease_token: leaseToken, p_auth_user_id: authUser.id, p_login_alias: loginAlias,
    });
    if (finalizeError || finalized?.state !== "complete") throw new Error("Supplier records could not be finalized; the request is recoverable by retrying with the same request key.");
    const { data: claimed, error: claimError } = await admin.rpc("fn_supplier_erp_claim_temp_credential", {
      p_admin_id: adminId, p_request_id: requestId, p_lease_token: leaseToken,
    });
    if (claimError || claimed !== true) return json(409, { success: true, already_provisioned: true, temporary_password: null, tenant_id: finalized.tenant_id, company_id: finalized.company_id, message: "Provisioning completed, but the one-time password was already claimed. Use the authorized reset flow." });

    return json(200, {
      success: true,
      request_id: requestId,
      tenant_id: finalized.tenant_id,
      company_id: finalized.company_id,
      owner_user_id: finalized.owner_user_id,
      login_mobile: mobile,
      temporary_password: temporaryPassword,
      must_change_password: true,
      product_edition_id: "rsp_medibill_erp",
      delivery: "one_time_superadmin_display",
    });
  } catch (error) {
    // Never log temporary passwords or request PII.
    console.error("[supplier-erp-provision] Provisioning failed.");
    return json(500, { success: false, error: error instanceof Error ? error.message : "Supplier provisioning failed." });
  } finally {
    if (lease) {
      await lease.admin.rpc("fn_supplier_erp_release_provision_lease", {
        p_admin_id: lease.adminId, p_request_id: lease.requestId, p_lease_token: lease.token,
      }).catch(() => undefined);
    }
  }
});
