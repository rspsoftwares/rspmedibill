
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.8";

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

export function validatePasswordStrength(
  password: string,
): { valid: boolean; reason?: string } {
  if (!password || typeof password !== "string") {
    return { valid: false, reason: "Password is required." };
  }

  if (password.length < 12) {
    return {
      valid: false,
      reason: "Password must be at least 12 characters long.",
    };
  }

  if (!/[A-Z]/.test(password)) {
    return {
      valid: false,
      reason: "Password must contain an uppercase letter.",
    };
  }

  if (!/[a-z]/.test(password)) {
    return {
      valid: false,
      reason: "Password must contain a lowercase letter.",
    };
  }

  if (!/[0-9]/.test(password)) {
    return {
      valid: false,
      reason: "Password must contain a number.",
    };
  }

  if (!/[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(password)) {
    return {
      valid: false,
      reason: "Password must contain a special character.",
    };
  }

  return { valid: true };
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return response(
      { success: false, error: "Method not allowed." },
      405,
    );
  }

  try {
    // -----------------------------------------------------------------------
    // 1. Initialize Supabase clients
    // -----------------------------------------------------------------------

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

    // -----------------------------------------------------------------------
    // 2. Verify authenticated caller
    // -----------------------------------------------------------------------

    const authorization = req.headers.get("Authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return response(
        { success: false, error: "Authorization token required." },
        401,
      );
    }

    const token = authorization.slice(7).trim();

    const {
      data: { user: verifiedUser },
      error: tokenError,
    } = await supabaseAuth.auth.getUser(token);

    if (tokenError || !verifiedUser) {
      return response(
        { success: false, error: "Invalid or expired session." },
        401,
      );
    }

    // -----------------------------------------------------------------------
    // 3. Identify account type using trusted app_metadata
    // -----------------------------------------------------------------------

    const metadata = verifiedUser.app_metadata || {};
    const userType = String(metadata.user_type || "");
    const tenantId = String(metadata.tenant_id || "").trim();

    const isSupplier = userType === "supplier_admin";

    const isRetailerStaff =
      ["shop_admin", "shop_employee"].includes(userType) &&
      ["Admin", "Manager", "Pharmacist", "Cashier"].includes(
        String(metadata.role || ""),
      );

    if (!tenantId || (!isSupplier && !isRetailerStaff)) {
      return response(
        { success: false, error: "Unauthorized account type." },
        403,
      );
    }

    if (metadata.must_change_password !== true) {
      return response(
        {
          success: false,
          error: "Password change is not required for this account.",
        },
        400,
      );
    }

    // -----------------------------------------------------------------------
    // 4. Verify exact profile in public.profiles
    // -----------------------------------------------------------------------

    const { data: profile, error: profileError } = await db
      .from("profiles")
      .select("id, tenant_id, role, active, must_change_password")
      .eq("id", verifiedUser.id)
      .eq("tenant_id", tenantId)
      .maybeSingle();

    if (profileError) {
      console.error("Profile verification failed:", profileError);
      return response(
        { success: false, error: "Unable to verify account profile." },
        500,
      );
    }

    if (!profile) {
      return response(
        { success: false, error: "Account profile not found." },
        404,
      );
    }

    if (profile.role !== "Admin") {
      return response(
        { success: false, error: "Only Admin accounts can use this flow." },
        403,
      );
    }

    if (profile.must_change_password !== true) {
      return response(
        { success: false, error: "Password change is not pending." },
        400,
      );
    }

    // -----------------------------------------------------------------------
    // 5. Additional Supplier validation
    // -----------------------------------------------------------------------

    if (isSupplier) {
      if (
        metadata.business_type !== "supplier_distributor" ||
        metadata.product_edition !== "rsp_medibill_erp"
      ) {
        return response(
          { success: false, error: "Invalid Supplier ERP account metadata." },
          403,
        );
      }

      const { data: tenant, error: tenantError } = await db
        .from("tenants")
        .select("id, type, active, app_access")
        .eq("id", tenantId)
        .maybeSingle();

      if (tenantError) {
        console.error("Supplier tenant verification failed:", tenantError);
        return response(
          { success: false, error: "Unable to verify Supplier tenant." },
          500,
        );
      }

      if (
        !tenant ||
        tenant.type !== "Supplier" ||
        tenant.active !== true ||
        !tenant.app_access?.includes("supplier_erp")
      ) {
        return response(
          { success: false, error: "Supplier tenant is not available." },
          403,
        );
      }

      const [supplierClientResult, supplierCompanyResult] = await Promise.all([
        db
        .from("clients")
        .select("id, business_type, account_status, demo_expiry_date")
        .eq("id", String(metadata.client_id || ""))
        .eq("business_type", "supplier_distributor")
        .maybeSingle(),
        db
          .from("supplier_companies")
          .select("id, tenant_id, client_id, status")
          .eq("id", String(metadata.company_id || ""))
          .eq("tenant_id", tenantId)
          .eq("client_id", String(metadata.client_id || ""))
          .maybeSingle(),
      ]);

      const supplierClient = supplierClientResult.data;
      const supplierCompany = supplierCompanyResult.data;
      const clientError = supplierClientResult.error || supplierCompanyResult.error;
      if (clientError) {
        console.error("Supplier mapping validation failed:", clientError);
        return response(
          { success: false, error: "Unable to verify Supplier mapping." },
          500,
        );
      }

      const clientIsProvisionable = supplierClient &&
        (supplierClient.account_status === "active" || supplierClient.account_status === "demo");
      const demoNotExpired = supplierClient?.account_status !== "demo" || Boolean(
        supplierClient.demo_expiry_date && Date.parse(supplierClient.demo_expiry_date) > Date.now()
      );
      const companyStatusValid = supplierClient?.account_status === "demo"
        ? ["demo", "trial"].includes(supplierCompany?.status)
        : ["active", "trial"].includes(supplierCompany?.status);

      if (!clientIsProvisionable || !demoNotExpired || !companyStatusValid || supplierCompany?.tenant_id !== tenantId) {
        return response(
          { success: false, error: "Pending active Supplier mapping not found." },
          403,
        );
      }
    }

    // -----------------------------------------------------------------------
    // 6. Parse and validate new password
    // -----------------------------------------------------------------------

    const body = await req.json().catch(() => ({}));
    const newPassword = String(body.new_password || "");

    const validation = validatePasswordStrength(newPassword);

    if (!validation.valid) {
      return response(
        { success: false, error: validation.reason },
        400,
      );
    }

    // -----------------------------------------------------------------------
    // 7. Update Auth password
    //
    // Keep must_change_password true until database activation succeeds.
    // -----------------------------------------------------------------------

    const { data: updatedAuth, error: updateError } =
      await supabaseAdmin.auth.admin.updateUserById(
        verifiedUser.id,
        { password: newPassword },
      );

    if (updateError || !updatedAuth.user) {
      console.error("Password update failed:", updateError);

      return response(
        {
          success: false,
          error: updateError?.message || "Password update failed.",
        },
        500,
      );
    }

    // -----------------------------------------------------------------------
    // 8. Supplier-only first-login activation
    // -----------------------------------------------------------------------

    if (isSupplier) {
      const { data: activationResult, error: activationError } =
        await supabaseAdmin.rpc("fn_complete_first_login_activation", {
          p_tenant_id: tenantId,
          p_auth_user_id: verifiedUser.id,
          p_client_id: String(metadata.client_id || ""),
        });

      if (activationError || activationResult?.success !== true) {
        console.error("Supplier activation failed:", activationError);

        // Password has changed, but activation has not completed.
        // Keep must_change_password true so the session can retry this step.
        return response(
          {
            success: false,
            error:
              activationError?.message ||
              activationResult?.error ||
              "Password changed, but Supplier activation failed. Contact Super Admin.",
            password_changed: true,
            activation_completed: false,
          },
          500,
        );
      }
    } else {
      // ---------------------------------------------------------------------
      // 9. Existing Retailer path
      //
      // No Supplier RPC and no tenant/client activation.
      // ---------------------------------------------------------------------

      const { error: profileUpdateError } = await db
        .from("profiles")
        .update({
          must_change_password: false,
          updated_at: new Date().toISOString(),
        })
        .eq("id", verifiedUser.id)
        .eq("tenant_id", tenantId);

      if (profileUpdateError) {
        console.error("Retailer profile update failed:", profileUpdateError);

        return response(
          {
            success: false,
            error: "Password changed, but profile update failed.",
            password_changed: true,
          },
          500,
        );
      }
    }

    // -----------------------------------------------------------------------
    // 10. Clear trusted Auth metadata only after database success
    // -----------------------------------------------------------------------

    const { error: metadataUpdateError } =
      await supabaseAdmin.auth.admin.updateUserById(
        verifiedUser.id,
        {
          app_metadata: {
            ...metadata,
            must_change_password: false,
            password_updated_at: new Date().toISOString(),
          },
        },
      );

    if (metadataUpdateError) {
      console.error("Auth metadata update failed:", metadataUpdateError);

      return response(
        {
          success: false,
          error: "Password changed, but account metadata update failed.",
          password_changed: true,
        },
        500,
      );
    }

    // -----------------------------------------------------------------------
    // 11. Success
    // -----------------------------------------------------------------------

    return response({
      success: true,
      message: isSupplier
        ? "Supplier password changed and first-login activation completed."
        : "Password changed successfully.",
      account_type: isSupplier ? "supplier_admin" : "retailer",
      tenant_id: tenantId,
      activation_completed: isSupplier,
      must_change_password: false,
    });
  } catch (error) {
    console.error("[shop-admin-change-password]", error);

    return response(
      {
        success: false,
        error: "Unexpected password change error.",
      },
      500,
    );
  }
});
