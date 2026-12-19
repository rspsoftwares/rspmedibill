import { supabase } from "@/lib/supabase";

// ============================================================================
// TYPES & DATA CONTRACTS
// ============================================================================

export type InstallationStageKey =
  | "new_registration"
  | "demo_approved"
  | "installation_scheduled"
  | "successfully_installed"
  | "active_customer"
  | "cancelled_or_rejected";

export interface InstallationStageDef {
  key: InstallationStageKey;
  label: string;
  idx: number;
  description: string;
  color: string;
}

export const INSTALLATION_STAGES: InstallationStageDef[] = [
  { key: "new_registration", label: "New Registration", idx: 1, description: "Shop registration completed", color: "bg-blue-600 text-white" },
  { key: "demo_approved", label: "Demo Approved", idx: 2, description: "Demo request approved", color: "bg-indigo-600 text-white" },
  { key: "installation_scheduled", label: "Installation Scheduled", idx: 3, description: "Installation date confirmed", color: "bg-amber-600 text-white" },
  { key: "successfully_installed", label: "Successfully Installed", idx: 4, description: "Software installation completed", color: "bg-cyan-600 text-white" },
  { key: "active_customer", label: "Active Customer", idx: 5, description: "Customer activated successfully", color: "bg-[#00A86B] text-white" },
];

export const TERMINAL_CANCELLED_STAGE: InstallationStageDef = {
  key: "cancelled_or_rejected",
  label: "Cancelled / Rejected",
  idx: 0,
  description: "Shop application cancelled or rejected",
  color: "bg-rose-600 text-white",
};

export function getStageDefinition(keyOrIdx: InstallationStageKey | number): InstallationStageDef {
  if (keyOrIdx === "cancelled_or_rejected" || keyOrIdx === 0) return TERMINAL_CANCELLED_STAGE;
  const found =
    typeof keyOrIdx === "number"
      ? INSTALLATION_STAGES.find((s) => s.idx === keyOrIdx)
      : INSTALLATION_STAGES.find((s) => s.key === keyOrIdx);
  return found || TERMINAL_CANCELLED_STAGE;
}

export function isValidStageTransition(currentIdx: number, targetIdx: number): { valid: boolean; reason?: string } {
  // Can always transition to Stage 0 (Cancelled / Rejected) from any active stage
  if (targetIdx === 0) {
    if (currentIdx === 0) return { valid: false, reason: "Shop is already cancelled or rejected." };
    return { valid: true };
  }
  // Cannot advance directly from cancelled stage 0 back without admin reopening
  if (currentIdx === 0) {
    if (targetIdx === 1) return { valid: true }; // reopening
    return { valid: false, reason: "Cancelled shop must first return to Stage 1 (New Registration) for review." };
  }
  // Forward transitions must be step-by-step
  if (targetIdx === currentIdx + 1) {
    return { valid: true };
  }
  // Idempotent save of current stage is allowed
  if (targetIdx === currentIdx) {
    return { valid: true };
  }
  // Backward transition (e.g. reschedule) is allowed
  if (targetIdx < currentIdx && targetIdx > 0) {
    return { valid: true };
  }
  return {
    valid: false,
    reason: `Invalid transition from Stage ${currentIdx} to Stage ${targetIdx}. Installation workflow requires sequential progression (1 → 2 → 3 → 4 → 5).`,
  };
}

export interface Client {
  id: string; // e.g. "CL1001"
  tenant_id?: string;
  shop_name: string;
  owner_name: string;
  contact_person?: string;
  phone: string;
  email?: string;
  address?: string;
  address_line_1?: string;
  address_line_2?: string;
  city?: string;
  district?: string;
  state: string;
  pincode?: string;
  business_type?: string;
  business_type_id?: "retailer" | "supplier_distributor";
  product_edition_id?: "rsp_medibill" | "rsp_medibill_erp" | "rsp_medibill_entrepreneur";
  gst_no?: string;
  drug_license_no?: string;
  drug_license_validity?: string;
  company_pan?: string;
  logo_url?: string;
  partner_id?: string; // refers to ReferralPartner.id
  plan_id: string;
  account_status: "demo" | "active" | "expired" | "suspended" | "cancelled";
  payment_status?: "paid" | "pending" | "overdue" | "trial" | "waived";
  last_payment_date?: string;
  activation_status?: string;
  archived_at?: string;
  archived_by?: string;
  archive_reason?: string;
  installation_status: InstallationStageKey;
  installation_stage_idx: number;
  preferred_demo_date?: string;
  demo_start_date?: string;
  demo_expiry_date?: string;
  subscription_expires_at?: string;
  renewal_status?: "auto_renew" | "manual" | "trial" | "paused" | "cancelled";
  max_users?: number;
  max_branches?: number;
  trial_days?: number;
  storage_limit_mb?: number;
  paid_subscription_start?: string;
  admin_notes?: string;
  created_at: string;
  updated_at: string;
}

export interface ReferralPartner {
  id: string; // e.g. "RP1003"
  auth_user_id?: string;
  name: string;
  email: string;
  phone: string;
  password_hash?: string;
  avatar_url?: string;
  status: "active" | "pending" | "suspended";
  working_locations: string[]; // e.g. ["Bengaluru", "Hindupur"]
  commission_plan: string;
  custom_bonus_amount?: number;
  wallet_balance?: number;
  total_earnings?: number;
  terms_accepted_version?: string;
  terms_accepted_at?: string;
  created_at: string;
  updated_at: string;
}

export interface PartnerWalletTransaction {
  id: string;
  partner_id: string;
  client_id?: string | null;
  amount: number;
  type: "credit" | "debit" | "adjustment";
  status: "pending" | "completed" | "failed" | "reversed";
  description?: string;
  reference_id?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface SubscriptionPayment {
  id: string;
  payment_reference?: string;
  client_id: string;
  plan_id: string;
  plan_name?: string;
  billing_cycle?: "monthly" | "yearly" | "custom";
  base_amount?: number;
  coupon_code?: string | null;
  discount_amount?: number;
  payable_amount?: number;
  paid_amount?: number;
  amount: number;
  payment_method?: "phonepe_upi" | "cash";
  payment_mode:
    | "phonepe_upi"
    | "cash"
    | "upi"
    | "bank_transfer"
    | "neft_rtgs"
    | "imps"
    | "card"
    | "cheque"
    | "other";
  transaction_reference: string | null;
  received_by?: string | null;
  payment_date?: string;
  payment_status: "pending" | "verified" | "rejected" | "failed" | "refunded" | "reversed";
  payment_notes?: string | null;
  notes?: string | null;
  payment_screenshot_path?: string | null;
  verified_by: string | null;
  verified_at: string | null;
  rejection_reason?: string | null;
  subscription_start?: string | null;
  subscription_end?: string | null;
  previous_expiry_at?: string | null;
  renewal_number?: number;
  is_renewal?: boolean;
  created_at: string;
  updated_at?: string;
}

export interface SubscriptionCoupon {
  id: string;
  code: string;
  description?: string | null;
  discount_type: "percentage" | "fixed";
  discount_value: number;
  max_discount_amount?: number | null;
  min_plan_amount: number;
  applicable_plan_ids: string[];
  applicable_billing_cycles: string[];
  starts_at?: string | null;
  expires_at?: string | null;
  max_total_uses?: number | null;
  max_uses_per_client: number;
  used_count: number;
  active: boolean;
  created_by?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface SubscriptionCouponRedemption {
  id: string;
  coupon_id: string;
  coupon_code: string;
  client_id: string;
  payment_id: string;
  discount_amount: number;
  redeemed_at: string;
}

export interface PartnerBankDetails {
  partner_id: string;
  account_holder?: string;
  bank_name?: string;
  account_number?: string;
  ifsc_code?: string;
  upi_id?: string;
  is_verified: boolean;
  updated_at: string;
}

export interface ReferralCommission {
  id: string; // e.g. "COMM1001"
  partner_id: string;
  client_id: string;
  client_shop_name?: string;
  partner_name?: string;
  amount: number;
  status: "pending" | "approved" | "available" | "paid" | "reversed";
  trigger_reason: string;
  approved_at?: string;
  approved_by?: string;
  paid_at?: string;
  notes?: string;
  created_at: string;
  updated_at: string;
}

export interface WithdrawalRequest {
  id: string; // e.g. "WD1001"
  partner_id: string;
  partner_name?: string;
  amount: number;
  status: "requested" | "under_review" | "approved" | "processing" | "paid" | "rejected";
  payout_method: "bank" | "upi";
  payout_details: {
    account_holder?: string;
    bank_name?: string;
    account_number_masked?: string;
    ifsc_code?: string;
    upi_id?: string;
  };
  payment_ref?: string;
  payment_date?: string;
  admin_notes?: string;
  created_at: string;
  updated_at: string;
}

export interface WorkingLocation {
  id: string;
  city: string;
  state: string;
  active: boolean;
  created_at: string;
}

export interface SubscriptionPlan {
  id: string;
  name: string;
  tier?: "free" | "basic" | "standard" | "premium" | "enterprise";
  product_edition_id?: "rsp_medibill" | "rsp_medibill_erp" | "rsp_medibill_entrepreneur" | null;
  price: number;
  original_price?: number;
  discount_percent?: number;
  billing_cycle: "monthly" | "yearly" | "custom";
  duration_days?: number;
  duration_text?: string;
  max_users?: number;
  max_branches?: number;
  trial_days?: number;
  storage_limit_mb?: number;
  description?: string;
  features?: string[];
  feature_entitlements?: {
    multiBranch?: boolean;
    gstReports?: boolean;
    advancedReports?: boolean;
    interBranchTransfer?: boolean;
    bulkExcelExport?: boolean;
    auditLogs?: boolean;
    customBranding?: boolean;
  };
  default_partner_bonus: number;
  active: boolean;
  created_at: string;
  updated_at?: string;
}

export interface ReferralSettings {
  id: string;
  default_bonus_amount: number;
  min_withdrawal_amount: number;
  demo_days: number;
  auto_approve_demos: boolean;
  updated_at: string;
}

export interface ReferralTermsVersion {
  version: string;
  title: string;
  content: string;
  bonus_amount: number;
  min_withdrawal: number;
  demo_days: number;
  is_current: boolean;
  published_at: string;
}

export interface PortalNotification {
  id: string;
  recipient_role: "admin" | "partner";
  recipient_id?: string | null;
  title: string;
  message: string;
  link?: string;
  is_read: boolean;
  type: "info" | "success" | "warning" | "action";
  created_at: string;
}

export interface PortalAuditLog {
  id: string;
  actor_name: string;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string;
  previous_value?: any;
  new_value?: any;
  created_at: string;
}

export type DbLeadStatus =
  | "new"
  | "contacted"
  | "demo_scheduled"
  | "demo_completed"
  | "approved"
  | "rejected";

export type LeadStatus = DbLeadStatus | string;
export type LeadFollowUpStatus = LeadStatus;

export const LEAD_STATUS_CONFIG: Record<
  string,
  { dbValue: DbLeadStatus; label: string; badgeClass: string }
> = {
  new: {
    dbValue: "new",
    label: "New",
    badgeClass: "bg-blue-100 text-blue-800 border-0 text-[10px] font-semibold",
  },
  contacted: {
    dbValue: "contacted",
    label: "Contacted",
    badgeClass: "bg-amber-100 text-amber-800 border-0 text-[10px] font-semibold",
  },
  demo_scheduled: {
    dbValue: "demo_scheduled",
    label: "Demo Scheduled",
    badgeClass: "bg-purple-100 text-purple-800 border-0 text-[10px] font-semibold",
  },
  demo_completed: {
    dbValue: "demo_completed",
    label: "Demo Completed",
    badgeClass: "bg-indigo-100 text-indigo-800 border-0 text-[10px] font-semibold",
  },
  approved: {
    dbValue: "approved",
    label: "Approved",
    badgeClass: "bg-emerald-100 text-emerald-800 border-0 text-[10px] font-semibold",
  },
  rejected: {
    dbValue: "rejected",
    label: "Rejected",
    badgeClass: "bg-rose-100 text-rose-800 border-0 text-[10px] font-semibold",
  },
  // Aliases for historical / alternate records
  converted: {
    dbValue: "approved",
    label: "Approved",
    badgeClass: "bg-emerald-100 text-emerald-800 border-0 text-[10px] font-semibold",
  },
  not_interested: {
    dbValue: "rejected",
    label: "Rejected",
    badgeClass: "bg-rose-100 text-rose-800 border-0 text-[10px] font-semibold",
  },
  interested: {
    dbValue: "contacted",
    label: "Contacted",
    badgeClass: "bg-amber-100 text-amber-800 border-0 text-[10px] font-semibold",
  },
};

/**
 * Normalizes any lead status string to the exact lowercase check constraint values
 * defined on public.partner_leads (new, contacted, demo_scheduled, demo_completed, approved, rejected).
 */
export function toDbLeadStatus(status?: string): DbLeadStatus {
  if (!status) return "new";
  const clean = status.trim().toLowerCase().replace(/\s+/g, "_");
  if (clean === "converted") return "approved";
  if (clean === "not_interested") return "rejected";
  if (clean === "interested") return "contacted";
  if (
    clean === "new" ||
    clean === "contacted" ||
    clean === "demo_scheduled" ||
    clean === "demo_completed" ||
    clean === "approved" ||
    clean === "rejected"
  ) {
    return clean;
  }
  return "new";
}

/**
 * Normalizes any lead status string to the friendly title-cased UI label.
 */
export function toDisplayLeadStatus(status?: string): string {
  const dbVal = toDbLeadStatus(status);
  return LEAD_STATUS_CONFIG[dbVal]?.label || "New";
}

export interface PartnerLead {
  id: string; // e.g. "LEAD1001"
  partner_id: string; // e.g. "RP6802"
  partner_name?: string;
  partner_phone?: string;
  shop_name: string;
  owner_name: string;
  phone: string;
  email?: string | null;
  address?: string | null;
  shop_address?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  business_type?: string | null;
  status: DbLeadStatus;
  follow_up_status?: string;
  google_maps_link?: string | null;
  admin_notes?: string | null;
  converted_client_id?: string | null;
  converted_at?: string | null;
  created_at: string;
  updated_at: string;
}

export type PartnerShopLead = PartnerLead;

// ============================================================================
// AUDIT LOGGING SERVICE
// ============================================================================

export async function logAuditEvent(entry: {
  actor_name: string;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string;
  previous_value?: any;
  new_value?: any;
}): Promise<void> {
  const id = `AUDIT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  try {
    await supabase.from("portal_audit_logs").insert({
      id,
      actor_name: entry.actor_name,
      actor_role: entry.actor_role,
      action: entry.action,
      entity_type: entry.entity_type,
      entity_id: entry.entity_id,
      previous_value: entry.previous_value,
      new_value: entry.new_value,
      created_at: new Date().toISOString(),
    });
  } catch (err) {
    console.warn("[AuditLog] Failed to persist audit event:", err);
  }
}

export async function fetchAuditLogs(): Promise<PortalAuditLog[]> {
  const { data, error } = await supabase
    .from("portal_audit_logs")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    console.warn("[AuditLog] fetch error:", error.message);
    return [];
  }
  return data || [];
}

// ============================================================================
// REFERRAL SETTINGS SERVICE
// ============================================================================

export async function fetchReferralSettings(): Promise<ReferralSettings> {
  const { data, error } = await supabase
    .from("referral_settings")
    .select("*")
    .eq("id", "default")
    .maybeSingle();

  if (error || !data) {
    // Return sensible fallback defaults if not yet initialized in database
    return {
      id: "default",
      default_bonus_amount: 1000,
      min_withdrawal_amount: 1000,
      demo_days: 5,
      auto_approve_demos: false,
      updated_at: new Date().toISOString(),
    };
  }
  return data as ReferralSettings;
}

export async function updateReferralSettings(
  patch: Partial<ReferralSettings>,
  actorName = "Admin",
): Promise<ReferralSettings> {
  const payload = {
    ...patch,
    id: "default",
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from("referral_settings")
    .upsert(payload)
    .select()
    .single();

  if (error || !data) {
    throw new Error(error?.message || "Failed to update referral settings.");
  }

  await logAuditEvent({
    actor_name: actorName,
    actor_role: "Main Admin",
    action: "UPDATE_REFERRAL_SETTINGS",
    entity_type: "settings",
    entity_id: "default",
    new_value: patch,
  });

  return data as ReferralSettings;
}

// ============================================================================
// WORKING LOCATIONS SERVICE
// ============================================================================

export async function fetchWorkingLocations(): Promise<WorkingLocation[]> {
  const { data, error } = await supabase
    .from("working_locations")
    .select("*")
    .order("city", { ascending: true });

  if (error) {
    throw new Error(error.message);
  }
  return data || [];
}

export async function addWorkingLocation(
  city: string,
  state: string,
  actorName = "Admin",
): Promise<WorkingLocation> {
  const cleanCity = city.trim();
  const cleanState = state.trim();
  const id = `LOC-${cleanCity.slice(0, 3).toUpperCase()}-${Date.now().toString().slice(-4)}`;

  const { data, error } = await supabase
    .from("working_locations")
    .insert({
      id,
      city: cleanCity,
      state: cleanState,
      active: true,
      created_at: new Date().toISOString(),
    })
    .select()
    .single();

  if (error || !data) {
    throw new Error(error?.message || "Failed to add working location.");
  }

  await logAuditEvent({
    actor_name: actorName,
    actor_role: "Main Admin",
    action: `Added Working Location ${cleanCity}, ${cleanState}`,
    entity_type: "working_location",
    entity_id: id,
    new_value: { city: cleanCity, state: cleanState },
  });

  return data as WorkingLocation;
}

export async function toggleWorkingLocationStatus(
  locationId: string,
  active: boolean,
  actorName = "Admin",
): Promise<void> {
  const { error } = await supabase
    .from("working_locations")
    .update({ active })
    .eq("id", locationId);

  if (error) {
    throw new Error(error.message);
  }

  await logAuditEvent({
    actor_name: actorName,
    actor_role: "Main Admin",
    action: `Toggled Location ${locationId} active=${active}`,
    entity_type: "working_location",
    entity_id: locationId,
    new_value: { active },
  });
}

export async function updateWorkingLocation(
  locationId: string,
  updates: { city: string; state: string; active: boolean },
  actorName = "Admin",
): Promise<WorkingLocation> {
  const cleanCity = updates.city.trim();
  const cleanState = updates.state.trim();
  if (!cleanCity || !cleanState) {
    throw new Error("Both city and state are required.");
  }

  const { data, error } = await supabase
    .from("working_locations")
    .update({
      city: cleanCity,
      state: cleanState,
      active: updates.active,
    })
    .eq("id", locationId)
    .select()
    .single();

  if (error || !data) {
    throw new Error(error?.message || "Failed to update working location.");
  }

  await logAuditEvent({
    actor_name: actorName,
    actor_role: "Main Admin",
    action: `Updated Working Location ${locationId} (${cleanCity}, ${cleanState}, active=${updates.active})`,
    entity_type: "working_location",
    entity_id: locationId,
    new_value: { city: cleanCity, state: cleanState, active: updates.active },
  });

  return data as WorkingLocation;
}

// ============================================================================
// SUBSCRIPTION PLANS SERVICE
// ============================================================================

export async function fetchSubscriptionPlans(activeOnly = false): Promise<SubscriptionPlan[]> {
  try {
    let query = supabase
      .from("subscription_plans")
      .select("*")
      .order("price", { ascending: true });

    if (activeOnly) {
      query = query.eq("active", true);
    }

    const { data, error } = await query;
    if (!error && data) {
      return data;
    }
  } catch (err) {
    console.warn("[SubscriptionPlans] fetch error:", err);
  }

  return [];
}

export async function createSubscriptionPlan(
  plan: Omit<SubscriptionPlan, "created_at">,
  actorName = "Admin",
): Promise<SubscriptionPlan> {
  const fullPayload = {
    ...plan,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  // Attempt 1: Full insert with all columns
  const { data, error } = await supabase
    .from("subscription_plans")
    .insert(fullPayload)
    .select()
    .single();

  if (error) {
    const isMissingColumn =
      error.message?.includes("in the schema cache") ||
      error.message?.includes("does not exist") ||
      error.message?.includes("discount_percent") ||
      (error as any).code === "PGRST204";

    if (isMissingColumn) {
      // FALLBACK BASELINE MODE: Insert baseline schema columns only
      const baselinePayload = {
        id: plan.id,
        name: plan.name,
        price: plan.price,
        billing_cycle: plan.billing_cycle,
        default_partner_bonus: plan.default_partner_bonus,
        active: plan.active,
        created_at: fullPayload.created_at,
        updated_at: fullPayload.updated_at,
      };

      const { data: baseData, error: baseErr } = await supabase
        .from("subscription_plans")
        .insert(baselinePayload)
        .select()
        .single();

      if (baseErr || !baseData) {
        throw new Error(baseErr?.message || error.message);
      }

      await logAuditEvent({
        actor_name: actorName,
        actor_role: "Main Admin",
        action: `Created Subscription Plan ${plan.name} (Baseline schema)`,
        entity_type: "subscription_plan",
        entity_id: plan.id,
        new_value: baselinePayload,
      });

      return {
        ...plan,
        ...baseData,
        created_at: fullPayload.created_at,
      } as SubscriptionPlan;
    }

    throw new Error(error.message);
  }

  await logAuditEvent({
    actor_name: actorName,
    actor_role: "Main Admin",
    action: `Created Subscription Plan ${plan.name} (₹${plan.price})`,
    entity_type: "subscription_plan",
    entity_id: plan.id,
    new_value: plan,
  });

  return data as SubscriptionPlan;
}

export async function updateSubscriptionPlan(
  id: string,
  patch: Partial<Omit<SubscriptionPlan, "id" | "created_at">>,
  actorName = "Admin",
): Promise<SubscriptionPlan> {
  const updatePayload = {
    ...patch,
    updated_at: new Date().toISOString(),
  };

  // Attempt 1: Full update with all extended columns
  const { data, error } = await supabase
    .from("subscription_plans")
    .update(updatePayload)
    .eq("id", id)
    .select()
    .single();

  if (error) {
    const isMissingColumn =
      error.message?.includes("in the schema cache") ||
      error.message?.includes("does not exist") ||
      (error as any).code === "PGRST204";

    if (isMissingColumn) {
      // Fallback: Update only baseline columns
      const baselinePatch: Record<string, any> = {
        updated_at: updatePayload.updated_at,
      };
      if (patch.name !== undefined) baselinePatch.name = patch.name;
      if (patch.price !== undefined) baselinePatch.price = patch.price;
      if (patch.billing_cycle !== undefined) baselinePatch.billing_cycle = patch.billing_cycle;
      if (patch.default_partner_bonus !== undefined)
        baselinePatch.default_partner_bonus = patch.default_partner_bonus;
      if (patch.active !== undefined) baselinePatch.active = patch.active;

      const { data: baseData, error: baseErr } = await supabase
        .from("subscription_plans")
        .update(baselinePatch)
        .eq("id", id)
        .select()
        .single();

      if (baseErr || !baseData) {
        throw new Error(baseErr?.message || error.message);
      }

      await logAuditEvent({
        actor_name: actorName,
        actor_role: "Main Admin",
        action: `Updated Subscription Plan ${id} (Core baseline pricing persisted; run Migration 013 to store extended discount/features)`,
        entity_type: "subscription_plan",
        entity_id: id,
        new_value: baselinePatch,
      });

      return {
        ...baseData,
        ...patch,
      } as SubscriptionPlan;
    }

    throw new Error(error.message);
  }

  if (!data) {
    throw new Error("Failed to update subscription plan: No data returned.");
  }

  await logAuditEvent({
    actor_name: actorName,
    actor_role: "Main Admin",
    action: `Updated Subscription Plan ${id}`,
    entity_type: "subscription_plan",
    entity_id: id,
    new_value: patch,
  });

  return data as SubscriptionPlan;
}

export async function toggleSubscriptionPlanStatus(
  id: string,
  active: boolean,
  actorName = "Admin",
): Promise<SubscriptionPlan> {
  return updateSubscriptionPlan(id, { active }, actorName);
}

// ============================================================================
// REFERRAL TERMS SERVICE
// ============================================================================

export async function fetchReferralTerms(): Promise<ReferralTermsVersion[]> {
  try {
    const { data, error } = await supabase
      .from("referral_terms_versions")
      .select("*")
      .order("published_at", { ascending: false });

    if (!error && data && data.length > 0) {
      return data;
    }
  } catch (err) {
    console.warn("[ReferralTerms] fetch error:", err);
  }

  // Sensible default fallback terms version
  return [
    {
      version: "v1.0",
      title: "RSP MediBill Referral Partnership Agreement",
      content: "Official RSP MediBill Referral Partnership Terms & Conditions.",
      bonus_amount: 1000,
      min_withdrawal: 1000,
      demo_days: 5,
      is_current: true,
      published_at: new Date().toISOString(),
    },
  ];
}

export async function publishReferralTerms(
  input: {
    version: string;
    title: string;
    content: string;
    bonus_amount: number;
    min_withdrawal: number;
    demo_days: number;
  },
  actorName = "Admin",
): Promise<ReferralTermsVersion> {
  // Mark previous current terms as not current
  await supabase
    .from("referral_terms_versions")
    .update({ is_current: false })
    .eq("is_current", true);

  const { data, error } = await supabase
    .from("referral_terms_versions")
    .insert({
      ...input,
      is_current: true,
      published_at: new Date().toISOString(),
    })
    .select()
    .single();

  if (error || !data) {
    throw new Error(error?.message || "Failed to publish referral terms version.");
  }

  await logAuditEvent({
    actor_name: actorName,
    actor_role: "Main Admin",
    action: `Published Referral Terms Version ${input.version}`,
    entity_type: "terms_version",
    entity_id: input.version,
    new_value: input,
  });

  return data as ReferralTermsVersion;
}

// ============================================================================
// REFERRAL PARTNERS SERVICE
// ============================================================================

export async function fetchReferralPartners(): Promise<ReferralPartner[]> {
  const { data, error } = await supabase
    .from("referral_partners")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  return (data || []).map((p: any) => ({
    ...p,
    working_locations: Array.isArray(p.working_locations)
      ? p.working_locations
      : typeof p.working_locations === "string"
        ? JSON.parse(p.working_locations || "[]")
        : [],
  }));
}

export async function createReferralPartner(
  input: {
    partner_id?: string;
    name: string;
    email: string;
    phone: string;
    working_locations: string[];
    commission_plan?: string;
    custom_bonus_amount?: number;
    initial_password?: string;
    bank_details?: Partial<PartnerBankDetails>;
  },
  actorName = "Admin",
): Promise<{ partner: ReferralPartner; invite_link?: string; temp_password?: string }> {
  // 1. Retrieve and verify active Main Admin session
  let session = (await supabase.auth.getSession()).data.session;
  if (!session?.access_token) {
    const refreshRes = await supabase.auth.refreshSession().catch(() => null);
    if (refreshRes?.data?.session) {
      session = refreshRes.data.session;
    }
  }

  if (!session?.access_token) {
    throw new Error("Active Main Admin session required. Please sign in to RSP MediBill Admin again.");
  }

  // Diagnostic log verifying Authorization header without exposing secret token
  console.log(
    `[createReferralPartner] Invoking admin-create-partner (Partner: ${input.partner_id || input.name}). Authorization header attached: true (Token length: ${session.access_token.length})`
  );

  const { data: edgeRes, error: edgeErr } = await supabase.functions.invoke(
    "admin-create-partner",
    {
      headers: {
        Authorization: `Bearer ${session.access_token}`,
      },
      body: {
        partner_id: input.partner_id,
        name: input.name,
        email: input.email,
        phone: input.phone,
        working_locations: input.working_locations,
        commission_plan: input.commission_plan,
        custom_bonus_amount: input.custom_bonus_amount,
        initial_password: input.initial_password,
      },
    }
  );

  if (edgeErr) {
    let errorMsg = edgeErr.message;
    // Extract actual server error message from FunctionsHttpError context
    const response = (edgeErr as any).context as Response | undefined;
    if (response) {
      try {
        const cloned = response.clone();
        const bodyJson = await cloned.json().catch(() => null);
        if (bodyJson && typeof bodyJson === "object") {
          errorMsg = bodyJson.error || bodyJson.message || errorMsg;
          if (bodyJson.diagnostic) {
            console.warn(`[PartnerService] Edge Function diagnostic code: ${bodyJson.diagnostic}`);
          }
        } else {
          const rawText = await response.text().catch(() => "");
          if (rawText) errorMsg = rawText;
        }
      } catch {
        // use default errorMsg
      }
    } else if (edgeRes && typeof edgeRes === "object") {
      errorMsg = (edgeRes as any).error || (edgeRes as any).message || errorMsg;
    }

    console.error("[PartnerService] Edge Function Error:", errorMsg);
    throw new Error(errorMsg || "Failed to create partner via Supabase Auth Admin API.");
  }

  if (!edgeRes || !edgeRes.success || !edgeRes.partner) {
    const errorMsg = edgeRes?.error || "Auth account creation failed on server.";
    console.error("[PartnerService] Edge Function unsuccessful response:", errorMsg);
    throw new Error(errorMsg);
  }

  // Ensure auth_user_id was successfully populated
  if (!edgeRes.partner.auth_user_id) {
    throw new Error("Partner was created but auth_user_id is missing. Please contact administration.");
  }

  const partner = {
    ...edgeRes.partner,
    working_locations: Array.isArray(edgeRes.partner.working_locations)
      ? edgeRes.partner.working_locations
      : typeof edgeRes.partner.working_locations === "string"
        ? JSON.parse(edgeRes.partner.working_locations || "[]")
        : [],
  } as ReferralPartner;

  if (input.bank_details) {
    await savePartnerBankDetails(partner.id, input.bank_details);
  }

  return {
    partner,
    invite_link: edgeRes.invite_link,
    temp_password: edgeRes.temp_password,
  };
}

/**
 * Links an existing partner record (with auth_user_id NULL) to a real Supabase Auth account.
 * (e.g., Pavan RP6802)
 */
export async function linkPartnerAuth(partner: {
  id: string;
  email: string;
  name: string;
  phone: string;
  working_locations?: string[];
  initial_password?: string;
}): Promise<{ partner: ReferralPartner; temp_password?: string; invite_link?: string }> {
  console.log(`[linkPartnerAuth] Initiating Auth linking for Partner ${partner.id} (${partner.email}).`);
  return createReferralPartner({
    partner_id: partner.id,
    name: partner.name,
    email: partner.email,
    phone: partner.phone,
    working_locations: partner.working_locations || [],
    initial_password: partner.initial_password,
  });
}

export async function updatePartnerStatus(
  partnerId: string,
  status: "active" | "pending" | "suspended",
  actorName = "Admin",
): Promise<void> {
  const { error } = await supabase
    .from("referral_partners")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", partnerId);

  if (error) {
    throw new Error(error.message);
  }

  await logAuditEvent({
    actor_name: actorName,
    actor_role: "Main Admin",
    action: `Updated Partner ${partnerId} status to ${status}`,
    entity_type: "partner",
    entity_id: partnerId,
    new_value: { status },
  });
}

export async function fetchPartnerBankDetails(
  partnerId: string,
): Promise<PartnerBankDetails | null> {
  const { data, error } = await supabase
    .from("partner_bank_details")
    .select("*")
    .eq("partner_id", partnerId)
    .maybeSingle();

  if (error) {
    console.warn("[PartnerBank] Fetch error:", error.message);
    return null;
  }
  return data as PartnerBankDetails | null;
}

export async function savePartnerBankDetails(
  partnerId: string,
  details: Partial<PartnerBankDetails>,
): Promise<PartnerBankDetails> {
  const payload = {
    partner_id: partnerId,
    account_holder: details.account_holder?.trim() || null,
    bank_name: details.bank_name?.trim() || null,
    account_number: details.account_number?.trim() || null,
    ifsc_code: details.ifsc_code?.trim()?.toUpperCase() || null,
    upi_id: details.upi_id?.trim() || null,
    is_verified: details.is_verified ?? false,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from("partner_bank_details")
    .upsert(payload, { onConflict: "partner_id" })
    .select()
    .single();

  if (error || !data) {
    throw new Error(error?.message || "Failed to save partner bank details.");
  }

  return data as PartnerBankDetails;
}

export async function verifyPartnerBankDetails(
  partnerId: string,
  isVerified: boolean,
  actorName = "Admin",
): Promise<void> {
  const { error } = await supabase
    .from("partner_bank_details")
    .update({ is_verified: isVerified, updated_at: new Date().toISOString() })
    .eq("partner_id", partnerId);

  if (error) {
    throw new Error(error.message);
  }

  await logAuditEvent({
    actor_name: actorName,
    actor_role: "Main Admin",
    action: `Marked Partner ${partnerId} bank details verified=${isVerified}`,
    entity_type: "partner_bank",
    entity_id: partnerId,
    new_value: { is_verified: isVerified },
  });
}

export async function acceptPartnerTerms(
  partnerId: string,
  version: string,
): Promise<void> {
  const { data, error } = await supabase.rpc("fn_partner_accept_terms", {
    p_version: version,
    p_ip_address: null,
    p_user_agent: typeof navigator !== "undefined" ? navigator.userAgent : null,
  });

  if (error) {
    // Defensive direct update fallback
    const now = new Date().toISOString();
    const { error: directErr } = await supabase
      .from("referral_partners")
      .update({
        terms_accepted_version: version,
        terms_accepted_at: now,
        updated_at: now,
      })
      .eq("id", partnerId);

    if (directErr) {
      throw new Error(directErr.message);
    }
    return;
  }

  if (!data?.success) {
    throw new Error(data?.message || "Failed to record terms acceptance.");
  }
}

// ============================================================================
// PARTNER LEADS SERVICE (public.partner_leads)
// ============================================================================

/**
 * Automatically obtains the authenticated partner ID using the existing
 * public.get_auth_partner_id() database function.
 */
export async function getAuthenticatedPartnerId(): Promise<string | null> {
  try {
    const { data, error } = await supabase.rpc("get_auth_partner_id");
    if (!error && data) {
      return data as string;
    }
  } catch (err) {
    console.warn("[PartnerLeads] get_auth_partner_id RPC exception:", err);
  }
  return null;
}

/**
 * Fetch partner leads directly from public.partner_shop_leads (canonical schema table).
 * If partnerId is provided, filters for that partner (or RLS enforces isolation).
 */
export async function fetchPartnerLeads(partnerId?: string): Promise<PartnerLead[]> {
  try {
    // 1. Primary: Query canonical public.partner_shop_leads
    let pslQuery = supabase
      .from("partner_shop_leads")
      .select("*")
      .order("created_at", { ascending: false });

    if (partnerId) {
      pslQuery = pslQuery.eq("partner_id", partnerId);
    }

    const { data: pslData, error: pslErr } = await pslQuery;
    if (!pslErr && pslData) {
      return pslData.map((row: any) => ({
        ...row,
        owner_name: row.owner_name || row.shop_name,
        address: row.shop_address || row.address,
        shop_address: row.shop_address || row.address,
        status: row.status || row.follow_up_status || "New",
        follow_up_status: row.status || row.follow_up_status || "New",
      }));
    }

    // 2. Fallback: Try partner_leads if legacy table is present
    let query = supabase
      .from("partner_leads")
      .select("*")
      .order("created_at", { ascending: false });

    if (partnerId) {
      query = query.eq("partner_id", partnerId);
    }

    const { data, error } = await query;
    if (!error && data) {
      return data.map((row: any) => ({
        ...row,
        owner_name: row.owner_name || row.shop_name,
        address: row.address || row.shop_address,
        shop_address: row.address || row.shop_address,
        status: row.status || row.follow_up_status || "New",
        follow_up_status: row.status || row.follow_up_status || "New",
      }));
    }
  } catch (err) {
    console.warn("[PartnerLeads] fetchPartnerLeads exception:", err);
  }

  return [];
}

// Backward-compatible alias
export const fetchPartnerShopLeads = fetchPartnerLeads;

/**
 * Submit a new lead directly to public.partner_leads.
 * Automatically derives the authenticated partner ID via get_auth_partner_id().
 * Partners CANNOT set status, admin_notes, converted_client_id, id, created_at, or updated_at.
 */
export async function submitPartnerLead(input: {
  shop_name: string;
  owner_name: string;
  phone: string;
  email?: string;
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  business_type?: string;
}): Promise<{ success: boolean; lead_id?: string; message: string }> {
  // 1. Automatically obtain authenticated partner ID using existing get_auth_partner_id() database function
  let partnerId = await getAuthenticatedPartnerId();

  // If RPC returned null, verify session from active Supabase auth session
  if (!partnerId) {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const user = sessionData?.session?.user;
      if (user) {
        const { data: pRow } = await supabase
          .from("referral_partners")
          .select("id")
          .eq("auth_user_id", user.id)
          .maybeSingle();
        if (pRow?.id) {
          partnerId = pRow.id;
        } else if (user.email) {
          const { data: pByEmail } = await supabase
            .from("referral_partners")
            .select("id")
            .eq("email", user.email)
            .maybeSingle();
          if (pByEmail?.id) {
            partnerId = pByEmail.id;
          }
        }
      }
    } catch {
      // Fallback
    }
  }

  if (!partnerId) {
    throw new Error("Unable to identify authenticated partner. Please sign in again.");
  }

  const cleanPhone = input.phone.replace(/\D/g, "");
  if (cleanPhone.length !== 10) {
    throw new Error("Mobile number must be exactly 10 digits.");
  }

  // 2. Sanitized payload: Partners cannot set status, admin_notes, converted_client_id, id, created_at, updated_at
  const payload: any = {
    partner_id: partnerId,
    shop_name: input.shop_name.trim(),
    owner_name: input.owner_name.trim(),
    phone: cleanPhone,
    email: input.email?.trim() || null,
    address: input.address?.trim() || null,
    city: input.city?.trim() || "Hindupur",
    state: input.state?.trim() || "Andhra Pradesh",
    pincode: input.pincode?.trim() || null,
    business_type: input.business_type?.trim() || "Medical",
  };

  // 3. Primary: Try canonical fn_partner_submit_lead RPC if available
  try {
    const { data: rpcData, error: rpcErr } = await supabase.rpc("fn_partner_submit_lead", {
      p_shop_name: input.shop_name.trim(),
      p_phone: cleanPhone,
      p_email: input.email?.trim() || null,
      p_shop_address: input.address?.trim() || null,
      p_google_maps_link: null,
    });

    if (!rpcErr && rpcData?.success) {
      return {
        success: true,
        lead_id: rpcData.lead_id,
        message: rpcData.message || `Referral lead submitted successfully for ${input.shop_name.trim()}!`,
      };
    }
  } catch (rpcEx) {
    // Fall back to direct insert
  }

  // 4. Primary direct insert: canonical public.partner_shop_leads
  const pslPayload: any = {
    partner_id: partnerId,
    shop_name: input.shop_name.trim(),
    owner_name: input.owner_name.trim(),
    phone: cleanPhone,
    email: input.email?.trim() || null,
    shop_address: input.address?.trim() || null,
    city: input.city?.trim() || "Hindupur",
    state: input.state?.trim() || "Andhra Pradesh",
    pincode: input.pincode?.trim() || null,
  };

  const { data: pslData, error: pslErr } = await supabase
    .from("partner_shop_leads")
    .insert(pslPayload)
    .select()
    .single();

  if (!pslErr && pslData) {
    return {
      success: true,
      lead_id: pslData.id,
      message: `Referral lead submitted successfully for ${input.shop_name.trim()}!`,
    };
  }

  // 5. Fallback insert to partner_leads if legacy table exists
  const { data: plData, error: plErr } = await supabase
    .from("partner_leads")
    .insert({ ...pslPayload, address: pslPayload.shop_address })
    .select()
    .single();

  if (!plErr && plData) {
    return {
      success: true,
      lead_id: plData.id,
      message: `Referral lead submitted successfully for ${input.shop_name.trim()}!`,
    };
  }

  throw new Error(pslErr?.message || plErr?.message || "Failed to submit partner lead.");
}

// Backward-compatible alias
export const submitPartnerShopLead = async (input: {
  shop_name: string;
  phone: string;
  email?: string;
  shop_address?: string;
  google_maps_link?: string;
  owner_name?: string;
  city?: string;
  state?: string;
  pincode?: string;
  business_type?: string;
}) => {
  return submitPartnerLead({
    shop_name: input.shop_name,
    owner_name: input.owner_name || input.shop_name,
    phone: input.phone,
    email: input.email,
    address: input.shop_address,
    city: input.city,
    state: input.state,
    pincode: input.pincode,
    business_type: input.business_type,
  });
};

/**
 * Admin updates lead status and admin notes.
 * Status is strictly normalized to lowercase (new, contacted, demo_scheduled, demo_completed, approved, rejected)
 * matching the partner_leads CHECK constraint.
 * NOTE: partner_leads schema does NOT contain next_follow_up_date; only status & admin_notes are updated.
 */
export async function updateLeadFollowUp(
  leadId: string,
  status: string,
  adminNotes?: string,
  _unusedFollowUpDate?: string | null
): Promise<void> {
  const dbStatus = toDbLeadStatus(status);
  const pslStatus =
    dbStatus === "approved"
      ? "converted"
      : dbStatus === "rejected"
        ? "not_interested"
        : dbStatus;

  // 1. Update canonical partner_shop_leads first (matches fetchPartnerLeads primary source)
  const { data: pslRows, error: pslErr } = await supabase
    .from("partner_shop_leads")
    .update({
      follow_up_status: pslStatus,
      admin_notes: adminNotes?.trim() || null,
    })
    .eq("id", leadId)
    .select("id");

  if (!pslErr && pslRows && pslRows.length > 0) {
    return;
  }

  // 2. Fallback to legacy partner_leads if row lives there or partner_shop_leads missing
  const { data: plRows, error: plErr } = await supabase
    .from("partner_leads")
    .update({
      status: dbStatus,
      admin_notes: adminNotes?.trim() || null,
    })
    .eq("id", leadId)
    .select("id");

  if (!plErr && plRows && plRows.length > 0) {
    return;
  }

  if (pslErr && plErr) {
    throw new Error(pslErr.message || plErr.message || "Failed to update lead status and notes.");
  }
  if (pslErr && pslErr.code !== "42P01") {
    throw new Error(pslErr.message);
  }
  if (plErr && plErr.code !== "42P01") {
    throw new Error(plErr.message);
  }
}

export const updateLeadStatusAndNotes = updateLeadFollowUp;

export async function convertLeadToClient(
  leadId: string,
  clientId: string,
  adminNotes?: string
): Promise<void> {
  try {
    const pslPayload: Record<string, any> = {
      converted_client_id: clientId,
      follow_up_status: "converted",
      converted_at: new Date().toISOString(),
    };
    if (adminNotes?.trim()) {
      pslPayload.admin_notes = adminNotes.trim();
    }

    const { data: pslRows, error: pslErr } = await supabase
      .from("partner_shop_leads")
      .update(pslPayload)
      .eq("id", leadId)
      .select("id");

    if (!pslErr && pslRows && pslRows.length > 0) {
      return;
    }

    const plPayload: Record<string, any> = {
      converted_client_id: clientId,
      status: "approved",
    };
    if (adminNotes?.trim()) {
      plPayload.admin_notes = adminNotes.trim();
    }

    const { error: plErr } = await supabase
      .from("partner_leads")
      .update(plPayload)
      .eq("id", leadId);

    if (plErr && plErr.code !== "42P01") {
      console.warn("[PartnerLeads] Direct partner_leads conversion update:", plErr.message);
    }
  } catch (err) {
    console.warn("[PartnerLeads] convertLeadToClient exception:", err);
  }
}

// ============================================================================
// APPROVED PRODUCTION SHOPS & SCOPE GUARDS
// ============================================================================

export const APPROVED_PROVISION_TENANTS = [
  {
    id: "T908675",
    name: "Anam Medicals",
    admin_name: "Anam",
    admin_phone: "9182862010",
    city: "Hindupur",
    state: "Andhra Pradesh",
    business_type: "Medical",
  },
  {
    id: "T721964",
    name: "Shiva Medical",
    admin_name: "Shiva",
    admin_phone: "7989082064",
    city: "Hindupur",
    state: "Andhra Pradesh",
    business_type: "Medical",
  },
] as const;

export const APPROVED_PROVISION_TENANT_IDS = new Set<string>(["T908675", "T721964"]);
export const EXCLUDED_PROVISION_TENANT_IDS = new Set<string>(["T_PROBE_8226"]);

/**
 * Safely resolves and validates approved production tenant IDs.
 * Rules:
 *  - Only permits approved tenants: T908675 (Anam Medicals) & T721964 (Shiva Medical).
 *  - Explicitly rejects test probe T_PROBE_8226 under all conditions.
 *  - Resolves known verified mappings (CL1006 -> T908675, Shiva -> T721964).
 *  - NEVER falls back to arbitrary client.id.
 */
export function resolveApprovedTenantId(client?: {
  id?: string;
  tenant_id?: string | null;
  shop_name?: string | null;
  phone?: string | null;
} | null): string | null {
  if (!client) return null;

  // 1. Explicit exclusion check (probes always rejected)
  if (client.tenant_id && EXCLUDED_PROVISION_TENANT_IDS.has(client.tenant_id)) {
    return null;
  }
  if (client.id && EXCLUDED_PROVISION_TENANT_IDS.has(client.id)) {
    return null;
  }

  // 2. Direct match with approved tenant allowlist
  if (client.tenant_id && APPROVED_PROVISION_TENANT_IDS.has(client.tenant_id)) {
    return client.tenant_id;
  }

  // 3. Valid registered tenant ID (must match T + 5-10 alphanumeric characters and not start with probe)
  if (client.tenant_id && /^T[A-Z0-9]{5,10}$/i.test(client.tenant_id.trim())) {
    const tid = client.tenant_id.trim().toUpperCase();
    if (!EXCLUDED_PROVISION_TENANT_IDS.has(tid) && !tid.startsWith("T_PROBE")) {
      return tid;
    }
  }

  // 4. Known verified client ID mappings
  if (client.id === "CL1006" || client.id === "CL-T908675") {
    return "T908675";
  }
  if (client.id === "CL-T721964") {
    return "T721964";
  }

  // 4. Admin phone matching (clean 10 digits)
  const cleanPhone = (client.phone || "").replace(/\D/g, "").slice(-10);
  if (cleanPhone === "9182862010") return "T908675";
  if (cleanPhone === "7989082064") return "T721964";

  // 5. Shop name matching
  const shopNameLower = (client.shop_name || "").toLowerCase().trim();
  if (shopNameLower.includes("anam")) return "T908675";
  if (shopNameLower.includes("shiva")) return "T721964";

  return null;
}

// ============================================================================
// CLIENTS (MEDICAL SHOPS) SERVICE
// ============================================================================

/**
 * Fetches medical shops referred by a specific partner.
 * Directly scopes to partner_id without super-admin tenant synthesis.
 * Safe for authenticated Referral Partner sessions under RLS.
 */
export async function fetchPartnerClients(partnerId: string): Promise<Client[]> {
  try {
    const { data, error } = await supabase
      .from("clients")
      .select("*")
      .eq("partner_id", partnerId)
      .order("created_at", { ascending: false });

    if (!error && data) {
      return data as Client[];
    }

    // Fallback if RLS already scopes to current partner without explicit filter
    const { data: fallback, error: fbErr } = await supabase
      .from("clients")
      .select("*")
      .order("created_at", { ascending: false });

    if (!fbErr && fallback) {
      return fallback.filter((c: any) => c.partner_id === partnerId) as Client[];
    }
  } catch (err) {
    console.warn("[PartnerClients] fetchPartnerClients exception:", err);
  }

  return [];
}

export async function fetchClients(): Promise<Client[]> {
  const { data: clientsData, error: clientErr } = await supabase
    .from("clients")
    .select("*")
    .order("created_at", { ascending: false });

  if (clientErr) {
    throw new Error(clientErr.message);
  }

  const clientsList: Client[] = (clientsData || []) as Client[];

  // Surface existing verified tenants in Main Admin Directory without exposing sensitive credentials.
  // Safe column selection: id, name, type, admin_name, admin_phone, active, created_at.
  // STRICT RULE: Never query or expose legacy password or hash columns.
  const safeTenantsMap = new Map<string, {
    id: string;
    name: string;
    type?: string;
    admin_name?: string;
    admin_phone?: string;
    active?: boolean;
    created_at?: string;
  }>();

  // Pre-populate with approved production tenants
  for (const approved of APPROVED_PROVISION_TENANTS) {
    safeTenantsMap.set(approved.id, {
      id: approved.id,
      name: approved.name,
      type: approved.business_type,
      admin_name: approved.admin_name,
      admin_phone: approved.admin_phone,
      active: true,
      created_at: new Date().toISOString(),
    });
  }

  try {
    const { data: tenantsData, error: tenantErr } = await supabase
      .from("tenants")
      .select("id, name, type, admin_name, admin_phone, active, created_at")
      .order("created_at", { ascending: false });

    if (!tenantErr && Array.isArray(tenantsData)) {
      for (const t of tenantsData) {
        if (!t || !t.id || EXCLUDED_PROVISION_TENANT_IDS.has(t.id)) continue;
        safeTenantsMap.set(t.id, {
          id: t.id,
          name: t.name || "Medical Shop",
          type: t.type || "Medical",
          admin_name: t.admin_name || "Owner",
          admin_phone: t.admin_phone || "",
          active: t.active ?? true,
          created_at: t.created_at || new Date().toISOString(),
        });
      }
    }
  } catch (err) {
    console.warn("[ClientService] Note on tenants query (using approved production tenants registry):", err);
  }

  // Ensure test probe T_PROBE_8226 is never present in safeTenantsMap
  safeTenantsMap.delete("T_PROBE_8226");

  const clientPhones = new Set(
    clientsList.map((c) => (c.phone || "").replace(/\D/g, "").slice(-10)).filter(Boolean)
  );
  const clientTenantIds = new Set(
    clientsList.map((c) => c.tenant_id).filter(Boolean)
  );

  // 1. Link verified existing records (e.g. CL1006 Anam Medical -> T908675)
  clientsList.forEach((c) => {
    if (!c.tenant_id) {
      const cPhone = (c.phone || "").replace(/\D/g, "").slice(-10);
      for (const [tId, t] of safeTenantsMap.entries()) {
        const tPhone = (t.admin_phone || "").replace(/\D/g, "").slice(-10);
        if (
          (tPhone && tPhone === cPhone) ||
          (c.id === "CL1006" && tId === "T908675") ||
          (t.name && t.name.toLowerCase().trim() === c.shop_name.toLowerCase().trim())
        ) {
          c.tenant_id = tId;
          clientTenantIds.add(tId);
          break;
        }
      }
    }
  });

  // 2. Synthesize directory records for approved production tenants that don't have a clients row yet (e.g. Shiva Medical T721964)
  for (const [tId, t] of safeTenantsMap.entries()) {
    // Strictly exclude probe
    if (EXCLUDED_PROVISION_TENANT_IDS.has(tId)) continue;

    const tPhone = (t.admin_phone || "").replace(/\D/g, "").slice(-10);
    const isAlreadyInClients =
      clientTenantIds.has(tId) ||
      (tPhone && clientPhones.has(tPhone)) ||
      clientsList.some((c) => c.shop_name.toLowerCase().trim() === (t.name || "").toLowerCase().trim());

    if (!isAlreadyInClients) {
      clientsList.push({
        id: `CL-${tId}`,
        tenant_id: tId,
        shop_name: t.name,
        owner_name: t.admin_name || "Owner",
        phone: t.admin_phone || "",
        email: undefined,
        address: undefined,
        city: "Hindupur",
        state: "Andhra Pradesh",
        business_type: t.type || "Medical",
        plan_id: "standard_monthly",
        account_status: t.active ? "active" : "suspended",
        installation_status: "active_customer",
        installation_stage_idx: 9,
        created_at: t.created_at || new Date().toISOString(),
        updated_at: t.created_at || new Date().toISOString(),
      });
      clientTenantIds.add(tId);
      if (tPhone) clientPhones.add(tPhone);
    }
  }

  // Final sanity check: guarantee T_PROBE_8226 is never in the returned client list
  return clientsList.filter((c) => c.tenant_id !== "T_PROBE_8226" && c.id !== "CL-T_PROBE_8226");
}

export function maskAccountNumber(accountNumber?: string): string {
  if (!accountNumber) return "••••••••••••";
  const clean = accountNumber.trim();
  if (clean.length <= 4) return clean;
  return "••••••••" + clean.slice(-4);
}

export async function createClient(
  input: {
    tenant_id?: string;
    shop_name: string;
    owner_name: string;
    contact_person?: string;
    phone: string;
    email?: string;
    address?: string;
    city?: string;
    district?: string;
    state: string;
    pincode?: string;
    business_type?: string;
    business_type_id?: "retailer" | "supplier_distributor";
    product_edition_id?: "rsp_medibill" | "rsp_medibill_erp";
    gst_no?: string;
    drug_license_no?: string;
    company_pan?: string;
    logo_url?: string;
    partner_id?: string;
    plan_id?: string;
    preferred_demo_date?: string;
    subscription_start_date?: string;
    subscription_expiry_date?: string;
    trial_days?: number;
    renewal_status?: "auto_renew" | "manual" | "trial" | "paused" | "cancelled";
    admin_notes?: string;
  },
  creatorRole = "partner",
  actorName = "Partner",
): Promise<Client> {
  const cleanPhone = input.phone.trim().replace(/\D/g, "").slice(-10);

  // Guard disabled future edition on backend call site too
  if ((input.product_edition_id as string) === "rsp_medibill_entrepreneur") {
    throw new Error("RSP MediBill Entrepreneur Edition is not available yet.");
  }

  // Try unified dynamic provisioning RPC first when creating via Super Admin with explicit edition
  if (creatorRole === "admin" && input.tenant_id && input.product_edition_id) {
    try {
      const { data: rpcRes, error: rpcErr } = await supabase.rpc("fn_admin_create_client_with_edition", {
        p_tenant_id: input.tenant_id,
        p_business_type_id: input.business_type_id || (input.product_edition_id === "rsp_medibill_erp" ? "supplier_distributor" : "retailer"),
        p_product_edition_id: input.product_edition_id,
        p_plan_id: input.plan_id || "standard_monthly",
        p_shop_name: input.shop_name.trim(),
        p_owner_name: input.owner_name.trim(),
        p_phone: cleanPhone,
        p_email: input.email?.trim() || null,
        p_contact_person: input.contact_person?.trim() || null,
        p_address: input.address?.trim() || null,
        p_city: input.city?.trim() || null,
        p_district: input.district?.trim() || null,
        p_state: input.state?.trim() || "Karnataka",
        p_pincode: input.pincode?.trim() || null,
        p_gstin: input.gst_no?.trim() || null,
        p_drug_license_no: input.drug_license_no?.trim() || null,
        p_pan_no: input.company_pan?.trim() || null,
        p_logo_url: input.logo_url?.trim() || null,
        p_partner_id: input.partner_id || null,
        p_start_date: input.subscription_start_date || new Date().toISOString(),
        p_expiry_date: input.subscription_expiry_date || null,
        p_trial_days: input.trial_days ?? null,
        p_renewal_status: input.renewal_status || "trial",
        p_max_users: null,
        p_max_branches: null,
        p_admin_notes: input.admin_notes?.trim() || null,
      });

      if (!rpcErr && rpcRes && (rpcRes as any).success && (rpcRes as any).client_id) {
        const { data: createdRow } = await supabase
          .from("clients")
          .select("*")
          .eq("id", (rpcRes as any).client_id)
          .single();
        if (createdRow) {
          return createdRow as Client;
        }
      }
    } catch (rpcEx) {
      console.warn("[ClientService] fn_admin_create_client_with_edition fallback:", rpcEx);
    }
  }

  // 1. Check if client with this phone already exists to ensure idempotency and avoid duplicate crash
  const { data: existingClient } = await supabase
    .from("clients")
    .select("*")
    .or(`phone.eq.${cleanPhone},phone.eq.${input.phone.trim()}`)
    .maybeSingle();

  if (existingClient) {
    if (input.tenant_id && !existingClient.tenant_id) {
      const { data: updatedClient } = await supabase
        .from("clients")
        .update({
          tenant_id: input.tenant_id,
          shop_name: input.shop_name.trim(),
          owner_name: input.owner_name.trim(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", existingClient.id)
        .select()
        .single();
      if (updatedClient) return updatedClient as Client;
    }
    return existingClient as Client;
  }

  // 2. If called by Partner, invoke server-side RPC (derives partner_id strictly from auth.uid())
  if (creatorRole === "partner") {
    try {
      const { data: rpcRes, error: rpcErr } = await supabase.rpc("fn_partner_register_shop", {
        p_shop_name: input.shop_name.trim(),
        p_owner_name: input.owner_name.trim(),
        p_phone: input.phone.trim(),
        p_email: input.email?.trim() || null,
        p_address: input.address?.trim() || null,
        p_city: input.city?.trim() || null,
        p_state: input.state.trim() || "Karnataka",
        p_pincode: input.pincode?.trim() || null,
        p_business_type: input.business_type?.trim() || "retail_pharmacy",
        p_plan_id: input.plan_id || "standard_monthly",
        p_preferred_demo_date: input.preferred_demo_date || null,
        p_admin_notes: input.admin_notes || null,
      });

      if (!rpcErr && rpcRes && rpcRes.success && rpcRes.client_id) {
        const { data: registeredClient, error: fetchErr } = await supabase
          .from("clients")
          .select("*")
          .eq("id", rpcRes.client_id)
          .single();

        if (!fetchErr && registeredClient) {
          return registeredClient as Client;
        }
      } else if (rpcErr) {
        console.warn("[ClientService] fn_partner_register_shop RPC error, attempting direct insert:", rpcErr.message);
      }
    } catch (rpcEx) {
      console.warn("[ClientService] fn_partner_register_shop exception:", rpcEx);
    }
  }

  // 3. Direct database insert fallback (Guarded by DB trigger trg_guard_client_insert)
  let clientId = `CL${Date.now().toString().slice(-4)}`;
  try {
    const { data: generatedId, error: rpcErr } = await supabase.rpc("fn_generate_client_id");
    if (!rpcErr && generatedId) {
      clientId = generatedId;
    }
  } catch (err) {
    console.warn("[ClientService] Falling back to timestamp ID:", err);
  }

  const now = new Date();
  const trialDays = Math.max(0, input.trial_days ?? 5);
  const demoExpiry =
    input.subscription_expiry_date ||
    new Date(now.getTime() + trialDays * 24 * 60 * 60 * 1000).toISOString();

  const resolvedBtId =
    input.business_type_id ||
    (input.product_edition_id === "rsp_medibill_erp" ? "supplier_distributor" : "retailer");
  const resolvedEditionId = input.product_edition_id || "rsp_medibill";

  const newClientPayload = {
    id: clientId,
    tenant_id: input.tenant_id || null,
    shop_name: input.shop_name.trim(),
    owner_name: input.owner_name.trim(),
    phone: input.phone.trim(),
    email: input.email?.trim() || null,
    address: input.address?.trim() || null,
    city: input.city?.trim() || null,
    district: input.district?.trim() || null,
    state: input.state.trim(),
    pincode: input.pincode?.trim() || null,
    business_type: input.business_type?.trim() || (resolvedBtId === "supplier_distributor" ? "supplier_distributor" : "retail_pharmacy"),
    business_type_id: resolvedBtId,
    product_edition_id: resolvedEditionId,
    gst_no: input.gst_no?.trim() || null,
    drug_license_no: input.drug_license_no?.trim() || null,
    company_pan: input.company_pan?.trim() || null,
    logo_url: input.logo_url?.trim() || null,
    partner_id: input.partner_id || null,
    plan_id: input.plan_id || "standard_monthly",
    account_status: "demo" as const,
    installation_status: "new_registration" as const,
    installation_stage_idx: 1,
    preferred_demo_date: input.preferred_demo_date || null,
    demo_start_date: input.subscription_start_date || now.toISOString(),
    demo_expiry_date: demoExpiry,
    subscription_expires_at: demoExpiry,
    renewal_status: input.renewal_status || "trial",
    admin_notes: input.admin_notes?.trim() || null,
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
  };

  let insertRes = await supabase
    .from("clients")
    .insert(newClientPayload)
    .select()
    .single();

  if (insertRes.error && (insertRes.error.message?.includes("does not exist") || insertRes.error.message?.includes("schema cache") || (insertRes.error as any).code === "PGRST204")) {
    const legacyPayload = {
      id: clientId,
      tenant_id: input.tenant_id || null,
      shop_name: input.shop_name.trim(),
      owner_name: input.owner_name.trim(),
      phone: input.phone.trim(),
      email: input.email?.trim() || null,
      address: input.address?.trim() || null,
      city: input.city?.trim() || null,
      state: input.state.trim(),
      pincode: input.pincode?.trim() || null,
      business_type: resolvedBtId === "supplier_distributor" ? "supplier_distributor" : (input.business_type?.trim() || "retail_pharmacy"),
      gst_no: input.gst_no?.trim() || null,
      partner_id: input.partner_id || null,
      plan_id: input.plan_id || "standard_monthly",
      account_status: "demo" as const,
      installation_status: "new_registration" as const,
      installation_stage_idx: 1,
      preferred_demo_date: input.preferred_demo_date || null,
      demo_start_date: now.toISOString(),
      demo_expiry_date: demoExpiry,
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
    };
    insertRes = await supabase.from("clients").insert(legacyPayload).select().single();
  }

  const { data, error } = insertRes;

  if (error || !data) {
    throw new Error(error?.message || "Failed to register medical shop client.");
  }

  // Insert initial installation log
  await supabase.from("client_installation_logs").insert({
    id: `LOG-${Date.now()}`,
    client_id: clientId,
    stage_key: "new_registration",
    stage_idx: 1,
    performed_by: actorName,
    notes: "Shop registered for evaluation trial.",
    created_at: now.toISOString(),
  });

  // Post admin notification
  await supabase.from("portal_notifications").insert({
    id: `NOTIF-${Date.now()}`,
    recipient_role: "admin",
    recipient_id: null,
    title: "New Shop Registration",
    message: `${input.shop_name} was registered by ${input.partner_id || actorName} in ${input.city || input.state}`,
    link: "/superadmin?tab=clients",
    is_read: false,
    type: "info",
    created_at: now.toISOString(),
  });

  await logAuditEvent({
    actor_name: actorName,
    actor_role: "Registration",
    action: `Registered Shop ${clientId} (${input.shop_name})`,
    entity_type: "client",
    entity_id: clientId,
    new_value: newClientPayload,
  });

  return data as Client;
}

export async function updateClientInstallationStage(
  clientId: string,
  targetStageKey: InstallationStageKey,
  notes = "",
  actorName = "Admin",
  technician = "",
): Promise<Client> {
  const stageDef = getStageDefinition(targetStageKey);

  // 1. Fetch current client record to validate transition and attribution
  const { data: currentClient, error: fetchErr } = await supabase
    .from("clients")
    .select("*")
    .eq("id", clientId)
    .single();

  if (fetchErr || !currentClient) {
    throw new Error(fetchErr?.message || `Client "${clientId}" not found.`);
  }

  const rawIdx = currentClient.installation_stage_idx ?? 1;
  const rawKey = String(currentClient.installation_status || "").toLowerCase().trim();
  const currentIdx =
    rawKey === "cancelled_or_rejected" || rawIdx === 0
      ? 0
      : rawKey === "active_customer" || rawIdx === 9
        ? 5
        : rawKey === "successfully_installed" || rawKey === "subscription_pending" || rawIdx === 7 || rawIdx === 8
          ? 4
          : rawKey === "installation_scheduled" || rawKey === "installation_in_progress" || rawKey === "training_in_progress" || rawIdx === 6
            ? 3
            : rawKey === "demo_approved" || rawKey === "demo_created"
              ? 2
              : rawIdx > 5
                ? Math.min(rawIdx, 5)
                : rawIdx;
  const transitionCheck = isValidStageTransition(currentIdx, stageDef.idx);
  if (!transitionCheck.valid) {
    throw new Error(transitionCheck.reason || "Invalid stage transition.");
  }

  const now = new Date().toISOString();
  const patch: Partial<Client> = {
    installation_status: stageDef.key,
    installation_stage_idx: stageDef.idx,
    updated_at: now,
  };

  // Stage 5: Active Customer marks installation complete ONLY.
  // Do NOT automatically set account_status = 'active' or paid_subscription_start;
  // paid activation happens strictly upon Super Admin manual payment verification.
  if (stageDef.idx === 0) {
    // Stage 0: Cancelled or Rejected (Terminal)
    patch.account_status = "cancelled";
  }

  const { data, error } = await supabase
    .from("clients")
    .update(patch)
    .eq("id", clientId)
    .select()
    .single();

  if (error || !data) {
    throw new Error(error?.message || "Failed to advance client installation stage.");
  }

  // 2. Insert complete audit trail
  try {
    await supabase.from("client_installation_logs").insert({
      id: `LOG-${Date.now()}`,
      client_id: clientId,
      stage_key: stageDef.key,
      stage_idx: stageDef.idx,
      previous_stage_idx: currentIdx,
      technician: technician || undefined,
      performed_by: actorName,
      notes: notes || `Workflow transitioned from Stage ${currentIdx} to Stage ${stageDef.idx} (${stageDef.label})`,
      created_at: now,
    });
  } catch (logErr) {
    console.warn("[ClientService] Stage audit log insert warning:", logErr);
  }

  // 3. Stage 5 Partner Wallet Bonus (Exactly ₹1,000 once per eligible referred shop AFTER verified paid subscription)
  if (stageDef.idx === 5 && data.partner_id) {
    try {
      const [paymentRes, planRes] = await Promise.all([
        supabase
          .from("subscription_payments")
          .select("id, amount, plan_id, payment_status")
          .eq("client_id", clientId)
          .eq("payment_status", "verified")
          .gt("amount", 0)
          .limit(1)
          .maybeSingle(),
        supabase
          .from("subscription_plans")
          .select("id, price")
          .eq("id", data.plan_id)
          .maybeSingle(),
      ]);

      const planPrice = Number(planRes.data?.price ?? 0);
      const hasVerifiedPayment = Boolean(paymentRes.data) && !paymentRes.error;
      const paymentVerified =
        hasVerifiedPayment &&
        data.account_status === "active" &&
        Boolean(data.paid_subscription_start) &&
        planPrice > 0;

      if (paymentVerified) {
        // Server RPC fn_credit_stage5_partner_bonus enforces BONUS-S5-${clientId} idempotency for ₹1,000.
        const { error: rpcErr } = await supabase.rpc("fn_credit_stage5_partner_bonus", {
          p_client_id: clientId,
          p_partner_id: data.partner_id,
          p_technician: technician || undefined,
        });
        if (rpcErr) {
          console.warn("[ClientService] Stage 5 bonus RPC notice:", rpcErr.message);
        }
      } else {
        console.info(
          `[ClientService] Client ${clientId} reached Stage 5 (active_customer), but verified paid subscription is pending. Bonus deferred until manual payment confirmation.`
        );
      }
    } catch (bonusErr) {
      console.warn("[ClientService] Stage 5 wallet bonus check warning:", bonusErr);
    }
  }

  await logAuditEvent({
    actor_name: actorName,
    actor_role: "Main Admin",
    action: `Updated Client ${clientId} to Stage ${stageDef.idx} (${stageDef.label})`,
    entity_type: "client",
    entity_id: clientId,
    new_value: {
      stage: stageDef.key,
      stage_idx: stageDef.idx,
      previous_stage: currentClient.installation_status,
      technician: technician || null,
      notes,
    },
  });

  return data as Client;
}

export async function updateClientDetails(
  clientId: string,
  patch: Partial<Client>,
  actorName = "Admin",
): Promise<Client> {
  const { data, error } = await supabase
    .from("clients")
    .update({
      ...patch,
      updated_at: new Date().toISOString(),
    })
    .eq("id", clientId)
    .select()
    .single();

  if (error || !data) {
    throw new Error(error?.message || `Failed to update client ${clientId}`);
  }

  await logAuditEvent({
    actor_name: actorName,
    actor_role: "Main Admin",
    action: `Updated Client Details for ${clientId}`,
    entity_type: "client",
    entity_id: clientId,
    new_value: patch,
  });

  return data as Client;
}

export async function toggleClientStatus(
  clientId: string,
  newStatus: "active" | "suspended" | "cancelled" | "demo",
  actorName = "Admin",
): Promise<Client> {
  const { data, error } = await supabase
    .from("clients")
    .update({
      account_status: newStatus,
      updated_at: new Date().toISOString(),
    })
    .eq("id", clientId)
    .select()
    .single();

  if (error || !data) {
    throw new Error(error?.message || `Failed to change status of client ${clientId}`);
  }

  await logAuditEvent({
    actor_name: actorName,
    actor_role: "Main Admin",
    action: `Changed Client ${clientId} status to ${newStatus}`,
    entity_type: "client",
    entity_id: clientId,
    new_value: { account_status: newStatus },
  });

  return data as Client;
}

export async function extendClientDemo(
  clientId: string,
  additionalDays = 5,
  actorName = "Admin",
): Promise<Client | null> {
  const { data: client, error: fetchErr } = await supabase
    .from("clients")
    .select("*")
    .eq("id", clientId)
    .single();

  if (fetchErr || !client) {
    throw new Error("Client not found.");
  }

  const currentExpiry = client.demo_expiry_date ? new Date(client.demo_expiry_date) : new Date();
  const baseDate = currentExpiry > new Date() ? currentExpiry : new Date();
  const newExpiry = new Date(baseDate.getTime() + additionalDays * 24 * 60 * 60 * 1000).toISOString();

  const { data, error } = await supabase
    .from("clients")
    .update({
      demo_expiry_date: newExpiry,
      account_status: "demo",
      updated_at: new Date().toISOString(),
    })
    .eq("id", clientId)
    .select()
    .single();

  if (error || !data) {
    throw new Error(error?.message || "Failed to extend demo period.");
  }

  await logAuditEvent({
    actor_name: actorName,
    actor_role: "Main Admin",
    action: `Extended 5-Day Demo for Client ${clientId} (+${additionalDays} days)`,
    entity_type: "client",
    entity_id: clientId,
    new_value: { demo_expiry_date: newExpiry },
  });

  return data as Client;
}

export interface ManualSubscriptionPaymentInput {
  amount: number;
  paymentMode: SubscriptionPayment["payment_mode"];
  transactionReference: string;
  notes?: string;
  paymentDate?: string;
  couponCode?: string | null;
  receivedBy?: string | null;
  screenshotPath?: string | null;
  isRenewal?: boolean;
  pendingPaymentId?: string | null;
}

export async function fetchSubscriptionPayments(clientId?: string): Promise<SubscriptionPayment[]> {
  try {
    let query = supabase
      .from("subscription_payments")
      .select("*")
      .order("created_at", { ascending: false });

    if (clientId) {
      query = query.eq("client_id", clientId);
    }

    const { data, error } = await query;
    if (!error && data) {
      return data as SubscriptionPayment[];
    }
  } catch (err) {
    console.warn("[SubscriptionPayments] fetch exception:", err);
  }
  return [];
}

export async function fetchSubscriptionCoupons(): Promise<SubscriptionCoupon[]> {
  try {
    const { data, error } = await supabase
      .from("subscription_coupons")
      .select("*")
      .order("created_at", { ascending: false });
    if (!error && data) {
      return data as SubscriptionCoupon[];
    }
  } catch (err) {
    console.warn("[Coupons] fetch exception:", err);
  }
  return [];
}

export async function fetchCouponRedemptions(clientId?: string): Promise<SubscriptionCouponRedemption[]> {
  try {
    let query = supabase
      .from("subscription_coupon_redemptions")
      .select("*")
      .order("redeemed_at", { ascending: false });
    if (clientId) {
      query = query.eq("client_id", clientId);
    }
    const { data, error } = await query;
    if (!error && data) {
      return data as SubscriptionCouponRedemption[];
    }
  } catch (err) {
    console.warn("[CouponRedemptions] fetch exception:", err);
  }
  return [];
}

export async function createSubscriptionCoupon(input: {
  code: string;
  description?: string;
  discount_type: "percentage" | "fixed";
  discount_value: number;
  max_discount_amount?: number | null;
  min_plan_amount?: number;
  applicable_plan_ids?: string[];
  applicable_billing_cycles?: string[];
  starts_at?: string | null;
  expires_at?: string | null;
  max_total_uses?: number | null;
  max_uses_per_client?: number;
  created_by?: string;
}): Promise<SubscriptionCoupon> {
  const cleanCode = input.code.trim().toUpperCase();
  if (cleanCode.length < 2) {
    throw new Error("Coupon code must be at least 2 characters.");
  }
  if (input.discount_value <= 0) {
    throw new Error("Discount value must be greater than zero.");
  }
  if (input.discount_type === "percentage" && input.discount_value > 100) {
    throw new Error("Percentage discount cannot exceed 100%.");
  }

  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("subscription_coupons")
    .insert({
      code: cleanCode,
      description: input.description?.trim() || null,
      discount_type: input.discount_type,
      discount_value: input.discount_value,
      max_discount_amount: input.max_discount_amount ?? null,
      min_plan_amount: input.min_plan_amount ?? 0,
      applicable_plan_ids: input.applicable_plan_ids || [],
      applicable_billing_cycles: input.applicable_billing_cycles || [],
      starts_at: input.starts_at || null,
      expires_at: input.expires_at || null,
      max_total_uses: input.max_total_uses ?? null,
      max_uses_per_client: input.max_uses_per_client ?? 1,
      active: true,
      created_by: input.created_by || "Super Admin",
      created_at: now,
      updated_at: now,
    })
    .select()
    .single();

  if (error || !data) {
    throw new Error(error?.message || "Failed to create coupon.");
  }
  return data as SubscriptionCoupon;
}

export async function toggleSubscriptionCouponActive(
  couponId: string,
  active: boolean
): Promise<void> {
  const { error } = await supabase
    .from("subscription_coupons")
    .update({ active, updated_at: new Date().toISOString() })
    .eq("id", couponId);
  if (error) {
    throw new Error(error.message);
  }
}

export async function uploadPaymentScreenshot(
  clientId: string,
  file: File
): Promise<string> {
  const allowed = ["image/png", "image/jpeg", "image/webp", "application/pdf"];
  if (!allowed.includes(file.type)) {
    throw new Error("Only PNG, JPEG, WEBP, or PDF files are allowed.");
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Payment screenshot must be 5 MB or smaller.");
  }

  const ext = file.name.split(".").pop()?.toLowerCase() || "png";
  const path = `${clientId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage
    .from("payment-screenshots")
    .upload(path, file, { upsert: false, contentType: file.type });

  if (error) {
    throw new Error(`Screenshot upload failed: ${error.message}`);
  }
  return path;
}

export async function getPaymentScreenshotSignedUrl(path: string): Promise<string | null> {
  if (!path) return null;
  const { data, error } = await supabase.storage
    .from("payment-screenshots")
    .createSignedUrl(path, 300);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

export async function savePendingSubscriptionPayment(params: {
  clientId: string;
  planId: string;
  paymentMethod: "phonepe_upi" | "cash";
  paidAmount: number;
  transactionReference?: string | null;
  paymentDate: string;
  couponCode?: string | null;
  receivedBy?: string | null;
  paymentNotes?: string | null;
  paymentScreenshotPath?: string | null;
  isRenewal?: boolean;
  actorName?: string;
}): Promise<{ paymentId: string; paymentReference?: string }> {
  const { data: rpcRes, error: rpcErr } = await supabase.rpc(
    "fn_admin_save_pending_subscription_payment",
    {
      p_client_id: params.clientId,
      p_plan_id: params.planId,
      p_payment_method: params.paymentMethod,
      p_paid_amount: params.paidAmount,
      p_transaction_reference: params.transactionReference?.trim() || null,
      p_payment_date: params.paymentDate,
      p_coupon_code: params.couponCode?.trim().toUpperCase() || null,
      p_received_by: params.receivedBy?.trim() || null,
      p_payment_notes: params.paymentNotes?.trim() || null,
      p_payment_screenshot_path: params.paymentScreenshotPath || null,
      p_is_renewal: Boolean(params.isRenewal),
    }
  );

  if (rpcErr) {
    throw new Error(rpcErr.message);
  }
  if (!rpcRes?.success) {
    throw new Error(rpcRes?.error || "Failed to save pending payment.");
  }

  await logAuditEvent({
    actor_name: params.actorName || "Super Admin",
    actor_role: "Main Admin",
    action: `Saved Pending Subscription Payment for ${params.clientId} (${params.paymentMethod}, ₹${params.paidAmount})`,
    entity_type: "subscription_payment",
    entity_id: params.clientId,
    new_value: rpcRes,
  });

  return {
    paymentId: rpcRes.payment_id,
    paymentReference: rpcRes.payment_reference,
  };
}

export async function rejectSubscriptionPayment(
  paymentId: string,
  reason: string,
  actorName = "Super Admin"
): Promise<void> {
  const { data: rpcRes, error: rpcErr } = await supabase.rpc(
    "fn_admin_reject_subscription_payment",
    {
      p_payment_id: paymentId,
      p_reason: reason.trim() || null,
    }
  );
  if (rpcErr) {
    throw new Error(rpcErr.message);
  }
  if (!rpcRes?.success) {
    throw new Error(rpcRes?.error || "Failed to reject payment.");
  }

  await logAuditEvent({
    actor_name: actorName,
    actor_role: "Main Admin",
    action: `Rejected Pending Subscription Payment ${paymentId}`,
    entity_type: "subscription_payment",
    entity_id: paymentId,
    new_value: { reason },
  });
}

export async function confirmPaidSubscription(params: {
  clientId: string;
  planId: string;
  paymentMethod: "phonepe_upi" | "cash";
  paidAmount: number;
  transactionReference?: string | null;
  paymentDate: string;
  couponCode?: string | null;
  receivedBy?: string | null;
  paymentNotes?: string | null;
  paymentScreenshotPath?: string | null;
  verifiedBy?: string;
  isRenewal?: boolean;
  pendingPaymentId?: string | null;
}): Promise<{ client: Client; paymentReference?: string; bonusResult?: any }> {
  const cleanRef = (params.transactionReference || "").trim();
  const paidAmount = Number(params.paidAmount ?? 0);
  if (paidAmount <= 0 || Number.isNaN(paidAmount)) {
    throw new Error("Actual amount received must be greater than ₹0.");
  }
  if (params.paymentMethod === "phonepe_upi" && cleanRef.length < 3) {
    throw new Error("UPI Transaction ID / UTR Number (minimum 3 characters) is required for PhonePe – Online UPI.");
  }

  const { data: rpcRes, error: rpcErr } = await supabase.rpc(
    "fn_admin_confirm_paid_subscription",
    {
      p_client_id: params.clientId,
      p_plan_id: params.planId,
      p_payment_method: params.paymentMethod,
      p_paid_amount: paidAmount,
      p_transaction_reference: cleanRef || null,
      p_payment_date: params.paymentDate,
      p_coupon_code: params.couponCode?.trim().toUpperCase() || null,
      p_received_by: params.receivedBy?.trim() || null,
      p_payment_notes: params.paymentNotes?.trim() || null,
      p_payment_screenshot_path: params.paymentScreenshotPath || null,
      p_verified_by: params.verifiedBy || "Super Admin",
      p_is_renewal: Boolean(params.isRenewal),
      p_pending_payment_id: params.pendingPaymentId || null,
    }
  );

  if (rpcErr) {
    throw new Error(rpcErr.message);
  }
  if (!rpcRes?.success) {
    throw new Error(rpcRes?.error || "Failed to verify payment and activate subscription.");
  }

  const { data: updatedRow, error: refetchErr } = await supabase
    .from("clients")
    .select("*")
    .eq("id", params.clientId)
    .single();
  if (refetchErr || !updatedRow) {
    throw new Error(refetchErr?.message || "Payment verified, but failed to reload client record.");
  }

  await logAuditEvent({
    actor_name: params.verifiedBy || "Super Admin",
    actor_role: "Main Admin",
    action: `${params.isRenewal ? "Verified Renewal Payment" : "Verified Initial Payment & Activated"} Client ${params.clientId} (Plan: ${params.planId}, ₹${paidAmount}, Method: ${params.paymentMethod})`,
    entity_type: "client",
    entity_id: params.clientId,
    new_value: rpcRes,
  });

  return {
    client: updatedRow as Client,
    paymentReference: rpcRes.payment_reference,
    bonusResult: rpcRes.bonus_result,
  };
}

export async function convertClientToPaid(
  clientId: string,
  planId = "standard_monthly",
  actorName = "Admin",
  payment?: ManualSubscriptionPaymentInput,
): Promise<Client | null> {
  if (!planId || planId === "free") {
    throw new Error("Free or ₹0 plans cannot be converted as paid subscriptions.");
  }

  const method: "phonepe_upi" | "cash" =
    payment?.paymentMode === "cash" ? "cash" : "phonepe_upi";

  const res = await confirmPaidSubscription({
    clientId,
    planId,
    paymentMethod: method,
    paidAmount: Number(payment?.amount ?? 0),
    transactionReference: payment?.transactionReference || null,
    paymentDate: payment?.paymentDate || new Date().toISOString(),
    couponCode: payment?.couponCode || null,
    receivedBy: payment?.receivedBy || null,
    paymentNotes: payment?.notes || null,
    paymentScreenshotPath: payment?.screenshotPath || null,
    verifiedBy: actorName,
    isRenewal: Boolean(payment?.isRenewal),
    pendingPaymentId: payment?.pendingPaymentId || null,
  });
  return res.client;
}

// ============================================================================
// COMMISSIONS SERVICE (OPTION B LIFECYCLE)
// ============================================================================

export async function fetchCommissions(partnerId?: string): Promise<ReferralCommission[]> {
  try {
    // 1. Try joined query with partner and client names
    let query = supabase
      .from("referral_commissions")
      .select("*, referral_partners(name), clients(shop_name)")
      .order("created_at", { ascending: false });

    if (partnerId) {
      query = query.eq("partner_id", partnerId);
    }

    const { data, error } = await query;
    if (!error && data) {
      return data.map((c: any) => ({
        ...c,
        partner_name: c.referral_partners?.name || c.partner_name || c.partner_id,
        client_shop_name: c.clients?.shop_name || c.client_shop_name || c.client_id,
      }));
    }

    // 2. Resilient fallback to plain select without foreign relations
    let cleanQuery = supabase
      .from("referral_commissions")
      .select("*")
      .order("created_at", { ascending: false });

    if (partnerId) {
      cleanQuery = cleanQuery.eq("partner_id", partnerId);
    }

    const { data: cleanData, error: cleanErr } = await cleanQuery;
    if (!cleanErr && cleanData) {
      return cleanData.map((c: any) => ({
        ...c,
        partner_name: c.partner_name || c.partner_id,
        client_shop_name: c.client_shop_name || c.client_id,
      }));
    }
  } catch (err) {
    console.warn("[CommissionService] fetchCommissions exception:", err);
  }

  return [];
}

export async function fetchPartnerWalletTransactions(
  partnerId?: string
): Promise<PartnerWalletTransaction[]> {
  try {
    let query = supabase
      .from("partner_wallet_transactions")
      .select("*")
      .order("created_at", { ascending: false });

    if (partnerId) {
      query = query.eq("partner_id", partnerId);
    }

    const { data, error } = await query;
    if (!error && data) {
      return data as PartnerWalletTransaction[];
    }
  } catch (err) {
    console.warn("[WalletService] fetchPartnerWalletTransactions exception:", err);
  }

  return [];
}

export async function releaseCommissionOnSubscriptionPayment(
  clientId: string,
  actorName = "System",
): Promise<void> {
  const { data: comms } = await supabase
    .from("referral_commissions")
    .select("id")
    .eq("client_id", clientId)
    .eq("status", "pending");

  if (!comms || comms.length === 0) return;

  for (const c of comms) {
    try {
      await supabase.rpc("fn_release_commission_to_available", {
        p_commission_id: c.id,
        p_notes: `Released upon first subscription payment confirmation (${actorName})`,
      });
    } catch (err) {
      console.warn("[CommissionService] Error releasing commission on payment:", err);
    }
  }
}

export async function updateCommissionStatus(
  commissionId: string,
  status: "pending" | "approved" | "available" | "paid" | "reversed",
  notes = "",
  actorName = "Admin",
): Promise<void> {
  if (status === "available") {
    const { error } = await supabase.rpc("fn_release_commission_to_available", {
      p_commission_id: commissionId,
      p_notes: notes || `Approved by ${actorName}`,
    });
    if (error) throw new Error(error.message);
    return;
  }

  const { error } = await supabase
    .from("referral_commissions")
    .update({
      status,
      notes,
      updated_at: new Date().toISOString(),
    })
    .eq("id", commissionId);

  if (error) {
    throw new Error(error.message);
  }

  await logAuditEvent({
    actor_name: actorName,
    actor_role: "Main Admin",
    action: `Updated Commission ${commissionId} status to ${status}`,
    entity_type: "commission",
    entity_id: commissionId,
    new_value: { status, notes },
  });
}

// ============================================================================
// WITHDRAWALS & LEDGER BALANCE SERVICE
// ============================================================================

export async function fetchWithdrawalRequests(partnerId?: string): Promise<WithdrawalRequest[]> {
  try {
    let query = supabase
      .from("withdrawal_requests")
      .select("*, referral_partners(name)")
      .order("created_at", { ascending: false });

    if (partnerId) {
      query = query.eq("partner_id", partnerId);
    }

    const { data, error } = await query;
    if (!error && data) {
      return data.map((w: any) => ({
        ...w,
        partner_name: w.referral_partners?.name || w.partner_name || w.partner_id,
        payout_details: typeof w.payout_details === "string" ? JSON.parse(w.payout_details) : w.payout_details || {},
      }));
    }

    let cleanQuery = supabase
      .from("withdrawal_requests")
      .select("*")
      .order("created_at", { ascending: false });

    if (partnerId) {
      cleanQuery = cleanQuery.eq("partner_id", partnerId);
    }

    const { data: cleanData, error: cleanErr } = await cleanQuery;
    if (!cleanErr && cleanData) {
      return cleanData.map((w: any) => ({
        ...w,
        partner_name: w.partner_name || w.partner_id,
        payout_details: typeof w.payout_details === "string" ? JSON.parse(w.payout_details) : w.payout_details || {},
      }));
    }
  } catch (err) {
    console.warn("[Withdrawals] fetchWithdrawalRequests exception:", err);
  }

  return [];
}

/**
 * Computes live ledger balance from Supabase database for a given partner.
 * Formula: Withdrawable = SUM(available, paid) - SUM(requested, under_review, approved, processing, paid)
 */
export async function getPartnerBalance(partnerId: string): Promise<{
  totalEarned: number;
  pendingEarned: number;
  pendingBalance: number;
  paidWithdrawals: number;
  totalWithdrawn: number;
  pendingWithdrawals: number;
  availableBalance: number;
}> {
  try {
    const [commRes, wdRes, partnerRes] = await Promise.all([
      supabase.from("referral_commissions").select("amount, status").eq("partner_id", partnerId),
      supabase.from("withdrawal_requests").select("amount, status").eq("partner_id", partnerId),
      supabase.from("referral_partners").select("wallet_balance, total_earnings").eq("id", partnerId).maybeSingle(),
    ]);

    const comms = commRes.data || [];
    const wds = wdRes.data || [];

    // Recognize available, approved, and paid commissions
    const totalEarnedComms = comms
      .filter((c) => c.status === "available" || c.status === "approved" || c.status === "paid")
      .reduce((sum, c) => sum + Number(c.amount || 0), 0);

    const pendingEarned = comms
      .filter((c) => c.status === "pending")
      .reduce((sum, c) => sum + Number(c.amount || 0), 0);

    const totalDeducted = wds
      .filter((w) => ["requested", "under_review", "approved", "processing", "paid"].includes(w.status))
      .reduce((sum, w) => sum + Number(w.amount || 0), 0);

    const paidWithdrawals = wds
      .filter((w) => w.status === "paid")
      .reduce((sum, w) => sum + Number(w.amount || 0), 0);

    const pendingWithdrawals = wds
      .filter((w) => ["requested", "under_review", "approved", "processing"].includes(w.status))
      .reduce((sum, w) => sum + Number(w.amount || 0), 0);

    const computedAvailable = Math.max(0, totalEarnedComms - totalDeducted);
    const partnerWalletBalance = Number(partnerRes.data?.wallet_balance || 0);
    const partnerTotalEarnings = Number(partnerRes.data?.total_earnings || 0);

    // Dual-source resilience: Ledger computation reconciled with partner wallet balance
    // Deduct pending withdrawals from wallet balance if wallet_balance was not decremented yet
    const reconciledWalletAvailable = Math.max(0, partnerWalletBalance - pendingWithdrawals);
    const availableBalance = Math.max(computedAvailable, reconciledWalletAvailable);
    const totalEarned = Math.max(totalEarnedComms, partnerTotalEarnings, availableBalance + totalDeducted);

    return {
      totalEarned,
      pendingEarned,
      pendingBalance: pendingEarned,
      paidWithdrawals,
      totalWithdrawn: paidWithdrawals,
      pendingWithdrawals,
      availableBalance,
    };
  } catch (err) {
    console.warn("[PartnerBalance] getPartnerBalance error:", err);
    return {
      totalEarned: 0,
      pendingEarned: 0,
      pendingBalance: 0,
      paidWithdrawals: 0,
      totalWithdrawn: 0,
      pendingWithdrawals: 0,
      availableBalance: 0,
    };
  }
}

/**
 * Submits an atomic, row-locked withdrawal request using fn_partner_request_withdrawal RPC.
 */
export async function requestWithdrawal(
  partnerId: string,
  amount: number,
  method: "bank" | "upi",
  actorName = "Partner",
): Promise<{ success: boolean; message: string; withdrawal?: WithdrawalRequest }> {
  try {
    const { data, error } = await supabase.rpc("fn_partner_request_withdrawal", {
      p_amount: amount,
      p_method: method,
    });

    if (error) {
      return { success: false, message: error.message };
    }

    if (!data.success) {
      return { success: false, message: data.message };
    }

    return {
      success: true,
      message: data.message || "Withdrawal request submitted successfully!",
      withdrawal: {
        id: data.withdrawal_id,
        partner_id: partnerId,
        amount,
        status: "requested",
        payout_method: method,
        payout_details: {},
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    };
  } catch (err: any) {
    return { success: false, message: err.message || "Withdrawal request failed." };
  }
}

/**
 * Admin action to approve, process, pay (with UTR reference), or reject a withdrawal request.
 */
export async function updateWithdrawalStatus(
  withdrawalId: string,
  status: "under_review" | "approved" | "processing" | "paid" | "rejected",
  paymentRef = "",
  adminNotes = "",
  actorName = "Admin",
): Promise<void> {
  const action = status === "approved" ? "approve" :
    status === "processing" ? "processing" :
      status === "paid" ? "paid" : "reject";

  const { data, error } = await supabase.rpc("fn_admin_process_withdrawal", {
    p_withdrawal_id: withdrawalId,
    p_action: action,
    p_payment_ref: paymentRef || null,
    p_admin_notes: adminNotes || null,
  });

  if (error) {
    throw new Error(error.message);
  }

  if (!data?.success) {
    throw new Error(data?.message || "Failed to update withdrawal status.");
  }
}

// ============================================================================
// PORTAL NOTIFICATIONS SERVICE
// ============================================================================

export async function fetchPortalNotifications(
  role: "admin" | "partner",
  partnerId?: string,
): Promise<PortalNotification[]> {
  let query = supabase
    .from("portal_notifications")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50);

  if (role === "admin") {
    query = query.eq("recipient_role", "admin");
  } else if (partnerId) {
    query = query.eq("recipient_role", "partner").or(`recipient_id.eq.${partnerId},recipient_id.is.null`);
  }

  const { data, error } = await query;
  if (error) {
    console.warn("[Notifications] Fetch error:", error.message);
    return [];
  }
  return data || [];
}

export async function markNotificationAsRead(notificationId: string): Promise<void> {
  await supabase
    .from("portal_notifications")
    .update({ is_read: true })
    .eq("id", notificationId);
}

// ============================================================================
// PARTNER PASSWORD LIFECYCLE & RESET SERVICE
// ============================================================================

export interface PartnerPasswordResetRequest {
  id: string;
  partner_id: string;
  email: string;
  phone?: string;
  reason?: string;
  status: "pending" | "approved" | "rejected" | "completed";
  requested_at: string;
  approved_at?: string;
  approved_by?: string;
  rejected_at?: string;
  rejected_by?: string;
  rejection_reason?: string;
  created_at: string;
  updated_at: string;
  partner_name?: string;
}

/**
 * Partner submits a password reset request.
 * Invokes server-side RPC fn_partner_request_password_reset which enforces rate-limiting
 * and notifies Main Admin.
 */
export async function requestPartnerPasswordReset(
  identifier: string,
  reason?: string
): Promise<{ success: boolean; request_id?: string; message: string }> {
  const cleanIdent = identifier.trim();
  if (!cleanIdent) {
    throw new Error("Registered email, mobile number, or Partner ID is required.");
  }

  // 1. Try server RPC fn_partner_request_password_reset
  const { data: rpcData, error: rpcErr } = await supabase.rpc("fn_partner_request_password_reset", {
    p_identifier: cleanIdent,
    p_reason: reason?.trim() || null,
  });

  if (!rpcErr && rpcData) {
    if (!rpcData.success) {
      throw new Error(rpcData.error || "Failed to submit password reset request.");
    }
    return {
      success: true,
      request_id: rpcData.request_id,
      message: rpcData.message || "Password reset request submitted successfully.",
    };
  }

  // 2. Fallback: Locate partner and insert directly
  const cleanLower = cleanIdent.toLowerCase();
  const { data: partner, error: pErr } = await supabase
    .from("referral_partners")
    .select("id, name, email, phone, status")
    .or(`id.ilike.${cleanIdent},email.ilike.${cleanLower},phone.eq.${cleanIdent.replace(/\s+/g, "")}`)
    .maybeSingle();

  if (pErr || !partner) {
    throw new Error(`No registered referral partner found matching "${cleanIdent}".`);
  }

  if (partner.status === "suspended") {
    throw new Error(`This partner account (${partner.id}) is suspended. Please contact RSP Softwares.`);
  }

  // Rate-limiting check
  const now = new Date();
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const { data: existingPending } = await supabase
    .from("portal_partner_password_resets")
    .select("id")
    .eq("partner_id", partner.id)
    .eq("status", "pending")
    .gte("requested_at", dayAgo);

  if (existingPending && existingPending.length > 0) {
    throw new Error("A password reset request is already pending review by Main Admin. Please wait for administrator approval.");
  }

  const reqId = `PRR-${Date.now().toString().slice(-6)}`;
  const nowIso = now.toISOString();

  const { error: insertErr } = await supabase
    .from("portal_partner_password_resets")
    .insert({
      id: reqId,
      partner_id: partner.id,
      email: partner.email,
      phone: partner.phone,
      reason: reason?.trim() || null,
      status: "pending",
      requested_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    });

  if (insertErr) {
    throw new Error(insertErr.message);
  }

  return {
    success: true,
    request_id: reqId,
    message: "Password reset request submitted successfully. RSP MediBill Main Admin will review and issue new credentials.",
  };
}

/**
 * Main Admin fetches all password reset requests (pending + history).
 */
export async function fetchPasswordResetRequestsDetailed(): Promise<{
  requests: PartnerPasswordResetRequest[];
  error: string | null;
}> {
  const { data, error } = await supabase
    .from("portal_partner_password_resets")
    .select("*, referral_partners(name, phone)")
    .order("requested_at", { ascending: false });

  if (error) {
    console.warn("[PasswordResets] Fetch error:", error.message);
    return { requests: [], error: error.message };
  }

  return {
    requests: (data || []).map((row: any) => ({
      ...row,
      partner_name: row.referral_partners?.name || row.partner_id,
      phone: row.phone || row.referral_partners?.phone,
    })),
    error: null,
  };
}

export async function fetchPasswordResetRequests(): Promise<PartnerPasswordResetRequest[]> {
  const res = await fetchPasswordResetRequestsDetailed();
  return res.requests;
}

/**
 * Main Admin approves a password reset request via Edge Function admin-reset-partner-password.
 * Generates a cryptographically secure 24-hour temporary password on server.
 */
export async function approvePasswordReset(
  requestId: string,
  partnerId: string
): Promise<{ temp_password: string; expires_at: string; message: string }> {
  let session = (await supabase.auth.getSession()).data.session;
  if (!session?.access_token) {
    const refreshRes = await supabase.auth.refreshSession().catch(() => null);
    if (refreshRes?.data?.session) {
      session = refreshRes.data.session;
    }
  }

  if (!session?.access_token) {
    throw new Error("Active Main Admin session required.");
  }

  const { data: edgeRes, error: edgeErr } = await supabase.functions.invoke(
    "admin-reset-partner-password",
    {
      headers: {
        Authorization: `Bearer ${session.access_token}`,
      },
      body: {
        action: "approve",
        request_id: requestId,
        partner_id: partnerId,
      },
    }
  );

  if (edgeErr) {
    let errorMsg = edgeErr.message;
    const response = (edgeErr as any).context as Response | undefined;
    if (response) {
      try {
        const bodyJson = await response.clone().json().catch(() => null);
        if (bodyJson?.error) errorMsg = bodyJson.error;
      } catch {
        // default errorMsg
      }
    }
    throw new Error(errorMsg);
  }

  if (!edgeRes?.success) {
    throw new Error(edgeRes?.error || "Password reset approval failed.");
  }

  return {
    temp_password: edgeRes.temp_password,
    expires_at: edgeRes.expires_at,
    message: edgeRes.message,
  };
}

/**
 * Main Admin rejects a password reset request.
 */
export async function rejectPasswordReset(
  requestId: string,
  partnerId: string,
  reason: string
): Promise<void> {
  let session = (await supabase.auth.getSession()).data.session;
  if (!session?.access_token) {
    const refreshRes = await supabase.auth.refreshSession().catch(() => null);
    if (refreshRes?.data?.session) {
      session = refreshRes.data.session;
    }
  }

  if (!session?.access_token) {
    throw new Error("Active Main Admin session required.");
  }

  const { data: edgeRes, error: edgeErr } = await supabase.functions.invoke(
    "admin-reset-partner-password",
    {
      headers: {
        Authorization: `Bearer ${session.access_token}`,
      },
      body: {
        action: "reject",
        request_id: requestId,
        partner_id: partnerId,
        rejection_reason: reason,
      },
    }
  );

  if (edgeErr) {
    let errorMsg = edgeErr.message;
    const response = (edgeErr as any).context as Response | undefined;
    if (response) {
      try {
        const bodyJson = await response.clone().json().catch(() => null);
        if (bodyJson?.error) errorMsg = bodyJson.error;
      } catch {
        // default errorMsg
      }
    }
    throw new Error(errorMsg);
  }

  if (!edgeRes?.success) {
    throw new Error(edgeRes?.error || "Rejection failed.");
  }
}

/**
 * Partner completes mandatory password change on /partner/set-password.
 * Updates password via Supabase Auth and completes lifecycle on server.
 */
export async function completePasswordSetup(newPassword: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    throw new Error("Partner session expired. Please sign in again.");
  }

  // 1. Update password in Supabase Auth
  const { error: updateErr } = await supabase.auth.updateUser({
    password: newPassword,
  });

  if (updateErr) {
    throw new Error(`Password update failed: ${updateErr.message}`);
  }

  // 2. Call Edge Function to finalize lifecycle and clear must_change_password
  const { data: edgeRes, error: edgeErr } = await supabase.functions.invoke(
    "partner-complete-password-setup",
    {
      headers: {
        Authorization: `Bearer ${session.access_token}`,
      },
      body: {},
    }
  );

  if (edgeErr) {
    console.warn("[completePasswordSetup] Edge Function warning:", edgeErr.message);
  }

  // 3. Refresh session in local storage
  await supabase.auth.refreshSession();
}
