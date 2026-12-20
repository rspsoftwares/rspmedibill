import { supabase } from "@/lib/supabase";

export interface SupplierProvisioningInput {
  idempotencyKey: string;
  companyName: string;
  ownerName: string;
  mobile: string;
  email?: string;
  gstin?: string;
  drugLicenseNo?: string;
  companyPan?: string;
  logoUrl?: string;
  address?: string;
  city?: string;
  district?: string;
  state: string;
  pincode?: string;
  planId: string;
  accountStatus: "demo" | "active" | "suspended";
  startDate: string;
  expiryDate: string;
  entitlements?: Record<string, unknown>;
  regenerateTemporaryPassword?: boolean;
}

export interface SupplierProvisioningResult {
  success: boolean;
  request_id?: string;
  tenant_id?: string;
  company_id?: string;
  owner_user_id?: string;
  login_mobile?: string;
  temporary_password?: string | null;
  already_provisioned?: boolean;
  credential_recovered?: boolean;
  credential_regenerated?: boolean;
  message?: string;
  error?: string;
}

export async function provisionSupplierErpAccount(input: SupplierProvisioningInput): Promise<SupplierProvisioningResult> {
  const { data, error } = await supabase.functions.invoke("supplier-erp-provision", {
    body: {
      action: "provision",
      idempotency_key: input.idempotencyKey,
      company_name: input.companyName,
      owner_name: input.ownerName,
      mobile: input.mobile,
      email: input.email,
      gstin: input.gstin,
      drug_license_no: input.drugLicenseNo,
      company_pan: input.companyPan,
      logo_url: input.logoUrl,
      address: input.address,
      city: input.city,
      district: input.district,
      state: input.state,
      pincode: input.pincode,
      plan_id: input.planId,
      account_status: input.accountStatus === "active" ? "active" : input.accountStatus === "demo" ? "demo" : input.accountStatus === "suspended" ? "suspended" : "trial",
      start_date: input.startDate,
      expiry_date: input.expiryDate,
      entitlements: input.entitlements ?? {},
      regenerate_temporary_password: input.regenerateTemporaryPassword === true,
    },
  });
  if (error) return { success: false, error: error.message || "Supplier provisioning request failed." };
  return data as SupplierProvisioningResult;
}
