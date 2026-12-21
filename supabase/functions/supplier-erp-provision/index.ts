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
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}

async function deriveTemporaryPassword(requestId: string, credentialVersion: number, secretHex: string): Promise<string> {
  if (!/^[0-9a-f]{64}$/i.test(secretHex)) throw new Error("Supplier temporary-password recovery key is not configured.");
  const secret = new Uint8Array(secretHex.match(/.{2}/g)!.map((part) => Number.parseInt(part, 16)));
  const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`supplier-temporary-password:${requestId}:${credentialVersion}`)));
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%&*_-";
  const all = upper + lower + digits + symbols;
  // Stable per-request/version HMAC derivation lets an authorized retry recover
  // the same password after a lost response; explicit regeneration increments the
  // version. Plaintext and password hashes are never persisted by this function.
  return upper[digest[0] % upper.length] + lower[digest[1] % lower.length] +
    digits[digest[2] % digits.length] + symbols[digest[3] % symbols.length] +
    Array.from(digest.slice(4, 24), (byte) => all[byte % all.length]).join("");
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
    const passwordRecoveryKey = Deno.env.get("SUPPLIER_TEMP_PASSWORD_HMAC_KEY") ?? "";
    if (!url || !anonKey || !serviceKey || !/^[0-9a-f]{64}$/i.test(passwordRecoveryKey)) return json(503, { success: false, error: "Supplier provisioning is not configured." });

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
    const allowedStatuses = ["active", "demo", "trial", "suspended"];
    if (typeof body.account_status !== "string" || !allowedStatuses.includes(body.account_status)) {
      return json(400, { success: false, error: "Unsupported Supplier account status. Choose active, demo, trial, or suspended." });
    }
    const maxUsers = Number(body.max_users);
    const maxBranches = Number(body.max_branches);
    if (!Number.isInteger(maxUsers) || maxUsers < 1 || !Number.isInteger(maxBranches) || maxBranches < 1) {
      return json(400, { success: false, error: "Valid positive user and branch limits are required." });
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
      company_status: body.account_status,
      plan_id: String(body.plan_id ?? "supplier_trial").trim() || "supplier_trial",
      start_date: body.start_date ? String(body.start_date) : null,
      expiry_date: body.expiry_date ? String(body.expiry_date) : null,
      entitlements: {
        ...(body.entitlements && typeof body.entitlements === "object" && !Array.isArray(body.entitlements) ? body.entitlements : {}),
        limits: { max_users: maxUsers, max_branches: maxBranches },
      },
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
    const requestId = String(reserved.request_id);
    const regeneratePassword = body.regenerate_temporary_password === true;
    if (regeneratePassword && (reserved.state !== "complete" || !reserved.credential_claimed)) {
      return json(409, { success: false, error: "A temporary password can be regenerated only for an already-provisioned request." });
    }
    const leaseToken = crypto.randomUUID();
    const { data: leaseAcquired, error: leaseError } = await admin.rpc("fn_supplier_erp_acquire_provision_lease", {
      p_admin_id: adminId, p_request_id: requestId, p_lease_token: leaseToken,
    });
    if (leaseError || leaseAcquired !== true) return json(409, {
      success: false,
      error: reserved.state === "complete"
        ? "No temporary password was reissued. The request may be busy or the Supplier has already set a permanent password. Retry shortly if the first password was not delivered."
        : "This Supplier request is already being processed. Retry shortly.",
    });
    lease = { requestId, token: leaseToken, adminId, admin };

    const loginAlias = `supplier.${requestId}@internal.rspmedibill.com`;
    let credentialVersion = Number(reserved.credential_version ?? 0);
    if (regeneratePassword) {
      const { data: nextVersion, error: regenerateError } = await admin.rpc("fn_supplier_erp_regenerate_temp_credential", {
        p_admin_id: adminId, p_request_id: requestId, p_lease_token: leaseToken,
      });
      if (regenerateError || !Number.isInteger(nextVersion) || nextVersion <= credentialVersion) {
        return json(409, { success: false, error: "The Supplier is not awaiting a first password change; no temporary password was regenerated." });
      }
      credentialVersion = nextVersion;
    }
    const temporaryPassword = await deriveTemporaryPassword(requestId, credentialVersion, passwordRecoveryKey);
    let authUser = await findAuthUserByEmail(admin, loginAlias);
    if (reserved.state === "complete" && !authUser) {
      return json(409, { success: false, error: "The completed Supplier Auth identity could not be safely recovered. No replacement identity was created." });
    }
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
      if (error) throw new Error("Could not restore the request-bound temporary credential during recovery.");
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
      p_admin_id: adminId, p_request_id: requestId, p_lease_token: leaseToken, p_regeneration: regeneratePassword,
    });
    if (claimError || claimed !== true) return json(409, { success: false, already_provisioned: true, temporary_password: null, tenant_id: finalized.tenant_id, company_id: finalized.company_id, message: "Provisioning completed, but the temporary credential claim failed. Retry with the same request key while first-password change is pending." });

    return json(200, {
      success: true,
      already_provisioned: reserved.state === "complete",
      credential_recovered: reserved.state === "complete" && !regeneratePassword,
      credential_regenerated: regeneratePassword,
      request_id: requestId,
      tenant_id: finalized.tenant_id,
      company_id: finalized.company_id,
      owner_user_id: finalized.owner_user_id,
      login_mobile: mobile,
      temporary_password: temporaryPassword,
      must_change_password: true,
      product_edition_id: "rsp_medibill_erp",
      delivery: regeneratePassword
        ? "authorized_superadmin_regeneration"
        : reserved.state === "complete" ? "authorized_superadmin_recovery" : "one_time_superadmin_display",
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
