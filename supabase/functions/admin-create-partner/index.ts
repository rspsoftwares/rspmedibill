// Supabase Edge Function: admin-create-partner
// Purpose:
//   Secure server-side Referral Partner onboarding and Auth linking by Main Admin.
//   1. Validates caller session against public.portal_admin_users (is_active = true).
//   2. Handles existing partner records with NULL auth_user_id (e.g. RP6802 Pavan):
//      - Finds existing Auth user by email.
//      - If one exists, links its UUID to the existing partner record.
//      - If none exists, creates an Auth account and links its UUID.
//      - Never creates duplicate partner records.
//   3. For new partners:
//      - Uses Supabase Admin Auth API (service_role) to create/invite auth user.
//      - Never uses UUID as password.
//      - Generates partner ID RP1001, RP1002, etc. via sequence fn_generate_partner_id().
//      - Inserts referral_partners record with auth_user_id linked.
//   4. Compensated: If database insert fails, deletes newly created Auth user.
//   5. Handles duplicate Gmail and phone with clear descriptive errors.

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.8";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/**
 * Generates a cryptographically secure, high-entropy temporary password.
 */
function generateSecureTempPassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  const special = "!@#$%&*";
  const all = upper + lower + digits + special;

  const array = new Uint8Array(10);
  crypto.getRandomValues(array);

  let rand = "";
  for (let i = 0; i < 8; i++) {
    rand += all[array[i] % all.length];
  }
  return `Rsp#${rand}!26`;
}

interface CreatePartnerRequestBody {
  partner_id?: string;
  name: string;
  email: string;
  phone: string;
  working_locations?: string[];
  commission_plan?: string;
  custom_bonus_amount?: number;
  initial_password?: string;
  send_invite?: boolean;
}

async function findPartnerAuthUserByEmail(supabaseAdmin: any, targetEmail: string): Promise<any | null> {
  const clean = targetEmail.trim().toLowerCase();
  let page = 1;
  const perPage = 100;
  const maxPages = 50;
  while (page <= maxPages) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
    if (error) {
      throw new Error(`Failed to query Auth users: ${error.message}`);
    }
    const users = data?.users || [];
    const matched = users.find((u: any) => u.email?.toLowerCase() === clean);
    if (matched) return matched;
    if (users.length < perPage) return null;
    page++;
  }
  return null;
}

serve(async (req: Request) => {
  // 1. Handle CORS Preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    // 2. Initialize Supabase Clients
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

    if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceKey) {
      throw new Error("Server environment missing SUPABASE_URL, SUPABASE_ANON_KEY, or SUPABASE_SERVICE_ROLE_KEY");
    }

    // Anon-key client specifically for verifying caller's Supabase JWT via auth.getUser(token)
    const supabaseAnon = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    // Service-role client for privileged database and admin auth operations
    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    // 3. Authenticate and Authorize Caller
    const authHeader = req.headers.get("Authorization") || req.headers.get("authorization");
    if (!authHeader) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Missing Authorization header. Main Admin authentication required.",
          diagnostic: "MISSING_AUTH_HEADER",
        }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Bearer token missing from Authorization header.",
          diagnostic: "EMPTY_TOKEN",
        }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Validate token using auth.getUser(token) with anon-key Supabase client
    const { data: { user: verifiedUser }, error: tokenError } = await supabaseAnon.auth.getUser(token);

    if (tokenError || !verifiedUser) {
      return new Response(
        JSON.stringify({
          success: false,
          error: `Invalid or expired administrator token: ${tokenError?.message || "Token verification returned no user."}`,
          diagnostic: "INVALID_TOKEN",
        }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Use verified user UUID to query portal_admin_users using service-role client
    const { data: adminRecord, error: adminErr } = await supabaseAdmin
      .from("portal_admin_users")
      .select("user_id, admin_name, is_active")
      .eq("user_id", verifiedUser.id)
      .maybeSingle();

    if (adminErr) {
      return new Response(
        JSON.stringify({
          success: false,
          error: `Database error verifying administrator: ${adminErr.message}`,
          diagnostic: "ADMIN_QUERY_ERROR",
        }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!adminRecord) {
      return new Response(
        JSON.stringify({
          success: false,
          error: `Access denied: User ${verifiedUser.email || verifiedUser.id} is not registered in portal_admin_users.`,
          diagnostic: "MISSING_ADMIN_RECORD",
        }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!adminRecord.is_active) {
      return new Response(
        JSON.stringify({
          success: false,
          error: `Access denied: Administrator account ${adminRecord.admin_name || verifiedUser.email} is inactive.`,
          diagnostic: "INACTIVE_ADMIN",
        }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 4. Parse & Validate Payload
    const body: CreatePartnerRequestBody = await req.json();
    const cleanName = (body.name || "").trim();
    const cleanEmail = (body.email || "").trim().toLowerCase();
    const cleanPhone = (body.phone || "").replace(/\s+/g, "");
    const requestedPartnerId = (body.partner_id || "").trim();
    const workingLocations = Array.isArray(body.working_locations) && body.working_locations.length > 0
      ? body.working_locations
      : ["Hindupur", "Bengaluru"];
    const commissionPlan = body.commission_plan || "standard";
    const customBonus = typeof body.custom_bonus_amount === "number" ? body.custom_bonus_amount : null;
    let initialPassword = (body.initial_password || "").trim();

    if (!cleanEmail || !cleanEmail.includes("@")) {
      return new Response(JSON.stringify({ error: "A valid email address is required." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!cleanName && !requestedPartnerId) {
      return new Response(JSON.stringify({ error: "Partner name is required." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // 5. Check referral_partners for matching existing records
    const searchFilters: string[] = [];
    if (requestedPartnerId) searchFilters.push(`id.eq.${requestedPartnerId}`);
    if (cleanEmail) searchFilters.push(`email.ilike.${cleanEmail}`);
    if (cleanPhone) searchFilters.push(`phone.eq.${cleanPhone}`);

    let partnerQuery = supabaseAdmin.from("referral_partners").select("*");
    if (searchFilters.length > 0) {
      partnerQuery = partnerQuery.or(searchFilters.join(","));
    }

    const { data: existingPartners, error: matchErr } = await partnerQuery;
    if (matchErr) {
      throw new Error(`Database query error: ${matchErr.message}`);
    }

    const existingPartner = (existingPartners || []).find(
      (p) =>
        (requestedPartnerId && p.id === requestedPartnerId) ||
        (p.email && p.email.toLowerCase().replace(/\s+/g, "") === cleanEmail) ||
        (cleanPhone && p.phone && p.phone.replace(/\s+/g, "") === cleanPhone)
    );

    // 6. Handle Existing Partner Record (Special focus on NULL auth_user_id like RP6802)
    if (existingPartner) {
      // CASE 6A: Partner already exists AND already has an auth_user_id linked
      if (existingPartner.auth_user_id) {
        // If the request was specifically for this partner to update password
        if (requestedPartnerId === existingPartner.id || (initialPassword && existingPartner.email.toLowerCase() === cleanEmail)) {
          if (!initialPassword) {
            initialPassword = generateSecureTempPassword();
          }
          const tempCreatedAt = new Date().toISOString();
          const tempExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

          await supabaseAdmin.auth.admin.updateUserById(existingPartner.auth_user_id, {
            password: initialPassword,
            user_metadata: {
              name: cleanName || existingPartner.name,
              role: "partner",
              must_change_password: true,
              password_setup_status: "pending",
              temp_password_created_at: tempCreatedAt,
              temp_password_expires_at: tempExpiresAt,
            },
          });

          return new Response(
            JSON.stringify({
              success: true,
              partner: existingPartner,
              partner_id: existingPartner.id,
              auth_user_id: existingPartner.auth_user_id,
              temp_password: initialPassword,
              message: `Generated new temporary credentials for ${existingPartner.name} (${existingPartner.id}). Mandatory password setup required within 24 hours.`,
            }),
            { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        // Otherwise, this is an attempted duplicate creation for a partner that is already fully provisioned
        return new Response(
          JSON.stringify({
            error: `Partner with email ${cleanEmail} already has an active Auth account (${existingPartner.id} - ${existingPartner.name}).`,
          }),
          { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // CASE 6B: Partner exists in referral_partners but auth_user_id is NULL!
      // (Exact case of Pavan RP6802!)
      // Find an existing Auth user by email, or create one, and link its UUID. Never create duplicate partner records!
      let authUser = await findPartnerAuthUserByEmail(supabaseAdmin, cleanEmail);
      let isNewAuth = false;
      let inviteLink: string | undefined;

      const tempCreatedAt = new Date().toISOString();
      const tempExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

      if (!initialPassword) {
        initialPassword = generateSecureTempPassword();
      }

      if (authUser) {
        // Auth user already exists! Update with temporary password and lifecycle metadata
        await supabaseAdmin.auth.admin.updateUserById(authUser.id, {
          password: initialPassword,
          user_metadata: {
            name: cleanName || existingPartner.name,
            role: "partner",
            must_change_password: true,
            password_setup_status: "pending",
            temp_password_created_at: tempCreatedAt,
            temp_password_expires_at: tempExpiresAt,
          },
        });
      } else {
        // No Auth user exists in auth.users. Create one now using Supabase Admin Auth API!
        isNewAuth = true;
        const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
          email: cleanEmail,
          password: initialPassword,
          email_confirm: true,
          user_metadata: {
            name: cleanName || existingPartner.name,
            role: "partner",
            must_change_password: true,
            password_setup_status: "pending",
            temp_password_created_at: tempCreatedAt,
            temp_password_expires_at: tempExpiresAt,
          },
        });

        if (createErr || !created.user) {
          throw new Error(`Failed to create Auth account for ${cleanEmail}: ${createErr?.message}`);
        }
        authUser = created.user;
      }

      // Generate invitation / password-reset link for convenience
      try {
        const { data: linkData } = await supabaseAdmin.auth.admin.generateLink({
          type: "recovery",
          email: cleanEmail,
        });
        if (linkData?.properties?.action_link) {
          inviteLink = linkData.properties.action_link;
        }
      } catch (err) {
        console.warn("Could not generate recovery link:", err);
      }

      // Link the Auth UUID into referral_partners.auth_user_id
      const { data: updatedPartner, error: updateErr } = await supabaseAdmin
        .from("referral_partners")
        .update({
          auth_user_id: authUser.id,
          name: cleanName || existingPartner.name,
          email: cleanEmail,
          phone: cleanPhone || existingPartner.phone,
          working_locations: body.working_locations?.length ? body.working_locations : existingPartner.working_locations,
          commission_plan: body.commission_plan || existingPartner.commission_plan || "standard",
          custom_bonus_amount: typeof body.custom_bonus_amount === "number" ? body.custom_bonus_amount : existingPartner.custom_bonus_amount,
          status: existingPartner.status || "active",
          updated_at: new Date().toISOString(),
        })
        .eq("id", existingPartner.id)
        .select()
        .single();

      if (updateErr || !updatedPartner) {
        if (isNewAuth) {
          await supabaseAdmin.auth.admin.deleteUser(authUser.id).catch(() => { });
        }
        throw new Error(`Failed to update referral_partners with auth_user_id: ${updateErr?.message}`);
      }

      // Audit log
      await supabaseAdmin.from("portal_audit_logs").insert({
        id: `AUDIT-${Date.now()}`,
        actor_name: adminRecord.admin_name || "Main Admin",
        actor_role: "superadmin",
        action: "LINK_PARTNER_AUTH_USER",
        entity_type: "partner",
        entity_id: existingPartner.id,
        new_value: {
          id: existingPartner.id,
          name: updatedPartner.name,
          email: cleanEmail,
          auth_user_id: authUser.id,
        },
        created_at: new Date().toISOString(),
      });

      return new Response(
        JSON.stringify({
          success: true,
          partner: updatedPartner,
          partner_id: existingPartner.id,
          auth_user_id: authUser.id,
          temp_password: initialPassword || undefined,
          invite_link: inviteLink,
          message: `Linked existing partner ${existingPartner.name} (${existingPartner.id}) to Supabase Auth account (${cleanEmail}).`,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 7. BRAND NEW PARTNER (No existing record in referral_partners)
    if (!/^\d{10}$/.test(cleanPhone)) {
      return new Response(JSON.stringify({ error: "A valid 10-digit mobile number is required." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Check if an Auth user already exists in auth.users for cleanEmail (paginated cleanly)
    const existingAuthUser = await findPartnerAuthUserByEmail(supabaseAdmin, cleanEmail);
    let authUserId: string;
    let isNewAuthUser = false;
    let inviteLink: string | undefined;

    if (existingAuthUser) {
      // Check if this Auth user is already linked to another partner
      const { data: partnerWithAuth } = await supabaseAdmin
        .from("referral_partners")
        .select("id, name")
        .eq("auth_user_id", existingAuthUser.id)
        .maybeSingle();

      if (partnerWithAuth) {
        return new Response(
          JSON.stringify({
            error: `This email's Auth account is already linked to Partner ${partnerWithAuth.id} (${partnerWithAuth.name}).`,
          }),
          { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const tempCreatedAt = new Date().toISOString();
      const tempExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

      authUserId = existingAuthUser.id;
      if (!initialPassword) {
        initialPassword = generateSecureTempPassword();
      }
      await supabaseAdmin.auth.admin.updateUserById(authUserId, {
        password: initialPassword,
        user_metadata: {
          name: cleanName,
          role: "partner",
          must_change_password: true,
          password_setup_status: "pending",
          temp_password_created_at: tempCreatedAt,
          temp_password_expires_at: tempExpiresAt,
        },
      });
    } else {
      // Create new Auth user securely using Supabase Admin Auth API
      isNewAuthUser = true;
      if (!initialPassword) {
        initialPassword = generateSecureTempPassword();
      }

      const tempCreatedAt = new Date().toISOString();
      const tempExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

      const { data: createdUser, error: createErr } = await supabaseAdmin.auth.admin.createUser({
        email: cleanEmail,
        password: initialPassword,
        email_confirm: true,
        user_metadata: {
          name: cleanName,
          role: "partner",
          must_change_password: true,
          password_setup_status: "pending",
          temp_password_created_at: tempCreatedAt,
          temp_password_expires_at: tempExpiresAt,
        },
      });

      if (createErr || !createdUser.user) {
        throw new Error(`Failed to create Supabase Auth account: ${createErr?.message}`);
      }
      authUserId = createdUser.user.id;
    }

    // Generate invitation link
    try {
      const { data: linkData } = await supabaseAdmin.auth.admin.generateLink({
        type: "recovery",
        email: cleanEmail,
      });
      if (linkData?.properties?.action_link) {
        inviteLink = linkData.properties.action_link;
      }
    } catch (err) {
      console.warn("Could not generate recovery link:", err);
    }

    // Generate Sequence Partner ID via database sequence
    let partnerId = `RP${Date.now().toString().slice(-4)}`;
    try {
      const { data: nextId, error: rpcErr } = await supabaseAdmin.rpc("fn_generate_partner_id");
      if (!rpcErr && nextId) {
        partnerId = nextId;
      }
    } catch (err) {
      console.warn("fn_generate_partner_id call fallback:", err);
    }

    // Insert into public.referral_partners with auth_user_id populated
    const now = new Date().toISOString();
    const partnerPayload = {
      id: partnerId,
      auth_user_id: authUserId,
      name: cleanName,
      email: cleanEmail,
      phone: cleanPhone,
      status: "active",
      working_locations: workingLocations,
      commission_plan: commissionPlan,
      custom_bonus_amount: customBonus,
      terms_accepted_version: "v1.0",
      terms_accepted_at: now,
      created_at: now,
      updated_at: now,
    };

    const { data: insertedPartner, error: insertErr } = await supabaseAdmin
      .from("referral_partners")
      .insert(partnerPayload)
      .select()
      .single();

    if (insertErr || !insertedPartner) {
      // COMPENSATION: Delete newly created Auth account to prevent orphaned state
      if (isNewAuthUser) {
        try {
          await supabaseAdmin.auth.admin.deleteUser(authUserId);
          console.log(`Compensated: Deleted newly created auth user ${authUserId} after DB insert failure.`);
        } catch (delErr) {
          console.error("Failed to delete auth user during compensation:", delErr);
        }
      }
      throw new Error(`Database error saving partner: ${insertErr?.message}`);
    }

    // Audit Log & Notifications
    await supabaseAdmin.from("portal_audit_logs").insert({
      id: `AUDIT-${Date.now()}`,
      actor_name: adminRecord.admin_name || "Main Admin",
      actor_role: "superadmin",
      action: "ONBOARD_REFERRAL_PARTNER",
      entity_type: "partner",
      entity_id: partnerId,
      new_value: {
        id: partnerId,
        auth_user_id: authUserId,
        name: cleanName,
        email: cleanEmail,
        phone: cleanPhone,
      },
      created_at: now,
    });

    await supabaseAdmin.from("portal_notifications").insert({
      id: `NOTIF-${Date.now()}`,
      recipient_role: "admin",
      recipient_id: null,
      title: "New Partner Onboarded",
      message: `${cleanName} was onboarded as Partner ${partnerId} (${cleanEmail}).`,
      link: "/superadmin?tab=partners",
      is_read: false,
      type: "success",
      created_at: now,
    });

    return new Response(
      JSON.stringify({
        success: true,
        partner: insertedPartner,
        partner_id: partnerId,
        auth_user_id: authUserId,
        temp_password: initialPassword,
        invite_link: inviteLink,
        message: `Partner ${cleanName} (${partnerId}) onboarded and Auth account linked successfully.`,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error: any) {
    console.error("[admin-create-partner] Error:", error);
    return new Response(
      JSON.stringify({
        success: false,
        error: error.message || "An unexpected error occurred during partner creation.",
      }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
