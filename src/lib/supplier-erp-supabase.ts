// ── RSP MediBill ERP: Supabase Integration & RPC Layer ──────────────────────
import { supabase } from "@/lib/supabase";
import type { SupplierErpState, SupplierInvoiceLineInput } from "@/lib/supplier-erp-store";

export interface RegisteredRetailerDirectoryItem {
  tenant_id: string;
  shop_name: string;
  owner_name: string;
  mobile: string;
  city?: string;
  district?: string;
  state: string;
  pincode?: string;
  address?: string;
  gstin?: string;
  drug_license_no?: string;
  email?: string;
}

/**
 * Looks up the limited active Retailer directory through the Supplier-authorized RPC.
 * Fails closed when the RPC is unavailable; never queries shared Retailer tables directly.
 */
export async function lookupRegisteredRetailers(
  query: string
): Promise<RegisteredRetailerDirectoryItem[]> {
  const clean = query.trim();
  if (clean.length < 2) return [];

  try {
    const { data, error } = await supabase.rpc("fn_supplier_lookup_registered_retailer", {
      p_query: clean,
    });
    if (!error && data && (data as any).success && Array.isArray((data as any).items)) {
      return (data as any).items as RegisteredRetailerDirectoryItem[];
    }
  } catch {
    // Continue to the fail-closed empty result.
  }

  return [];
}

export async function syncSupplierCompanyFromSupabase(
  tenantId: string
): Promise<Partial<SupplierErpState> | null> {
  try {
    const { data: company, error } = await supabase
      .from("supplier_companies")
      .select("*")
      .eq("tenant_id", tenantId)
      .maybeSingle();

    if (error || !company) return null;

    const [branchesRes, customersRes, productsRes, batchesRes] = await Promise.all([
      supabase.from("supplier_branches").select("*").eq("company_id", company.id),
      supabase.from("supplier_retailer_customers").select("*").eq("company_id", company.id),
      supabase.from("supplier_products").select("*").eq("company_id", company.id),
      supabase.from("supplier_batches").select("*").eq("company_id", company.id),
    ]);

    return {
      company: {
        id: company.id,
        tenantId: company.tenant_id,
        productEditionId: "rsp_medibill_erp",
        companyName: company.company_name,
        ownerName: company.owner_name,
        contactPerson: company.contact_person,
        mobile: company.owner_mobile,
        email: company.owner_email,
        gstin: company.gstin,
        drugLicenseNo: company.drug_license_no,
        panNo: company.pan_no,
        address: company.address,
        state: company.state || "Karnataka",
        district: company.district,
        city: company.city,
        pincode: company.pincode,
        logoUrl: company.logo_url,
        invoicePrefix: company.invoice_prefix || "INV",
        termsAndConditions: company.terms_and_conditions || "",
        allowNegativeStock: Boolean(company.allow_negative_stock),
        status: company.status || "active",
        createdAt: company.created_at,
        updatedAt: company.updated_at,
      },
      branches: (branchesRes.data || []).map((b: any) => ({
        id: b.id,
        companyId: b.company_id,
        branchCode: b.branch_code,
        branchName: b.branch_name,
        isHeadOffice: Boolean(b.is_head_office),
        address: b.address,
        city: b.city,
        district: b.district,
        state: b.state,
        pincode: b.pincode,
        contactPerson: b.contact_person,
        phone: b.phone,
        gstin: b.gstin,
        status: b.status,
        createdAt: b.created_at,
      })),
      customers: (customersRes.data || []).map((c: any) => ({
        id: c.id,
        companyId: c.company_id,
        branchId: c.branch_id,
        customerType: c.customer_type,
        linkedTenantId: c.linked_tenant_id,
        shopName: c.shop_name,
        ownerName: c.owner_name,
        contactPerson: c.contact_person,
        mobile: c.mobile,
        email: c.email,
        gstin: c.gstin,
        drugLicenseNo: c.drug_license_no,
        address: c.address,
        district: c.district,
        state: c.state,
        pincode: c.pincode,
        openingBalance: Number(c.opening_balance || 0),
        currentBalance: Number(c.current_balance || 0),
        creditLimit: Number(c.credit_limit || 0),
        paymentTerms: c.payment_terms || "Credit - 30 Days",
        status: c.status,
        createdAt: c.created_at,
      })),
      products: (productsRes.data || []).map((p: any) => ({
        id: p.id,
        companyId: p.company_id,
        globalMedicineId: p.global_medicine_id,
        medicineName: p.medicine_name,
        manufacturer: p.manufacturer || "",
        medicineType: p.medicine_type || "Tablet",
        composition: p.composition || "",
        strength: p.strength || "",
        dosageForm: p.dosage_form || "",
        packSize: p.pack_size || "10 Tabs",
        hsnCode: p.hsn_code || "3004",
        gstPercent: Number(p.gst_percent || 12),
        mrp: Number(p.mrp || 0),
        purchaseRate: Number(p.purchase_rate || 0),
        sellingRate: Number(p.selling_rate || 0),
        minStockLevel: Number(p.min_stock_level || 20),
        status: p.status,
        createdAt: p.created_at,
      })),
      batches: (batchesRes.data || []).map((b: any) => ({
        id: b.id,
        companyId: b.company_id,
        branchId: b.branch_id,
        productId: b.product_id,
        batchNumber: b.batch_number,
        expiryDate: b.expiry_date,
        qtyAvailable: Number(b.qty_available || 0),
        freeQtyAvailable: Number(b.free_qty_available || 0),
        purchaseRate: Number(b.purchase_rate || 0),
        sellingRate: Number(b.selling_rate || 0),
        mrp: Number(b.mrp || 0),
        gstPercent: Number(b.gst_percent || 12),
        rackLocation: b.rack_location,
        status: b.status,
        updatedAt: b.updated_at,
      })),
    };
  } catch {
    return null;
  }
}

export async function rpcFinalizeSupplierInvoice(payload: {
  companyId: string;
  branchId: string;
  customerId: string;
  invoiceDate: string;
  dueDate: string;
  additionalCharges: number;
  amountReceived: number;
  paymentMethod: string;
  paymentRef?: string;
  notes?: string;
  idempotencyKey: string;
  items: SupplierInvoiceLineInput[];
}): Promise<{ remoteSynced: boolean; invoiceNumber?: string; error?: string }> {
  try {
    const { data, error } = await supabase.rpc("fn_supplier_finalize_invoice", {
      p_company_id: payload.companyId,
      p_branch_id: payload.branchId,
      p_customer_id: payload.customerId,
      p_invoice_date: payload.invoiceDate,
      p_due_date: payload.dueDate,
      p_additional_charges: payload.additionalCharges,
      p_amount_received: payload.amountReceived,
      p_payment_method: payload.paymentMethod,
      p_payment_ref: payload.paymentRef || null,
      p_notes: payload.notes || null,
      p_idempotency_key: payload.idempotencyKey,
      p_items: payload.items.map((i) => ({
        batch_id: i.batchId,
        qty: i.qty,
        free_qty: i.freeQty,
        selling_rate: i.sellingRate,
        discount_percent: i.discountPercent,
        gst_percent: i.gstPercent,
      })),
    });

    if (error) {
      return { remoteSynced: false, error: error.message };
    }
    return {
      remoteSynced: true,
      invoiceNumber: (data as any)?.invoice_number,
    };
  } catch (err: any) {
    return { remoteSynced: false, error: err?.message };
  }
}
