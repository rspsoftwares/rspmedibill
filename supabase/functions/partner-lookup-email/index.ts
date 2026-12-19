// Supabase Edge Function: partner-lookup-email
// Purpose:
//   Secure server-side resolution of Partner ID (e.g., RP6802) or phone number
//   to the partner's registered email for Supabase Auth login.
//   1. Rate-limited to prevent brute-force identifier scanning.
//   2. Performs server-side lookup via service_role without exposing referral_partners to anon SELECT.
//   3. Validates partner active status before returning email.

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.8";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// In-memory sliding window rate limiter (per client IP)
// Max 15 requests per 60 seconds per IP
const ipRequests = new Map<string, number[]>();

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const windowMs = 60 * 1000;
  const maxRequests = 15;

  const timestamps = (ipRequests.get(ip) || []).filter((ts) => now - ts < windowMs);
  if (timestamps.length >= maxRequests) {
    return false;
  }
  timestamps.push(now);
  ipRequests.set(ip, timestamps);
  return true;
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

  try {
    // 1. Rate Limiting Check
    const clientIp =
      req.headers.get("cf-connecting-ip") ||
      req.headers.get("x-real-ip") ||
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "unknown-ip";

    if (!checkRateLimit(clientIp)) {
      return new Response(
        JSON.stringify({
          found: false,
          error: "Too many login attempts. Please wait a minute before trying again.",
        }),
        {
          status: 429,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    // 2. Parse & Validate Body
    const body = await req.json().catch(() => ({}));
    const rawIdentifier = (body.identifier || "").toString().trim();

    if (!rawIdentifier) {
      return new Response(
        JSON.stringify({ found: false, error: "Please enter your registered email, Partner ID, or phone number." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // If identifier is already an email address, return directly
    if (rawIdentifier.includes("@")) {
      return new Response(
        JSON.stringify({ found: true, email: rawIdentifier.toLowerCase() }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 3. Initialize Server-Side Admin Client
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

    if (!supabaseUrl || !supabaseServiceKey) {
      throw new Error("Server environment missing required credentials");
    }

    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const clean = rawIdentifier.trim();
    const digitsOnly = clean.replace(/[^0-9]/g, "");
    const normalizedPhone =
      digitsOnly.length === 12 && digitsOnly.startsWith("91")
        ? digitsOnly.slice(2)
        : digitsOnly.length === 11 && digitsOnly.startsWith("0")
        ? digitsOnly.slice(1)
        : digitsOnly.length === 10
        ? digitsOnly
        : "";

    // 4. Query referral_partners by ID, normalized phone, or email safely (no filter syntax injection)
    let partner: { id: string; email: string; status: string } | null = null;
    let dbErr: any = null;

    if (normalizedPhone) {
      const res = await supabaseAdmin
        .from("referral_partners")
        .select("id, email, status, phone")
        .or(`phone.eq.${normalizedPhone},phone.eq.+91${normalizedPhone},phone.eq.91${normalizedPhone}`)
        .limit(1)
        .maybeSingle();
      partner = res.data;
      dbErr = res.error;
    }

    if (!partner) {
      const res = await supabaseAdmin
        .from("referral_partners")
        .select("id, email, status")
        .ilike("id", clean)
        .limit(1)
        .maybeSingle();
      partner = res.data;
      dbErr = res.error;
    }

    if (dbErr || !partner) {
      return new Response(
        JSON.stringify({
          found: false,
          error: "No registered partner account found with these credentials.",
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 5. Enforce status restrictions on lookup
    if (partner.status === "suspended") {
      return new Response(
        JSON.stringify({
          found: false,
          error: `Your partner account (${partner.id}) is suspended. Please contact RSP Softwares administration.`,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (partner.status === "pending") {
      return new Response(
        JSON.stringify({
          found: false,
          error: `Your partner account (${partner.id}) is pending administrator verification.`,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (partner.status !== "active") {
      return new Response(
        JSON.stringify({
          found: false,
          error: `Partner account is not active (Status: ${partner.status}).`,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({
        found: true,
        email: partner.email,
        partner_id: partner.id,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({ found: false, error: err.message || "An error occurred during lookup." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});

