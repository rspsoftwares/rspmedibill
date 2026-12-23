// ── RSP MediBill: Shop Admin Authentication Client Service ──────────────────
//
// Client library for invoking Supabase Edge Functions:
//   1. shop-admin-provision       (Super Admin only)
//   2. shop-admin-login           (Shop Admin Phone + Password login)
//   3. shop-admin-change-password (First-login mandatory password change)
//
// Does NOT modify or replace legacy login in src/lib/auth.ts.
// Does NOT expose service_role or server credentials.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from "@/lib/supabase";
import { sb_shopUserLogin } from "@/lib/employee-auth-supabase";

async function extractEdgeFunctionError(error: any, fallback: string): Promise<string> {
  try {
    if (error?.context && typeof error.context.json === "function") {
      const body = await error.context.json().catch(() => null);
      if (body?.error && typeof body.error === "string") {
        return body.error;
      }
    }
  } catch {
    // ignore context parsing failure
  }
  return error?.message || fallback;
}

export interface ProvisionShopAdminResult {
  success: boolean;
  credentials?: {
    tenant_id: string;
    shop_name: string;
    admin_name: string;
    phone: string;
    internal_email: string;
    temp_password: string;
    must_change_password: boolean;
    product_edition_id?: string;
    business_type_id?: string;
  };
  error?: string;
  message?: string;
}

export interface ShopAdminSession {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  token_type: string;
  user: {
    id: string;
    phone: string;
    tenant_id: string;
    store_name: string;
    admin_name: string;
    role: string;
    must_change_password: boolean;
    business_type_id?: string;
    product_edition_id?: string;
    company_id?: string;
  };
}

export interface ShopAdminLoginResult {
  success: boolean;
  session?: ShopAdminSession;
  error?: string;
}

export interface ChangePasswordResult {
  success: boolean;
  message?: string;
  error?: string;
  session?: ShopAdminSession;
}

export interface ShopSupabaseSessionStatus {
  ok: boolean;
  hasSession: boolean;
  uid: string | null;
  tenantId: string | null;
  error: string | null;
}

function readStoredShopAuthUser(): { authUid?: string; tenantId?: string } | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem("rsp_auth_user") ?? sessionStorage.getItem("rsp_auth_user");
    return raw ? (JSON.parse(raw) as { authUid?: string; tenantId?: string }) : null;
  } catch {
    return null;
  }
}

/**
 * Ensures the browser Supabase client holds an active, unexpired, tenant-matched
 * Shop Admin JWT when the shop session was authenticated via Supabase Auth.
 * Legacy non-Supabase-Auth local/employee sessions (with no authUid and no active JWT)
 * remain allowed so existing unmigrated shops are unaffected.
 */
export async function ensureShopSupabaseSession(
  expectedTenantId?: string
): Promise<ShopSupabaseSessionStatus> {
  const cleanExpectedTenant = expectedTenantId?.trim() || "";
  const storedUser = readStoredShopAuthUser();
  const expectsSupabaseAuth = Boolean(storedUser?.authUid);

  try {
    const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
    if (sessionErr) {
      return {
        ok: false,
        hasSession: false,
        uid: null,
        tenantId: null,
        error: sessionErr.message || "Failed to read Shop Admin authentication session.",
      };
    }

    let session = sessionData?.session ?? null;

    // Refresh if missing (when authUid expected) or expiring within 60s
    const expiresAtMs = session?.expires_at ? session.expires_at * 1000 : 0;
    const isNearExpiry = Boolean(session && expiresAtMs > 0 && expiresAtMs <= Date.now() + 60_000);

    if ((!session && expectsSupabaseAuth) || isNearExpiry) {
      const { data: refreshedData, error: refreshErr } = await supabase.auth.refreshSession();
      if (!refreshErr && refreshedData?.session) {
        session = refreshedData.session;
      } else if (isNearExpiry && refreshErr) {
        return {
          ok: false,
          hasSession: false,
          uid: null,
          tenantId: null,
          error: "Shop Admin authentication session expired. Please log in again.",
        };
      }
    }

    if (!session) {
      if (expectsSupabaseAuth) {
        return {
          ok: false,
          hasSession: false,
          uid: null,
          tenantId: null,
          error: "Shop Admin authentication session expired. Please log in again.",
        };
      }
      return {
        ok: true,
        hasSession: false,
        uid: null,
        tenantId: cleanExpectedTenant || null,
        error: null,
      };
    }

    if (storedUser?.authUid && session.user?.id && session.user.id !== storedUser.authUid) {
      return {
        ok: false,
        hasSession: false,
        uid: session.user.id,
        tenantId: null,
        error: "Authenticated user mismatch. Please log out and log in again.",
      };
    }

    const jwtTenantId =
      typeof session.user?.app_metadata?.tenant_id === "string"
        ? session.user.app_metadata.tenant_id.trim()
        : "";

    if (cleanExpectedTenant && jwtTenantId && jwtTenantId !== cleanExpectedTenant) {
      return {
        ok: false,
        hasSession: true,
        uid: session.user?.id ?? null,
        tenantId: jwtTenantId,
        error: `Tenant session mismatch (session: ${jwtTenantId}, target: ${cleanExpectedTenant}). Please log in again.`,
      };
    }

    return {
      ok: true,
      hasSession: true,
      uid: session.user?.id ?? null,
      tenantId: jwtTenantId || cleanExpectedTenant || null,
      error: null,
    };
  } catch (err: any) {
    return {
      ok: false,
      hasSession: false,
      uid: null,
      tenantId: null,
      error: err?.message || "Failed to verify Shop Admin authentication session.",
    };
  }
}

/**
 * Super Admin workflow to provision Supabase Auth credentials for an approved tenant.
 * Requires an active Main Admin session in Supabase Auth.
 * Accepts either tenantId string or extended provisioning payload.
 */
export async function sb_provisionShopAdmin(
  target:
    | string
    | {
        action?: "provision" | "reset_password" | "register_and_provision";
        tenant_id: string;
        shop_name?: string;
        phone?: string;
        admin_name?: string;
        temporary_password?: string;
        business_type_id?: string;
        product_edition_id?: string;
        company_id?: string;
      }
): Promise<ProvisionShopAdminResult> {
  try {
    const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
    const token = sessionData?.session?.access_token;

    if (sessionErr || !token) {
      return {
        success: false,
        error: "Super Admin session not found. Please sign in as Main Admin first.",
      };
    }

    const payload = typeof target === "string" ? { tenant_id: target } : target;

    const { data, error } = await supabase.functions.invoke("shop-admin-provision", {
      body: payload,
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (error) {
      const realError = await extractEdgeFunctionError(error, "Failed to provision Shop Admin account.");
      return {
        success: false,
        error: realError,
      };
    }

    return data as ProvisionShopAdminResult;
  } catch (err: any) {
    return {
      success: false,
      error: err.message || "Network error while provisioning Shop Admin.",
    };
  }
}

/**
 * Super Admin workflow to reset a Shop Admin password and enforce first-login change.
 */
export async function sb_adminResetShopAdminPassword(
  tenantId: string,
  newTemporaryPassword?: string
): Promise<ProvisionShopAdminResult> {
  try {
    const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
    const token = sessionData?.session?.access_token;

    if (sessionErr || !token) {
      return {
        success: false,
        error: "Super Admin session not found. Please sign in as Main Admin first.",
      };
    }

    const { data, error } = await supabase.functions.invoke("shop-admin-provision", {
      body: {
        tenant_id: tenantId,
        action: "reset_password",
        temporary_password: newTemporaryPassword,
      },
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (error) {
      const realError = await extractEdgeFunctionError(error, "Failed to reset Shop Admin password.");
      return {
        success: false,
        error: realError,
      };
    }

    return data as ProvisionShopAdminResult;
  } catch (err: any) {
    return {
      success: false,
      error: err.message || "Network error while resetting Shop Admin password.",
    };
  }
}

/**
 * Shop Admin login via Phone number + Password.
 * Resolves phone to deterministic internal email on server and returns valid Supabase session.
 */
export async function sb_shopAdminLogin(
  phone: string,
  password: string
): Promise<ShopAdminLoginResult> {
  try {
    const { data, error } = await supabase.functions.invoke("shop-admin-login", {
      body: { phone, password },
    });

    if (error) {
      return {
        success: false,
        error: error.message || "Invalid phone number or password.",
      };
    }

    if (!data?.success || !data?.session) {
      return {
        success: false,
        error: data?.error || "Invalid phone number or password.",
      };
    }

    // Set the session locally in Supabase client if returned
    if (data.session.access_token && data.session.refresh_token) {
      const { error: setSessionErr } = await supabase.auth.setSession({
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      });
      if (setSessionErr) {
        return {
          success: false,
          error: setSessionErr.message || "Failed to establish authenticated browser session.",
        };
      }
    }

    return data as ShopAdminLoginResult;
  } catch (err: any) {
    return {
      success: false,
      error: err.message || "Network error during shop admin login.",
    };
  }
}

/**
 * Mandatory first-login password update for Shop Admin.
 * Verifies server-controlled reset requirement, updates password securely,
 * and refreshes/syncs the Supabase Auth session so database queries hold updated claims.
 */
export async function sb_shopAdminChangePassword(
  newPassword: string,
  customToken?: string,
  phoneForRefresh?: string
): Promise<ChangePasswordResult> {
  try {
    let token = customToken;
    if (!token) {
      const { data: sessionData } = await supabase.auth.getSession();
      token = sessionData?.session?.access_token;
    }

    if (!token) {
      return {
        success: false,
        error: "Authenticated session required to change password.",
      };
    }

    const { data, error } = await supabase.functions.invoke("shop-admin-change-password", {
      body: { new_password: newPassword },
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (error) {
      return {
        success: false,
        error: error.message || "Failed to update password.",
      };
    }

    const result = data as ChangePasswordResult;
    if (!result?.success) {
      return result;
    }

    // Refresh/sync browser Supabase Auth session after password & metadata update
    let refreshedSession: ShopAdminSession | undefined;
    try {
      const { data: refreshData, error: refreshErr } = await supabase.auth.refreshSession();
      const s = refreshData?.session;
      const meta = (s?.user?.app_metadata ?? {}) as Record<string, any>;

      if (!refreshErr && s?.access_token && s?.refresh_token && meta.must_change_password !== true) {
        refreshedSession = {
          access_token: s.access_token,
          refresh_token: s.refresh_token,
          expires_in: s.expires_in ?? 3600,
          token_type: s.token_type || "bearer",
          user: {
            id: s.user.id,
            phone: phoneForRefresh || (s.user.user_metadata?.phone as string) || "",
            tenant_id: (meta.tenant_id as string) || "",
            store_name: (s.user.user_metadata?.store_name as string) || "",
            admin_name: (s.user.user_metadata?.admin_name as string) || "Shop Admin",
            role: (meta.role as string) || "Admin",
            must_change_password: false,
          },
        };
      } else if (phoneForRefresh) {
        // Re-authenticate with new password to guarantee fresh tokens & updated JWT claims
        const cleanPhone = phoneForRefresh.trim().replace(/\D/g, "").slice(-10);
        if (cleanPhone.length === 10) {
          const reAuthUser = await sb_shopUserLogin(cleanPhone, newPassword);
          if (reAuthUser.success && reAuthUser.session) {
            refreshedSession = reAuthUser.session as any;
          } else {
            const reAuth = await sb_shopAdminLogin(cleanPhone, newPassword);
            if (reAuth.success && reAuth.session) {
              refreshedSession = reAuth.session;
            }
          }
        }
      }
    } catch {
      // Non-fatal here if session already valid, caller merges must_change_password=false fallback
    }

    return {
      ...result,
      ...(refreshedSession ? { session: refreshedSession } : {}),
    };
  } catch (err: any) {
    return {
      success: false,
      error: err.message || "Network error while updating password.",
    };
  }
}

