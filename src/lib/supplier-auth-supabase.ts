import { supabase } from "@/lib/supabase";

export interface SupplierAuthProvisionResult {
  success: boolean;
  credentials?: {
    tenant_id: string;
    company_id?: string | null;
    shop_name: string;
    admin_name: string;
    phone: string;
    internal_email: string;
    temp_password: string;
    must_change_password: boolean;
    product_edition_id: "rsp_medibill_erp";
    business_type_id: "supplier_distributor";
  };
  error?: string;
  message?: string;
}

async function extractEdgeError(error: any, fallback: string): Promise<string> {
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

export async function sb_provisionSupplierAuth(params: {
  client_id: string;
  tenant_id: string;
  company_name: string;
  admin_name: string;
  email: string;
  phone: string;
  company_id?: string;
}): Promise<SupplierAuthProvisionResult> {
  try {
    const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
    const token = sessionData?.session?.access_token;
    if (sessionErr || !token) {
      return {
        success: false,
        error: "Super Admin session not found. Please sign in as Main Admin first.",
      };
    }

    const { data, error } = await supabase.functions.invoke("supplier-auth-provision", {
      body: {
        client_id: params.client_id,
        tenant_id: params.tenant_id,
        company_name: params.company_name,
        admin_name: params.admin_name,
        email: params.email,
        phone: params.phone,
        company_id: params.company_id || params.client_id,
      },
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (error) {
      return {
        success: false,
        error: await extractEdgeError(error, "Failed to provision Supplier Auth account."),
      };
    }

    return data as SupplierAuthProvisionResult;
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Network error while provisioning Supplier Auth account.",
    };
  }
}
