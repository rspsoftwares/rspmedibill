// Supabase Edge Function: supplier-onboarding-invite
// Purpose:
//   Passwordless, token-based onboarding & activation lifecycle for RSP MediBill ERP Suppliers.
//   - Zero plaintext passwords or default passwords generated or exposed.
//   - Supports:
//     1. action: "invite" (Main Admin only) -> invites Auth user by email, links profile &
//        supplier_users, stores SHA-256 hashed 24h single-use activation token.
//     2. action: "verify_token" -> validates activation token state cleanly.
//     3. action: "send_mobile_otp" / "verify_mobile_otp" -> triggers/verifies Supabase Phone OTP.
//     4. action: "complete_activation" -> sets supplier's self-chosen strong password,
//        marks token consumed, and activates account for Mobile + Password login.
//     5. action: "request_reset" -> sends password reset email via Supabase Auth.

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.8";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

async function sha256Hex(raw: string): Promise<string> {
  const bytes = new TextEncoder().encode(raw);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function generateRawToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function validateStrongPassword(pwd: string): { valid: boolean; reason?: string } {
  if (!pwd || pwd.length < 8) return { valid: false, reason: "Password must be at least 8 characters." };
  if (!/[A-Z]/.test(pwd)) return { valid: false, reason: "Password must include an uppercase letter." };
  if (!/[a-z]/.test(pwd)) return { valid: false, reason: "Password must include a lowercase letter." };
  if (!/[0-9]/.test(pwd)) return { valid: false, reason: "Password must include a digit." };
  if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(pwd)) {
    return { valid: false, reason: "Password must include a special symbol." };
  }
  return { valid: true };
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ success: false, error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceKey) {
      throw new Error("Server environment missing Supabase credentials");
    }

    const supabaseAnon = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "").trim();

    if (action === "invite") {
      const authHeader = req.headers.get("Authorization") || req.headers.get("authorization") || "";
      const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
      if (!jwt) {
        return new Response(JSON.stringify({ success: false, error: "Main Admin authorization required." }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: { user: adminUser }, error: authErr } = await supabaseAnon.auth.getUser(jwt);
      if (authErr || !adminUser) {
        return new Response(JSON.stringify({ success: false, error: "Invalid administrator session." }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: adminRow } = await supabaseAdmin
        .from("portal_admin_users")
        .select("user_id, is_active")
        .eq("user_id", adminUser.id)
        .eq("is_active", true)
        .maybeSingle();

      if (!adminRow) {
        return new Response(JSON.stringify({ success: false, error: "Caller is not an active Main Admin." }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const clientId = String(body.client_id || "").trim();
      const tenantId = String(body.tenant_id || "").trim();
      const companyId = String(body.company_id || "").trim();
      const email = String(body.email || "").trim().toLowerCase();
      const mobile = String(body.mobile || "").replace(/[^0-9]/g, "").slice(-10);
      const companyName = String(body.company_name || "Supplier").trim();
      const ownerName = String(body.owner_name || "Owner").trim();
      const origin = String(body.app_origin || "").trim().replace(/\/$/, "");

      if (!clientId || !tenantId || !email || mobile.length !== 10) {
        return new Response(
          JSON.stringify({ success: false, error: "client_id, tenant_id, email, and 10-digit mobile are required." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const rawToken = generateRawToken();
      const tokenHash = await sha256Hex(rawToken);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const activationUrl = `${origin}/supplier/activate?token=${encodeURIComponent(rawToken)}`;

      // Create or invite Auth user WITHOUT generating any plaintext/shared password
      let authUserId: string | null = null;
      let emailDispatched = false;

      const { data: inviteData, error: inviteErr } = await supabaseAdmin.auth.admin.inviteUserByEmail(email, {
        redirectTo: activationUrl,
        data: {
          tenant_id: tenantId,
          company_id: companyId || null,
          phone: mobile,
          name: ownerName,
          role: "Admin",
          user_type: "shop_admin",
          product_edition_id: "rsp_medibill_erp",
          business_type_id: "supplier_distributor",
        },
      });

      if (!inviteErr && inviteData?.user) {
        authUserId = inviteData.user.id;
        emailDispatched = true;
      } else {
        // Check if Auth account already exists (without creating duplicate)
        let page = 1;
        while (page <= 20 && !authUserId) {
          const { data: listRes } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 100 });
          const users = listRes?.users || [];
          const found = users.find((u: any) => u.email?.toLowerCase() === email);
          if (found) {
            authUserId = found.id;
            break;
          }
          if (users.length < 100) break;
          page++;
        }

        if (!authUserId) {
          return new Response(
            JSON.stringify({
              success: false,
              error: inviteErr?.message || "Failed to initiate passwordless Auth invitation.",
            }),
            { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      }

      // Bind trusted app_metadata cleanly
      await supabaseAdmin.auth.admin.updateUserById(authUserId, {
        app_metadata: {
          role: "Admin",
          user_type: "shop_admin",
          tenant_id: tenantId,
          company_id: companyId || null,
          product_edition_id: "rsp_medibill_erp",
          business_type_id: "supplier_distributor",
          must_change_password: true,
        },
      });

      // Upsert public.profiles for Mobile + Password lookup via shop-user-login
      await supabaseAdmin.from("profiles").upsert({
        id: authUserId,
        tenant_id: tenantId,
        name: ownerName,
        phone: mobile,
        email,
        role: "Admin",
        active: true,
        must_change_password: true,
        updated_at: new Date().toISOString(),
      });

      if (companyId) {
        await supabaseAdmin
          .from("supplier_companies")
          .update({ activation_status: emailDispatched ? "invite_sent" : "pending_activation" })
          .eq("id", companyId);
      }

      await supabaseAdmin.from("supplier_activation_tokens").insert({
        client_id: clientId,
        tenant_id: tenantId,
        company_id: companyId || null,
        auth_user_id: authUserId,
        email,
        mobile,
        token_hash: tokenHash,
        purpose: "activation",
        expires_at: expiresAt,
      });

      return new Response(
        JSON.stringify({
          success: true,
          client_id: clientId,
          tenant_id: tenantId,
          company_id: companyId || null,
          activation_status: emailDispatched ? "invite_sent" : "pending_activation",
          email_dispatched: emailDispatched,
          activation_url: activationUrl,
          expires_at: expiresAt,
          company_name: companyName,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "verify_token") {
      const rawToken = String(body.token || "").trim();
      if (!rawToken) {
        return new Response(JSON.stringify({ valid: false, error: "Activation token missing." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const tokenHash = await sha256Hex(rawToken);
      const { data, error } = await supabaseAdmin.rpc("fn_verify_supplier_activation_token", {
        p_token_hash: tokenHash,
      });
      if (error) {
        return new Response(JSON.stringify({ valid: false, error: error.message }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(data), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "send_mobile_otp") {
      const rawToken = String(body.token || "").trim();
      const tokenHash = await sha256Hex(rawToken);
      const { data: tok } = await supabaseAdmin
        .from("supplier_activation_tokens")
        .select("*")
        .eq("token_hash", tokenHash)
        .is("used_at", null)
        .maybeSingle();

      if (!tok || new Date(tok.expires_at) < new Date()) {
        return new Response(JSON.stringify({ success: false, error: "Invalid or expired activation token." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { error: otpErr } = await supabaseAnon.auth.signInWithOtp({
        phone: `+91${tok.mobile}`,
      });

      if (otpErr) {
        return new Response(
          JSON.stringify({
            success: false,
            sms_configured: false,
            error: otpErr.message || "SMS OTP provider is not configured on Supabase Auth.",
          }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      return new Response(
        JSON.stringify({ success: true, sms_configured: true, message: "OTP sent to registered mobile." }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "verify_mobile_otp") {
      const rawToken = String(body.token || "").trim();
      const otpCode = String(body.otp || "").trim();
      const tokenHash = await sha256Hex(rawToken);

      const { data: tok } = await supabaseAdmin
        .from("supplier_activation_tokens")
        .select("*")
        .eq("token_hash", tokenHash)
        .is("used_at", null)
        .maybeSingle();

      if (!tok || new Date(tok.expires_at) < new Date()) {
        return new Response(JSON.stringify({ success: false, error: "Invalid or expired token." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { error: verErr } = await supabaseAnon.auth.verifyOtp({
        phone: `+91${tok.mobile}`,
        token: otpCode,
        type: "sms",
      });

      if (verErr) {
        return new Response(JSON.stringify({ success: false, error: verErr.message || "Invalid OTP." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const nowIso = new Date().toISOString();
      await supabaseAdmin
        .from("supplier_activation_tokens")
        .update({ mobile_otp_verified_at: nowIso })
        .eq("id", tok.id);

      if (tok.company_id) {
        await supabaseAdmin
          .from("supplier_companies")
          .update({ mobile_verified: true, mobile_verified_at: nowIso })
          .eq("id", tok.company_id);
      }

      return new Response(JSON.stringify({ success: true, mobile_verified: true }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "complete_activation") {
      const rawToken = String(body.token || "").trim();
      const newPassword = String(body.password || "");
      const check = validateStrongPassword(newPassword);
      if (!check.valid) {
        return new Response(JSON.stringify({ success: false, error: check.reason }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const tokenHash = await sha256Hex(rawToken);
      const { data: tok } = await supabaseAdmin
        .from("supplier_activation_tokens")
        .select("*")
        .eq("token_hash", tokenHash)
        .is("used_at", null)
        .maybeSingle();

      if (!tok || new Date(tok.expires_at) < new Date()) {
        return new Response(JSON.stringify({ success: false, error: "Invalid or expired activation link." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (!tok.auth_user_id) {
        return new Response(JSON.stringify({ success: false, error: "Missing linked Auth user." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { error: pwdErr } = await supabaseAdmin.auth.admin.updateUserById(tok.auth_user_id, {
        password: newPassword,
        email_confirm: true,
        app_metadata: {
          role: "Admin",
          user_type: "shop_admin",
          tenant_id: tok.tenant_id,
          company_id: tok.company_id,
          product_edition_id: "rsp_medibill_erp",
          business_type_id: "supplier_distributor",
          must_change_password: false,
        },
      });

      if (pwdErr) {
        return new Response(JSON.stringify({ success: false, error: pwdErr.message }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const nowIso = new Date().toISOString();
      await supabaseAdmin
        .from("supplier_activation_tokens")
        .update({ used_at: nowIso })
        .eq("id", tok.id);

      await supabaseAdmin
        .from("profiles")
        .update({ must_change_password: false, updated_at: nowIso })
        .eq("id", tok.auth_user_id);

      await supabaseAdmin
        .from("clients")
        .update({ activation_status: "active", updated_at: nowIso })
        .eq("id", tok.client_id);

      if (tok.company_id) {
        await supabaseAdmin
          .from("supplier_companies")
          .update({ activation_status: "active", updated_at: nowIso })
          .eq("id", tok.company_id);
      }

      return new Response(
        JSON.stringify({
          success: true,
          message: "Account activated! You can now sign in with your mobile number and password.",
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "request_reset") {
      const mobile = String(body.mobile || "").replace(/[^0-9]/g, "").slice(-10);
      const origin = String(body.app_origin || "").trim().replace(/\/$/, "");
      if (mobile.length !== 10) {
        return new Response(JSON.stringify({ success: false, error: "Valid 10-digit mobile number required." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: comp } = await supabaseAdmin
        .from("supplier_companies")
        .select("id, client_id, tenant_id, email, mobile")
        .eq("mobile", mobile)
        .maybeSingle();

      // Anti-enumeration neutral response if not found
      if (!comp || !comp.email) {
        return new Response(
          JSON.stringify({
            success: true,
            message: "If a registered supplier account matches that mobile number, a reset link has been sent to the registered email.",
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const rawToken = generateRawToken();
      const tokenHash = await sha256Hex(rawToken);
      const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
      const resetUrl = `${origin}/supplier/activate?token=${encodeURIComponent(rawToken)}`;

      const { data: prof } = await supabaseAdmin
        .from("profiles")
        .select("id")
        .eq("tenant_id", comp.tenant_id)
        .eq("role", "Admin")
        .maybeSingle();

      await supabaseAdmin.from("supplier_activation_tokens").insert({
        client_id: comp.client_id,
        tenant_id: comp.tenant_id,
        company_id: comp.id,
        auth_user_id: prof?.id || null,
        email: comp.email,
        mobile: comp.mobile,
        token_hash: tokenHash,
        purpose: "password_reset",
        expires_at: expiresAt,
      });

      await supabaseAnon.auth.resetPasswordForEmail(comp.email, { redirectTo: resetUrl });

      return new Response(
        JSON.stringify({
          success: true,
          message: "If a registered supplier account matches that mobile number, a reset link has been sent to the registered email.",
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(JSON.stringify({ success: false, error: "Unsupported action" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ success: false, error: err?.message || "Internal server error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
