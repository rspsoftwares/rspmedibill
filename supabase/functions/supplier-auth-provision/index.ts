
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.8";
import { isSupplierTenantProvisioningEligible } from "../_shared/supplier-tenant-eligibility.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function cleanPhone(value: string): string {
  let phone = value.replace(/\D/g, "");

  if (phone.startsWith("91") && phone.length === 12) {
    phone = phone.slice(2);
  } else if (phone.startsWith("0") && phone.length === 11) {
    phone = phone.slice(1);
  }

  return phone;
}

function randomIndex(max: number): number {
  const limit = Math.floor(256 / max) * max;
  const byte = new Uint8Array(1);

  do {
    crypto.getRandomValues(byte);
  } while (byte[0] >= limit);

  return byte[0] % max;
}

function generateTemporaryPassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%&*";
  const all = upper + lower + digits + symbols;

  const chars = [
    upper[randomIndex(upper.length)],
    lower[randomIndex(lower.length)],
    digits[randomIndex(digits.length)],
    symbols[randomIndex(symbols.length)],
  ];

  for (let i = 4; i < 24; i++) {
    chars.push(all[randomIndex(all.length)]);
  }

  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }

  return chars.join("");
}

function generateTenantIdCandidate(): string {
  return `T${String(Date.now() % 1_000_000).padStart(6, "0")}`;
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return response({ success: false, error: "Method not allowed." }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !anonKey || !serviceKey) {
    return response(
      { success: false, error: "Server configuration is incomplete." },
      500,
    );
  }

  const supabaseAuth = createClient(supabaseUrl, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const supabaseAdmin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const db = supabaseAdmin.schema("public");

  let createdAuthUserId: string | null = null;

  try {
    // -----------------------------------------------------------------------
    // 1. Authenticate caller
    // -----------------------------------------------------------------------

    const authorization = req.headers.get("Authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return response(
        { success: false, error: "Authentication required." },
        401,
      );
    }

    const token = authorization.slice(7).trim();

    const {
      data: { user: caller },
      error: authError,
    } = await supabaseAuth.auth.getUser(token);

    if (authError || !caller) {
      return response(
        { success: false, error: "Invalid or expired session." },
        401,
      );
    }

    // -----------------------------------------------------------------------
    // 2. Verify active Super Admin
    // -----------------------------------------------------------------------

    const { data: adminRecord, error: adminError } = await db
      .from("portal_admin_users")
      .select("user_id, is_active")
      .eq("user_id", caller.id)
      .eq("is_active", true)
      .maybeSingle();

    if (adminError) {
      console.error("Super Admin verification error:", adminError);
      return response(
        { success: false, error: "Unable to verify Super Admin." },
        500,
      );
    }

    if (!adminRecord) {
      return response(
        { success: false, error: "Super Admin access denied." },
        403,
      );
    }

    // -----------------------------------------------------------------------
    // 3. Validate input
    // -----------------------------------------------------------------------

    const body = await req.json();

    const clientId = String(body.client_id || "").trim();
    const requestedTenantId = String(body.tenant_id || "").trim().toUpperCase();
    const companyName = String(body.company_name || "").trim();
    const adminName = String(body.admin_name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const phone = cleanPhone(String(body.phone || ""));

    if (
      !clientId ||
      !requestedTenantId ||
      !companyName ||
      !adminName ||
      !email ||
      !phone
    ) {
      return response(
        {
          success: false,
          error:
            "client_id, tenant_id, company_name, admin_name, email and phone are required.",
        },
        400,
      );
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return response(
        { success: false, error: "Invalid email address." },
        400,
      );
    }

    if (!/^\d{10}$/.test(phone)) {
      return response(
        { success: false, error: "Phone number must contain 10 digits." },
        400,
      );
    }

    // -----------------------------------------------------------------------
    // 4. Verify existing Supplier client
    // -----------------------------------------------------------------------

    const { data: client, error: clientError } = await db
      .from("clients")
      .select("id, tenant_id, shop_name, owner_name, business_type, account_status, email, phone")
      .eq("id", clientId)
      .eq("business_type", "supplier_distributor")
      .maybeSingle();

    if (clientError) {
      console.error("Supplier client lookup error:", clientError);
      return response(
        { success: false, error: "Unable to verify Supplier client." },
        500,
      );
    }

    if (!client) {
      return response(
        {
          success: false,
          error: "Supplier client not found or business type is incorrect.",
        },
        404,
      );
    }

    if ((client.tenant_id || "").toUpperCase() !== requestedTenantId) {
      return response(
        { success: false, error: "Supplier client tenant association changed; reload and retry." },
        409,
      );
    }

    if (!isSupplierTenantProvisioningEligible(client.account_status)) {
      return response(
        {
          success: false,
          error: "Inactive Supplier accounts cannot be provisioned.",
        },
        403,
      );
    }

    // Resolve an existing Supplier mapping or atomically create a separate
    // Supplier tenant/company. The original clients.tenant_id is not changed.
    const { data: mappingResult, error: mappingError } = await db.rpc(
      "fn_provision_supplier_tenant_mapping",
      {
        p_client_id: clientId,
        p_source_tenant_id: client.tenant_id,
        p_candidate_tenant_id: generateTenantIdCandidate(),
        p_company_name: companyName,
        p_owner_name: adminName,
        p_phone: phone,
        p_email: email,
      },
    );
    if (mappingError || mappingResult?.success !== true) {
      console.error("Supplier tenant mapping failed:", mappingError);
      return response(
        {
          success: false,
          error: mappingError?.message || mappingResult?.error || "Supplier tenant mapping failed.",
        },
        mappingError ? 500 : 409,
      );
    }
    const tenantId = String(mappingResult.tenant_id || "").trim();
    const resolvedCompanyId = String(mappingResult.company_id || "").trim();
    if (!tenantId || !resolvedCompanyId) {
      return response({ success: false, error: "Supplier tenant mapping returned incomplete data." }, 500);
    }

    const { data: tenant, error: tenantError } = await db
      .from("tenants")
      .select("id, name, type, active, app_access, activation_status")
      .eq("id", tenantId)
      .eq("type", "Supplier")
      .maybeSingle();
    if (tenantError || !tenant || tenant.app_access?.includes("supplier_erp") !== true) {
      console.error("Resolved Supplier tenant verification failed:", tenantError);
      return response({ success: false, error: "Unable to verify mapped Supplier tenant." }, 500);
    }

    // -----------------------------------------------------------------------
    // 7. Prevent duplicate profiles
    // -----------------------------------------------------------------------

    const [tenantProfileResult, phoneProfileResult, emailProfileResult, otherClientPhoneResult, otherClientEmailResult] = await Promise.all([
      db.from("profiles").select("id").eq("tenant_id", tenantId).limit(1),
      db.from("profiles").select("id").eq("phone", phone).limit(1),
      db.from("profiles").select("id").ilike("email", email).limit(1),
      db.from("clients").select("id").eq("phone", phone).neq("id", clientId).limit(1),
      db.from("clients").select("id").ilike("email", email).neq("id", clientId).limit(1),
    ]);
    const profileLookupError =
      tenantProfileResult.error || phoneProfileResult.error || emailProfileResult.error ||
      otherClientPhoneResult.error || otherClientEmailResult.error;

    if (profileLookupError) {
      console.error("Profile lookup error:", profileLookupError);
      return response(
        { success: false, error: "Unable to verify existing profiles." },
        500,
      );
    }

    if (
      tenantProfileResult.data?.length ||
      phoneProfileResult.data?.length ||
      emailProfileResult.data?.length ||
      otherClientPhoneResult.data?.length ||
      otherClientEmailResult.data?.length
    ) {
      return response(
        {
          success: false,
          error: "A Supplier profile already exists for this tenant, email, or phone number.",
        },
        409,
      );
    }

    // Mark only the mapped Supplier tenant pending; the original Retailer tenant
    // and the clients row remain unchanged.
    const { data: configuredTenant, error: configureTenantError } = await db
      .from("tenants")
      .update({
        active: true,
        app_access: ["supplier_erp"],
        activation_status: "pending_first_login",
        updated_at: new Date().toISOString(),
      })
      .eq("id", tenantId)
      .eq("type", "Supplier")
      .contains("app_access", ["supplier_erp"])
      .select("id")
      .maybeSingle();

    if (configureTenantError || !configuredTenant) {
      console.error("Supplier tenant configuration failed:", configureTenantError);
      return response({ success: false, error: "Unable to configure Supplier tenant." }, 500);
    }

    // -----------------------------------------------------------------------
    // 8. Create temporary credentials
    // -----------------------------------------------------------------------

    const temporaryPassword = generateTemporaryPassword();
    const internationalPhone = `+91${phone}`;
    const now = new Date().toISOString();
    const internalEmail = `shop.${tenantId.toLowerCase()}@internal.rspmedibill.com`;

    // -----------------------------------------------------------------------
    // 9. Create Supabase Auth user
    // -----------------------------------------------------------------------

    const { data: authResult, error: createAuthError } =
      await supabaseAdmin.auth.admin.createUser({
        email: internalEmail,
        phone: internationalPhone,
        password: temporaryPassword,
        email_confirm: true,
        phone_confirm: true,

        app_metadata: {
          user_type: "supplier_admin",
          role: "Admin",
          tenant_id: tenantId,
          client_id: clientId,
          company_id: resolvedCompanyId,
          business_type: "supplier_distributor",
          product_edition: "rsp_medibill_erp",
          email,
          supplier_role: "supplier_owner",
          must_change_password: true,
        },

        user_metadata: {
          name: adminName,
          phone,
          company_name: companyName,
          tenant_id: tenantId,
          client_id: clientId,
        },
      });

    if (createAuthError || !authResult.user) {
      console.error("Supplier Auth creation failed:", createAuthError);

      return response(
        {
          success: false,
          error: createAuthError?.message || "Supplier Auth creation failed.",
        },
        409,
      );
    }

    createdAuthUserId = authResult.user.id;

    // -----------------------------------------------------------------------
    // 10. Create inactive Supplier Admin profile
    // -----------------------------------------------------------------------

    const { error: profileInsertError } = await db.from("profiles").insert({
      id: createdAuthUserId,
      tenant_id: tenantId,
      name: adminName,
      phone,
      email,
      role: "Admin",
      active: false,
      must_change_password: true,
      created_at: now,
      updated_at: now,
    });

    if (profileInsertError) {
      console.error("Supplier profile insert failed:", profileInsertError);

      const { error: rollbackError } =
        await supabaseAdmin.auth.admin.deleteUser(createdAuthUserId);

      if (rollbackError) {
        console.error("Auth rollback failed:", rollbackError);
      }

      createdAuthUserId = null;

      return response(
        {
          success: false,
          error: rollbackError
            ? "Supplier profile creation failed and Auth cleanup could not be confirmed. Contact Super Admin before retrying."
            : "Supplier profile creation failed. Auth account cleanup completed.",
          auth_cleanup_failed: Boolean(rollbackError),
          details: profileInsertError.message,
          code: profileInsertError.code,
        },
        500,
      );
    }

    const supplierUserId = `SU-${tenantId}-OWNER`;
    const { error: supplierUserInsertError } = await db.from("supplier_users").insert({
      id: supplierUserId,
      company_id: resolvedCompanyId,
      branch_id: null,
      auth_user_id: createdAuthUserId,
      full_name: adminName,
      phone,
      email,
      role: "supplier_owner",
      permissions: {
        customers: true,
        products: true,
        inventory: true,
        purchases: true,
        invoices: true,
        cancelInvoices: true,
        payments: true,
        reports: true,
        branches: true,
        staff: true,
      },
      is_active: true,
      must_change_password: true,
      created_at: now,
      updated_at: now,
    });

    if (supplierUserInsertError) {
      console.error("Supplier owner record insert failed:", supplierUserInsertError);
      const { error: profileRollbackError } = await db
        .from("profiles")
        .delete()
        .eq("id", createdAuthUserId)
        .eq("tenant_id", tenantId);
      const { error: authRollbackError } = await supabaseAdmin.auth.admin.deleteUser(createdAuthUserId);
      if (profileRollbackError) console.error("Supplier profile rollback failed:", profileRollbackError);
      if (authRollbackError) console.error("Auth rollback failed:", authRollbackError);
      createdAuthUserId = null;
      return response(
        {
          success: false,
          error: profileRollbackError || authRollbackError
            ? "Supplier owner record creation failed and rollback could not be confirmed. Contact Super Admin before retrying."
            : "Supplier owner record creation failed. Profile and Auth cleanup completed.",
          profile_cleanup_failed: Boolean(profileRollbackError),
          auth_cleanup_failed: Boolean(authRollbackError),
          details: supplierUserInsertError.message,
          code: supplierUserInsertError.code,
        },
        500,
      );
    }

    // -----------------------------------------------------------------------
    // 11. Return credentials once to authorized Super Admin
    // -----------------------------------------------------------------------

    return response({
      success: true,
      message: "Supplier Auth account created successfully.",
      credentials: {
        tenant_id: tenantId,
        client_id: clientId,
        company_id: resolvedCompanyId,
        shop_name: companyName,
        admin_name: adminName,
        email,
        internal_email: internalEmail,
        phone,
        profile_id: createdAuthUserId,
        active: false,
        activation_status: "pending_first_login",
        must_change_password: true,
        product_edition_id: "rsp_medibill_erp",
        business_type_id: "supplier_distributor",
        temp_password: temporaryPassword,
      },
      password_delivery: "Show once to authorized Super Admin.",
    });
  } catch (error) {
    console.error("[supplier-auth-provision] Unexpected error:", error);

    if (createdAuthUserId) {
      const { error: rollbackError } =
        await supabaseAdmin.auth.admin.deleteUser(createdAuthUserId);

      if (rollbackError) {
        console.error("Auth rollback failed:", rollbackError);
      }
    }

    return response(
      {
        success: false,
        error: "Unexpected Supplier provisioning error.",
      },
      500,
    );
  }
});
