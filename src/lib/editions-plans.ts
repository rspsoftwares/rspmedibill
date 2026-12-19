// ── RSP MediBill Ecosystem: Product Editions, Business Types & Entitlements ──

export type BusinessTypeId = "retailer" | "supplier_distributor";

export type ProductEditionId =
  | "rsp_medibill"
  | "rsp_medibill_erp"
  | "rsp_medibill_entrepreneur";

export type SubscriptionTier =
  | "free"
  | "basic"
  | "standard"
  | "premium"
  | "enterprise";

export type RenewalStatus =
  | "auto_renew"
  | "manual"
  | "trial"
  | "paused"
  | "cancelled";

export type SubscriptionLifecycleStatus =
  | "trial"
  | "demo"
  | "active"
  | "expired"
  | "suspended"
  | "cancelled";

export interface SubscriptionFeatureEntitlements {
  multiBranch: boolean;
  gstReports: boolean;
  advancedReports: boolean;
  interBranchTransfer: boolean;
  bulkExcelExport: boolean;
  auditLogs: boolean;
  customBranding: boolean;
}

export interface BusinessTypeDef {
  id: BusinessTypeId;
  name: string;
  description: string;
}

export interface ProductEditionDef {
  id: ProductEditionId;
  businessTypeId: BusinessTypeId | null;
  name: string;
  tagline: string;
  dashboardRoute: string;
  status: "active" | "coming_soon" | "deprecated";
  isActive: boolean;
  badgeText?: string;
}

export interface PlanPresetTemplate {
  tier: SubscriptionTier;
  name: string;
  defaultPrice: number;
  billingCycle: "monthly" | "yearly" | "custom";
  durationDays: number;
  maxUsers: number;
  maxBranches: number;
  trialDays: number;
  storageLimitMb: number;
  defaultPartnerBonus: number;
  entitlements: SubscriptionFeatureEntitlements;
  description: string;
}

export interface ClientEntitlementSnapshot {
  businessTypeId: BusinessTypeId;
  editionId: ProductEditionId;
  editionName: string;
  dashboardRoute: string;
  planId: string;
  status: SubscriptionLifecycleStatus;
  writable: boolean;
  blockedReason?: string;
  maxUsers: number;
  maxBranches: number;
  storageLimitMb: number;
  expiryDate?: string;
  renewalStatus?: RenewalStatus;
  featureEntitlements: SubscriptionFeatureEntitlements;
}

export const BUSINESS_TYPES: BusinessTypeDef[] = [
  {
    id: "retailer",
    name: "Retailer",
    description: "Medical shops, retail pharmacies & chemist billing counters",
  },
  {
    id: "supplier_distributor",
    name: "Supplier / Distributor",
    description: "Medical wholesale distributors, stockists & C&F pharma agencies",
  },
];

export const PRODUCT_EDITIONS: ProductEditionDef[] = [
  {
    id: "rsp_medibill",
    businessTypeId: "retailer",
    name: "RSP MediBill",
    tagline: "Retail Pharmacy POS, GST Billing & Inventory",
    dashboardRoute: "/",
    status: "active",
    isActive: true,
    badgeText: "Retailer Edition",
  },
  {
    id: "rsp_medibill_erp",
    businessTypeId: "supplier_distributor",
    name: "RSP MediBill ERP",
    tagline: "Medical Supplier & Distributor Wholesale ERP",
    dashboardRoute: "/supplier/dashboard",
    status: "active",
    isActive: true,
    badgeText: "Supplier ERP",
  },
  {
    id: "rsp_medibill_entrepreneur",
    businessTypeId: null,
    name: "RSP MediBill Entrepreneur",
    tagline: "Multi-Venture Enterprise Suite (Coming Soon)",
    dashboardRoute: "/",
    status: "coming_soon",
    isActive: false,
    badgeText: "Coming Soon · Disabled",
  },
];

export const DEFAULT_ENTITLEMENTS: SubscriptionFeatureEntitlements = {
  multiBranch: true,
  gstReports: true,
  advancedReports: true,
  interBranchTransfer: true,
  bulkExcelExport: true,
  auditLogs: true,
  customBranding: false,
};

export const SUBSCRIPTION_TIER_PRESETS: Record<SubscriptionTier, PlanPresetTemplate> = {
  free: {
    tier: "free",
    name: "Free Trial / Starter",
    defaultPrice: 0,
    billingCycle: "monthly",
    durationDays: 30,
    maxUsers: 2,
    maxBranches: 1,
    trialDays: 14,
    storageLimitMb: 256,
    defaultPartnerBonus: 0,
    entitlements: {
      multiBranch: false,
      gstReports: true,
      advancedReports: false,
      interBranchTransfer: false,
      bulkExcelExport: false,
      auditLogs: false,
      customBranding: false,
    },
    description: "Evaluation plan for single-branch onboarding.",
  },
  basic: {
    tier: "basic",
    name: "Basic Monthly",
    defaultPrice: 499,
    billingCycle: "monthly",
    durationDays: 30,
    maxUsers: 3,
    maxBranches: 1,
    trialDays: 5,
    storageLimitMb: 512,
    defaultPartnerBonus: 500,
    entitlements: {
      multiBranch: false,
      gstReports: true,
      advancedReports: false,
      interBranchTransfer: false,
      bulkExcelExport: true,
      auditLogs: false,
      customBranding: false,
    },
    description: "Core invoicing, stock, and customer ledger for single branches.",
  },
  standard: {
    tier: "standard",
    name: "Standard Monthly",
    defaultPrice: 999,
    billingCycle: "monthly",
    durationDays: 30,
    maxUsers: 10,
    maxBranches: 2,
    trialDays: 7,
    storageLimitMb: 2048,
    defaultPartnerBonus: 1000,
    entitlements: {
      multiBranch: true,
      gstReports: true,
      advancedReports: true,
      interBranchTransfer: true,
      bulkExcelExport: true,
      auditLogs: true,
      customBranding: false,
    },
    description: "Up to 2 branches, 10 staff users, full GST & batch tracking.",
  },
  premium: {
    tier: "premium",
    name: "Premium Yearly",
    defaultPrice: 8999,
    billingCycle: "yearly",
    durationDays: 365,
    maxUsers: 25,
    maxBranches: 5,
    trialDays: 14,
    storageLimitMb: 10240,
    defaultPartnerBonus: 1500,
    entitlements: {
      multiBranch: true,
      gstReports: true,
      advancedReports: true,
      interBranchTransfer: true,
      bulkExcelExport: true,
      auditLogs: true,
      customBranding: true,
    },
    description: "Up to 5 branches, 25 users, inter-branch transfers & full analytics.",
  },
  enterprise: {
    tier: "enterprise",
    name: "Enterprise Yearly",
    defaultPrice: 19999,
    billingCycle: "yearly",
    durationDays: 365,
    maxUsers: 100,
    maxBranches: 25,
    trialDays: 15,
    storageLimitMb: 51200,
    defaultPartnerBonus: 2500,
    entitlements: {
      multiBranch: true,
      gstReports: true,
      advancedReports: true,
      interBranchTransfer: true,
      bulkExcelExport: true,
      auditLogs: true,
      customBranding: true,
    },
    description: "High-concurrency multi-branch ERP with full controls & SLA.",
  },
};

export function getEditionById(id?: string | null): ProductEditionDef {
  const clean = (id || "rsp_medibill").trim().toLowerCase();
  return PRODUCT_EDITIONS.find((e) => e.id === clean) || PRODUCT_EDITIONS[0];
}

export function getDefaultEditionForBusinessType(bt: BusinessTypeId): ProductEditionDef {
  if (bt === "supplier_distributor") {
    return getEditionById("rsp_medibill_erp");
  }
  return getEditionById("rsp_medibill");
}

export function getEditionsForBusinessType(bt: BusinessTypeId): ProductEditionDef[] {
  return PRODUCT_EDITIONS.filter(
    (e) => e.businessTypeId === bt || e.id === "rsp_medibill_entrepreneur"
  );
}

export function isEditionSelectable(editionId?: string | null): boolean {
  const ed = PRODUCT_EDITIONS.find((e) => e.id === editionId);
  return Boolean(ed && ed.isActive && ed.status === "active");
}

export function getCompatiblePlans<
  T extends { product_edition_id?: string | null; active?: boolean }
>(plans: T[], editionId: ProductEditionId, includeInactive = false): T[] {
  return plans.filter((p) => {
    if (!includeInactive && p.active === false) return false;
    return !p.product_edition_id || p.product_edition_id === editionId;
  });
}

export function resolveDashboardRouteForEdition(editionId?: string | null): string {
  const ed = getEditionById(editionId);
  if (!ed.isActive || ed.status !== "active") {
    return "/login";
  }
  return ed.dashboardRoute;
}

export function evaluateSubscriptionAccess(params: {
  businessTypeId?: string | null;
  editionId?: string | null;
  planId?: string | null;
  status?: string | null;
  expiryDate?: string | null;
  renewalStatus?: string | null;
  maxUsers?: number;
  maxBranches?: number;
  storageLimitMb?: number;
  featureEntitlements?: Partial<SubscriptionFeatureEntitlements> | null;
  now?: Date;
}): ClientEntitlementSnapshot {
  const edition = getEditionById(params.editionId);
  const bt: BusinessTypeId =
    params.businessTypeId === "supplier_distributor" || edition.id === "rsp_medibill_erp"
      ? "supplier_distributor"
      : "retailer";

  const now = params.now ?? new Date();
  let status = (params.status || "active").toLowerCase() as SubscriptionLifecycleStatus;
  if ((status === "trial" || status === "demo" || status === "active") && params.expiryDate) {
    const expMs = Date.parse(params.expiryDate);
    if (!Number.isNaN(expMs) && expMs < now.getTime()) {
      status = "expired";
    }
  }

  let writable = true;
  let blockedReason: string | undefined;

  if (!edition.isActive || edition.status !== "active") {
    writable = false;
    blockedReason = `${edition.name} is not available yet.`;
  } else if (status === "suspended" || status === "cancelled") {
    writable = false;
    blockedReason = `Account is ${status}. Contact RSP Softwares administration to reactivate; historical business data remains preserved.`;
  } else if (status === "expired") {
    writable = false;
    blockedReason = "Subscription has expired. Read-only access preserved without data loss; renew plan to resume transactions.";
  }

  return {
    businessTypeId: bt,
    editionId: edition.id,
    editionName: edition.name,
    dashboardRoute: edition.dashboardRoute,
    planId: params.planId || "standard_monthly",
    status,
    writable,
    blockedReason,
    maxUsers: params.maxUsers ?? 10,
    maxBranches: params.maxBranches ?? (edition.id === "rsp_medibill_erp" ? 2 : 1),
    storageLimitMb: params.storageLimitMb ?? 2048,
    expiryDate: params.expiryDate || undefined,
    renewalStatus: (params.renewalStatus as RenewalStatus) || "auto_renew",
    featureEntitlements: {
      ...DEFAULT_ENTITLEMENTS,
      ...(params.featureEntitlements || {}),
    },
  };
}

export function isEntitlementFeatureEnabled(
  snapshot: ClientEntitlementSnapshot,
  feature: keyof SubscriptionFeatureEntitlements
): { allowed: boolean; reason?: string } {
  if (!snapshot.writable) {
    return { allowed: false, reason: snapshot.blockedReason || "Subscription inactive" };
  }
  if (!snapshot.featureEntitlements[feature]) {
    return {
      allowed: false,
      reason: `Feature "${feature}" is disabled under your current subscription plan (${snapshot.planId}).`,
    };
  }
  return { allowed: true };
}
