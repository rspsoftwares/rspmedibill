// ── RSP MediBill: Super Admin Dashboard Analytics, Pagination & Delete Service ──
import { supabase } from "@/lib/supabase";
import {
  INSTALLATION_STAGES,
  TERMINAL_CANCELLED_STAGE,
  getStageDefinition,
  isValidStageTransition,
  type Client,
  type PartnerShopLead,
  type PartnerWalletTransaction,
  type ReferralCommission,
  type ReferralPartner,
  type SubscriptionPayment,
  type SubscriptionPlan,
  type WithdrawalRequest,
  fetchClients,
  toggleClientStatus,
  updateClientInstallationStage,
} from "@/lib/admin-partner-supabase";
import { sb_updateTenant } from "@/lib/tenant-supabase";

export type DashboardDatePreset =
  | "current_month"
  | "last_3_months"
  | "last_6_months"
  | "last_1_year"
  | "custom"
  | "all_time";

export type ChartGranularity = "day" | "week" | "month";

export interface FiveStageDef {
  idx: number;
  key: string;
  name: string;
  shortName: string;
  description: string;
  color: string;
}

// Original canonical 5-stage pipeline definitions (from Migration 011 & INSTALLATION_STAGES)
const FIVE_STAGE_COLORS: Record<number, { shortName: string; color: string }> = {
  1: { shortName: "S1 New Reg", color: "#2563EB" },
  2: { shortName: "S2 Demo Appr", color: "#4F46E5" },
  3: { shortName: "S3 Scheduled", color: "#D97706" },
  4: { shortName: "S4 Installed", color: "#0891B2" },
  5: { shortName: "S5 Active", color: "#00A86B" },
};

export const INSTALLATION_PIPELINE_5_STAGES: FiveStageDef[] = INSTALLATION_STAGES.map((st) => ({
  idx: st.idx,
  key: st.key,
  name: st.label,
  shortName: FIVE_STAGE_COLORS[st.idx]?.shortName || `S${st.idx}`,
  description: st.description,
  color: FIVE_STAGE_COLORS[st.idx]?.color || "#2563EB",
}));

/**
 * Maps client records (including any rows created while the temporary 10-stage workflow was active)
 * deterministically back to the canonical 5-stage pipeline (0..5) using verified business rules:
 * - 0 / cancelled_or_rejected / account_status === 'cancelled' -> 0 (Cancelled / Rejected)
 * - active_customer / stage 5 / temp stage 9 -> 5 (Active Customer)
 * - successfully_installed / subscription_pending / stage 4 / temp stage 7..8 -> 4 (Successfully Installed)
 * - installation_scheduled / installation_in_progress / training_in_progress / stage 3 / temp stage 4..6 -> 3
 * - demo_approved / demo_created / stage 2 -> 2 (Demo Approved)
 * - expired_or_churned / temp stage 10 -> 5 if paid_subscription_start present, else 2 (no arbitrary mapping)
 * - new_registration / stage 1 -> 1 (New Registration)
 */
export function resolveClientFiveStageIdx(client: Client): number {
  const key = (client.installation_status || "").toLowerCase().trim();
  const status = (client.account_status || "").toLowerCase().trim();
  const rawIdx = Number(client.installation_stage_idx ?? 1);

  if (key === "cancelled_or_rejected" || rawIdx === 0 || status === "cancelled") {
    return 0;
  }
  if (key === "active_customer" || rawIdx === 9 || (rawIdx === 5 && (!key || key === "active_customer"))) {
    return 5;
  }
  if (
    key === "successfully_installed" ||
    key === "subscription_pending" ||
    rawIdx === 7 ||
    rawIdx === 8 ||
    (rawIdx === 4 && (!key || key === "successfully_installed"))
  ) {
    return 4;
  }
  if (
    key === "installation_scheduled" ||
    key === "installation_in_progress" ||
    key === "training_in_progress" ||
    rawIdx === 6 ||
    (rawIdx === 5 && key === "installation_in_progress") ||
    (rawIdx === 4 && key === "installation_scheduled") ||
    (rawIdx === 3 && (!key || key === "installation_scheduled"))
  ) {
    return 3;
  }
  if (key === "demo_approved" || key === "demo_created" || (rawIdx === 2 && key !== "new_registration")) {
    return 2;
  }
  if (key === "expired_or_churned" || rawIdx === 10) {
    return client.paid_subscription_start ? 5 : 2;
  }
  return 1;
}

export interface DateRangeWindow {
  preset: DashboardDatePreset;
  start: Date;
  end: Date;
  prevStart: Date | null;
  prevEnd: Date | null;
  recommendedGranularity: ChartGranularity;
  label: string;
}

export function computeDateRangeWindow(
  preset: DashboardDatePreset,
  customFrom?: string,
  customTo?: string,
  now = new Date()
): DateRangeWindow {
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);

  if (preset === "all_time") {
    const start = new Date("2020-01-01T00:00:00.000Z");
    return {
      preset,
      start,
      end,
      prevStart: null,
      prevEnd: null,
      recommendedGranularity: "month",
      label: "All Time",
    };
  }

  let start: Date;
  let effectiveEnd = new Date(end);
  let label = "Current Month";

  if (preset === "current_month") {
    start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    label = start.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
  } else if (preset === "last_3_months") {
    start = new Date(now.getFullYear(), now.getMonth() - 2, 1, 0, 0, 0, 0);
    label = "Last 3 Months";
  } else if (preset === "last_6_months") {
    start = new Date(now.getFullYear(), now.getMonth() - 5, 1, 0, 0, 0, 0);
    label = "Last 6 Months";
  } else if (preset === "last_1_year") {
    start = new Date(now.getFullYear(), now.getMonth() - 11, 1, 0, 0, 0, 0);
    label = "Last 1 Year";
  } else {
    // custom
    const parsedFrom = customFrom ? new Date(`${customFrom}T00:00:00`) : new Date(now.getFullYear(), now.getMonth(), 1);
    const parsedTo = customTo ? new Date(`${customTo}T23:59:59.999`) : new Date(end);
    start = Number.isNaN(parsedFrom.getTime()) ? new Date(now.getFullYear(), now.getMonth(), 1) : parsedFrom;
    effectiveEnd = Number.isNaN(parsedTo.getTime()) ? end : parsedTo;
    if (effectiveEnd < start) {
      effectiveEnd = new Date(start.getTime() + 86400_000 - 1);
    }
    label = `${start.toLocaleDateString("en-IN", { day: "2-digit", month: "short" })} – ${effectiveEnd.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "2-digit" })}`;
  }

  const spanMs = Math.max(effectiveEnd.getTime() - start.getTime(), 86400_000);
  const prevEnd = new Date(start.getTime() - 1);
  const prevStart = new Date(prevEnd.getTime() - spanMs);
  const spanDays = spanMs / 86400_000;

  const recommendedGranularity: ChartGranularity =
    spanDays <= 35 ? "day" : spanDays <= 130 ? "week" : "month";

  return {
    preset,
    start,
    end: effectiveEnd,
    prevStart,
    prevEnd,
    recommendedGranularity,
    label,
  };
}

export function isClientExpired(c: Client, now = new Date()): boolean {
  if (c.account_status === "expired") return true;
  if (c.account_status === "cancelled" || c.account_status === "suspended") return false;
  const exp = c.subscription_expires_at || c.demo_expiry_date;
  if (!exp) return false;
  const ms = Date.parse(exp);
  return !Number.isNaN(ms) && ms < now.getTime();
}

export function isClientUpcomingRenewal(c: Client, now = new Date(), horizonDays = 30): boolean {
  if (c.archived_at || c.account_status === "cancelled" || c.account_status === "suspended") return false;
  const exp = c.subscription_expires_at || c.demo_expiry_date;
  if (!exp) return false;
  const ms = Date.parse(exp);
  if (Number.isNaN(ms)) return false;
  return ms >= now.getTime() && ms <= now.getTime() + horizonDays * 86400_000;
}

export function isClientPaid(
  c: Client,
  subscriptionPayments?: SubscriptionPayment[],
  plans?: SubscriptionPlan[]
): boolean {
  if (!c) return false;
  if (c.plan_id === "free") return false;
  if (plans && plans.length > 0) {
    const plan = plans.find((p) => p.id === c.plan_id);
    if (plan && Number(plan.price ?? 0) <= 0) return false;
  }
  if (subscriptionPayments) {
    return subscriptionPayments.some(
      (sp) =>
        sp.client_id === c.id &&
        sp.payment_status === "verified" &&
        Number(sp.amount) > 0
    );
  }
  return c.account_status === "active" && Boolean(c.paid_subscription_start);
}

export interface DashboardAnalyticsResult {
  kpis: {
    totalClients: number;
    activeClients: number;
    demoTrialClients: number;
    paidClients: number;
    pendingPaymentClients: number;
    expiredSubscriptions: number;
    upcomingRenewals: number;
    newLeads: number;
    // Partner Referral Program Accounting Metrics (strictly separated from RSP company revenue)
    totalReferralPartners: number;
    totalRegisteredPartners: number;
    totalCommissionsEarned: number;
    pendingPartnerCommissions: number;
    commissionsPaid: number;
  };
  stages: {
    stageIdx: number;
    key: string;
    name: string;
    shortName: string;
    color: string;
    count: number;
    prevCount: number;
    delta: number;
    completionPct: number;
  }[];
  series: {
    bucket: string;
    bucketIso: string;
    newClients: number;
    newLeads: number;
    completedInstallations: number;
    paidSubscriptions: number;
    renewals: number;
  }[];
}

function getBucketKey(date: Date, gran: ChartGranularity): { iso: string; label: string } {
  if (gran === "day") {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return {
      iso: `${y}-${m}-${d}`,
      label: date.toLocaleDateString("en-IN", { day: "2-digit", month: "short" }),
    };
  }
  if (gran === "week") {
    const startOfWeek = new Date(date);
    const day = startOfWeek.getDay();
    const diff = (day + 6) % 7; // Monday start
    startOfWeek.setDate(startOfWeek.getDate() - diff);
    const y = startOfWeek.getFullYear();
    const m = String(startOfWeek.getMonth() + 1).padStart(2, "0");
    const d = String(startOfWeek.getDate()).padStart(2, "0");
    return {
      iso: `${y}-${m}-${d}`,
      label: `Wk ${startOfWeek.toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}`,
    };
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  return {
    iso: `${y}-${m}-01`,
    label: date.toLocaleDateString("en-IN", { month: "short", year: "2-digit" }),
  };
}

export function computeSuperAdminAnalytics(params: {
  clients: Client[];
  leads: PartnerShopLead[];
  partners: ReferralPartner[];
  commissions: ReferralCommission[];
  withdrawals: WithdrawalRequest[];
  window: DateRangeWindow;
  granularity?: ChartGranularity;
  now?: Date;
}): DashboardAnalyticsResult {
  const now = params.now ?? new Date();
  const gran = params.granularity ?? params.window.recommendedGranularity;
  const { start, end, prevStart, prevEnd } = params.window;
  const inWindow = (iso?: string | null) => {
    if (!iso) return false;
    const ms = Date.parse(iso);
    return !Number.isNaN(ms) && ms >= start.getTime() && ms <= end.getTime();
  };
  const inPrevWindow = (iso?: string | null) => {
    if (!iso || !prevStart || !prevEnd) return false;
    const ms = Date.parse(iso);
    return !Number.isNaN(ms) && ms >= prevStart.getTime() && ms <= prevEnd.getTime();
  };

  const nonArchivedClients = params.clients.filter((c) => !c.archived_at);
  const periodClients = nonArchivedClients.filter((c) => inWindow(c.created_at));
  const prevPeriodClients = nonArchivedClients.filter((c) => inPrevWindow(c.created_at));

  const isApprovedComm = (status?: string) =>
    status === "approved" || status === "available" || status === "paid";

  // Period commissions earned (approved accounting statuses only; pending & reversed excluded)
  const totalCommissionsEarned = params.commissions
    .filter((c) => isApprovedComm(c.status) && inWindow(c.approved_at || c.created_at))
    .reduce((acc, c) => acc + Number(c.amount || 0), 0);

  // Completed payout transactions within window ONLY (status === 'paid')
  const commissionsPaid = params.withdrawals
    .filter((w) => w.status === "paid" && inWindow(w.payment_date || w.updated_at || w.created_at))
    .reduce((acc, w) => acc + Number(w.amount || 0), 0);

  // Approved-but-unpaid partner commission liabilities up to window end, preventing double-counting:
  // Withdrawal payouts settle approved/available wallet balances without always flipping commission row status to 'paid'.
  const lifetimeApprovedUpToEnd = params.commissions
    .filter((c) => isApprovedComm(c.status) && Date.parse(c.created_at) <= end.getTime())
    .reduce((acc, c) => acc + Number(c.amount || 0), 0);
  const unmarkedApprovedUpToEnd = params.commissions
    .filter((c) => (c.status === "approved" || c.status === "available") && Date.parse(c.created_at) <= end.getTime())
    .reduce((acc, c) => acc + Number(c.amount || 0), 0);
  const lifetimePaidWithdrawalsUpToEnd = params.withdrawals
    .filter((w) => w.status === "paid" && Date.parse(w.payment_date || w.updated_at || w.created_at) <= end.getTime())
    .reduce((acc, w) => acc + Number(w.amount || 0), 0);
  const pendingPartnerCommissions = Math.min(
    unmarkedApprovedUpToEnd,
    Math.max(0, lifetimeApprovedUpToEnd - lifetimePaidWithdrawalsUpToEnd)
  );

  const kpis = {
    totalClients: periodClients.length,
    activeClients: nonArchivedClients.filter((c) => c.account_status === "active" && Date.parse(c.created_at) <= end.getTime()).length,
    demoTrialClients: nonArchivedClients.filter((c) => c.account_status === "demo" && !isClientExpired(c, now) && Date.parse(c.created_at) <= end.getTime()).length,
    paidClients: nonArchivedClients.filter((c) => isClientPaid(c) && inWindow(c.paid_subscription_start || c.created_at)).length,
    pendingPaymentClients: nonArchivedClients.filter((c) => !isClientPaid(c) && c.account_status !== "cancelled" && c.account_status !== "suspended").length,
    expiredSubscriptions: nonArchivedClients.filter((c) => isClientExpired(c, now)).length,
    upcomingRenewals: nonArchivedClients.filter((c) => isClientUpcomingRenewal(c, now, 30)).length,
    newLeads: params.leads.filter((l) => inWindow(l.created_at)).length,
    totalReferralPartners: params.partners.filter((p) => p.status === "active").length,
    totalRegisteredPartners: params.partners.length,
    totalCommissionsEarned,
    pendingPartnerCommissions,
    commissionsPaid,
  };

  // Canonical 5-Stage Pipeline Breakdown (Stages 1..5, excluding Stage 0 Cancelled from eligible % denominator)
  const currStageSource = periodClients.length > 0 || params.window.preset !== "all_time" ? periodClients : nonArchivedClients;
  const eligibleCurrentTotal = currStageSource.filter((c) => resolveClientFiveStageIdx(c) >= 1).length;

  const stages = INSTALLATION_PIPELINE_5_STAGES.map((st) => {
    const count = currStageSource.filter((c) => resolveClientFiveStageIdx(c) === st.idx).length;
    const prevCount = prevPeriodClients.filter((c) => resolveClientFiveStageIdx(c) === st.idx).length;
    return {
      stageIdx: st.idx,
      key: st.key,
      name: st.name,
      shortName: st.shortName,
      color: st.color,
      count,
      prevCount,
      delta: count - prevCount,
      completionPct: eligibleCurrentTotal > 0 ? Math.round((count / eligibleCurrentTotal) * 1000) / 10 : 0,
    };
  });

  // Time buckets across [start..end] (capped at reasonable chart span if all_time)
  const chartStart =
    params.window.preset === "all_time" && nonArchivedClients.length > 0
      ? new Date(
          Math.min(
            ...nonArchivedClients.map((c) => Date.parse(c.created_at)).filter((ms) => !Number.isNaN(ms)),
            new Date(now.getFullYear(), now.getMonth() - 5, 1).getTime()
          )
        )
      : start;

  const bucketsMap = new Map<
    string,
    {
      bucket: string;
      bucketIso: string;
      newClients: number;
      newLeads: number;
      completedInstallations: number;
      paidSubscriptions: number;
      renewals: number;
    }
  >();

  const cursor = new Date(chartStart);
  let guard = 0;
  while (cursor <= end && guard < 120) {
    guard++;
    const bk = getBucketKey(cursor, gran);
    if (!bucketsMap.has(bk.iso)) {
      bucketsMap.set(bk.iso, {
        bucket: bk.label,
        bucketIso: bk.iso,
        newClients: 0,
        newLeads: 0,
        completedInstallations: 0,
        paidSubscriptions: 0,
        renewals: 0,
      });
    }
    if (gran === "day") cursor.setDate(cursor.getDate() + 1);
    else if (gran === "week") cursor.setDate(cursor.getDate() + 7);
    else cursor.setMonth(cursor.getMonth() + 1);
  }

  for (const c of nonArchivedClients) {
    const dt = new Date(c.created_at);
    if (Number.isNaN(dt.getTime()) || dt < chartStart || dt > end) continue;
    const bk = getBucketKey(dt, gran);
    const row = bucketsMap.get(bk.iso);
    if (!row) continue;
    row.newClients += 1;
    const st = resolveClientFiveStageIdx(c);
    if (st === 4 || st === 5) row.completedInstallations += 1;
    if (isClientPaid(c)) row.paidSubscriptions += 1;
    if (c.renewal_status === "auto_renew" && c.last_payment_date) row.renewals += 1;
  }

  for (const l of params.leads) {
    const dt = new Date(l.created_at);
    if (Number.isNaN(dt.getTime()) || dt < chartStart || dt > end) continue;
    const bk = getBucketKey(dt, gran);
    const row = bucketsMap.get(bk.iso);
    if (row) row.newLeads += 1;
  }

  return {
    kpis,
    stages,
    series: Array.from(bucketsMap.values()),
  };
}

// ── Clients Pagination, Archive & Legal-Guarded Permanent Delete ──────────────

export type ClientStatusFilter =
  | "active"
  | "all"
  | "suspended"
  | "expired"
  | "paid"
  | "payment_pending"
  | "renewal_due"
  | "demo";

export interface PaginatedClientsQuery {
  page: number;
  pageSize: number;
  statusFilter: ClientStatusFilter;
  businessTypeId: string;
  productEditionId: string;
  search: string;
  stageFilterIdx?: number | null;
}

export interface PaginatedClientsResult {
  totalCount: number;
  page: number;
  pageSize: number;
  items: Client[];
  usedServerPagination: boolean;
}

export async function fetchClientsPaginated(
  query: PaginatedClientsQuery
): Promise<PaginatedClientsResult> {
  // 1. Try server-side PostgreSQL pagination RPC (migration 042) when no stage filter is active
  if (!query.stageFilterIdx) {
    try {
      const { data, error } = await supabase.rpc("fn_admin_list_clients_paginated", {
        p_page: query.page,
        p_page_size: query.pageSize,
        p_status_filter: query.statusFilter,
        p_business_type_id: query.businessTypeId,
        p_product_edition_id: query.productEditionId,
        p_search: query.search.trim() || null,
      });

      if (!error && data && typeof data === "object" && Array.isArray((data as any).items)) {
        return {
          totalCount: Number((data as any).total_count || 0),
          page: Number((data as any).page || query.page),
          pageSize: Number((data as any).page_size || query.pageSize),
          items: (data as any).items as Client[],
          usedServerPagination: true,
        };
      }
    } catch {
      // Fallback safely if 042 is not deployed remotely yet
    }
  }

  // 2. Fallback: existing verified fetchClients() + strict identical filters
  const all = await fetchClients();
  const q = query.search.trim().toLowerCase();
  const now = new Date();

  const filtered = all.filter((c) => {
    if (query.statusFilter === "active" && (c.archived_at || c.account_status !== "active")) return false;
    if (query.statusFilter === "all" && c.archived_at) return false;
    if (query.statusFilter === "suspended" && c.account_status !== "suspended" && !c.archived_at) return false;
    if (query.statusFilter === "expired" && !isClientExpired(c, now)) return false;
    if (query.statusFilter === "paid" && !isClientPaid(c)) return false;
    if (query.statusFilter === "payment_pending" && (isClientPaid(c) || c.account_status === "cancelled")) return false;
    if (query.statusFilter === "renewal_due" && !isClientUpcomingRenewal(c, now, 30)) return false;
    if (query.statusFilter === "demo" && c.account_status !== "demo") return false;

    const bt = (c.business_type_id || (c.product_edition_id === "rsp_medibill_erp" ? "supplier_distributor" : "retailer")).toLowerCase();
    const ed = (c.product_edition_id || "rsp_medibill").toLowerCase();
    if (query.businessTypeId !== "all" && bt !== query.businessTypeId) return false;
    if (query.productEditionId !== "all" && ed !== query.productEditionId) return false;

    if (query.stageFilterIdx && resolveClientFiveStageIdx(c) !== query.stageFilterIdx) return false;

    if (q) {
      const hay = `${c.id} ${c.tenant_id || ""} ${c.shop_name} ${c.owner_name} ${c.phone} ${c.gst_no || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const startIdx = (Math.max(1, query.page) - 1) * query.pageSize;
  return {
    totalCount: filtered.length,
    page: Math.max(1, query.page),
    pageSize: query.pageSize,
    items: filtered.slice(startIdx, startIdx + query.pageSize),
    usedServerPagination: false,
  };
}

export async function archiveClientShop(client: Client, reason: string): Promise<void> {
  try {
    const { data, error } = await supabase.rpc("fn_admin_archive_client_shop", {
      p_client_id: client.id,
      p_reason: reason || "Archived by Super Admin",
    });
    if (!error && (data as any)?.success) return;
  } catch {
    // Fallback when migration 042 not yet applied
  }

  await toggleClientStatus(client.id, "suspended", "Main Admin");
  if (client.tenant_id) {
    await sb_updateTenant(client.tenant_id, { active: false }).catch(() => {});
  }
}

export async function reactivateClientShop(client: Client): Promise<void> {
  try {
    const { data, error } = await supabase.rpc("fn_admin_reactivate_client_shop", {
      p_client_id: client.id,
    });
    if (!error && (data as any)?.success) return;
  } catch {
    // Fallback
  }

  await toggleClientStatus(client.id, "active", "Main Admin");
  if (client.tenant_id) {
    await sb_updateTenant(client.tenant_id, { active: true }).catch(() => {});
  }
}

export interface ClientDependencyReport {
  client_id: string;
  tenant_id?: string | null;
  shop_name: string;
  protected_system_account: boolean;
  legal_retention_blocked: boolean;
  counts: Record<string, number>;
}

export async function inspectClientDependencies(client: Client): Promise<ClientDependencyReport> {
  try {
    const { data, error } = await supabase.rpc("fn_admin_inspect_client_dependencies", {
      p_client_id: client.id,
    });
    if (!error && data && typeof data === "object") {
      return data as ClientDependencyReport;
    }
  } catch {
    // Safe fallback inspection using client-visible read queries
  }

  const counts: Record<string, number> = {};
  if (client.tenant_id) {
    const tables = ["medicines", "purchases", "sales", "customers", "suppliers"] as const;
    await Promise.all(
      tables.map(async (tbl) => {
        try {
          const { count } = await supabase
            .from(tbl)
            .select("*", { count: "exact", head: true })
            .eq("tenant_id", client.tenant_id!);
          counts[tbl] = count || 0;
        } catch {
          counts[tbl] = 0;
        }
      })
    );
  }

  const hasFinancial =
    (counts.sales || 0) > 0 || (counts.purchases || 0) > 0;

  return {
    client_id: client.id,
    tenant_id: client.tenant_id || null,
    shop_name: client.shop_name,
    protected_system_account: client.tenant_id === "T001",
    legal_retention_blocked: hasFinancial,
    counts,
  };
}

export async function permanentlyDeleteClientShop(
  clientId: string,
  confirmClientId: string
): Promise<{ success: boolean; deleted: boolean; retention_blocked?: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("fn_admin_permanently_delete_client", {
    p_client_id: clientId,
    p_confirm_client_id: confirmClientId,
  });

  if (error) {
    return {
      success: false,
      deleted: false,
      error:
        error.message?.includes("does not exist") || error.message?.includes("function")
          ? "Database migration 042 is required for atomic permanent deletion. Use Deactivate / Archive instead."
          : error.message,
    };
  }

  return data as { success: boolean; deleted: boolean; retention_blocked?: boolean; error?: string };
}

export async function advanceInstallationStage5(
  clientId: string,
  targetStageIdx: number,
  notes: string,
  technician?: string
): Promise<void> {
  const stageDef = getStageDefinition(targetStageIdx);
  if (targetStageIdx < 0 || targetStageIdx > 5) {
    throw new Error(`Invalid stage ${targetStageIdx} (must be 0–5)`);
  }
  await updateClientInstallationStage(clientId, stageDef.key as any, notes, "Main Admin", technician || "");
}

// ── Installations Page Date Filters, Valid Stage Transitions & DB Bonus Status ─

export type InstallationsDatePreset =
  | "all_time"
  | "today"
  | "this_week"
  | "current_month"
  | "previous_month"
  | "last_3_months"
  | "last_6_months"
  | "custom";

export interface InstallationsDateRange {
  preset: InstallationsDatePreset;
  start: Date | null;
  end: Date | null;
  label: string;
  dateFieldLabel: string;
}

export function computeInstallationsDateRange(
  preset: InstallationsDatePreset,
  customFrom?: string,
  customTo?: string,
  now = new Date()
): InstallationsDateRange {
  const dateFieldLabel = "Client Registration Date (clients.created_at)";
  const endOfToday = new Date(now);
  endOfToday.setHours(23, 59, 59, 999);

  if (preset === "all_time") {
    return {
      preset,
      start: null,
      end: null,
      label: "All Time",
      dateFieldLabel,
    };
  }

  if (preset === "today") {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    return {
      preset,
      start,
      end: endOfToday,
      label: "Today",
      dateFieldLabel,
    };
  }

  if (preset === "this_week") {
    const day = now.getDay(); // 0 = Sun, 1 = Mon...
    const diffToMon = day === 0 ? -6 : 1 - day;
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMon, 0, 0, 0, 0);
    return {
      preset,
      start,
      end: endOfToday,
      label: "This Week",
      dateFieldLabel,
    };
  }

  if (preset === "current_month") {
    const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    return {
      preset,
      start,
      end: endOfToday,
      label: start.toLocaleDateString("en-IN", { month: "short", year: "numeric" }),
      dateFieldLabel,
    };
  }

  if (preset === "previous_month") {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    return {
      preset,
      start,
      end,
      label: start.toLocaleDateString("en-IN", { month: "short", year: "numeric" }),
      dateFieldLabel,
    };
  }

  if (preset === "last_3_months") {
    const start = new Date(now.getFullYear(), now.getMonth() - 2, 1, 0, 0, 0, 0);
    return {
      preset,
      start,
      end: endOfToday,
      label: "Last 3 Months",
      dateFieldLabel,
    };
  }

  if (preset === "last_6_months") {
    const start = new Date(now.getFullYear(), now.getMonth() - 5, 1, 0, 0, 0, 0);
    return {
      preset,
      start,
      end: endOfToday,
      label: "Last 6 Months",
      dateFieldLabel,
    };
  }

  // custom
  const parsedFrom = customFrom ? new Date(`${customFrom}T00:00:00`) : new Date(now.getFullYear(), now.getMonth(), 1);
  const parsedTo = customTo ? new Date(`${customTo}T23:59:59.999`) : endOfToday;
  const start = Number.isNaN(parsedFrom.getTime())
    ? new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0)
    : parsedFrom;
  let end = Number.isNaN(parsedTo.getTime()) ? endOfToday : parsedTo;
  if (end < start) {
    end = new Date(start.getTime() + 86400_000 - 1);
  }
  return {
    preset: "custom",
    start,
    end,
    label: `${start.toLocaleDateString("en-IN", { day: "2-digit", month: "short" })} – ${end.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "2-digit" })}`,
    dateFieldLabel,
  };
}

export function filterClientsByInstallationsDateRange(
  clients: Client[],
  preset: InstallationsDatePreset,
  customFrom?: string,
  customTo?: string,
  now = new Date()
): { range: InstallationsDateRange; clients: Client[] } {
  const nonArchived = clients.filter((c) => !c.archived_at);
  const range = computeInstallationsDateRange(preset, customFrom, customTo, now);
  if (!range.start || !range.end) {
    return { range, clients: nonArchived };
  }
  const startMs = range.start.getTime();
  const endMs = range.end.getTime();
  const filtered = nonArchived.filter((c) => {
    const dt = Date.parse(c.created_at);
    return !Number.isNaN(dt) && dt >= startMs && dt <= endMs;
  });
  return { range, clients: filtered };
}

export function isClientSubscriptionPaymentConfirmed(
  c: Client,
  subscriptionPayments?: SubscriptionPayment[],
  plans?: SubscriptionPlan[]
): boolean {
  if (!c) return false;
  if (c.plan_id === "free") return false;
  if (c.account_status !== "active") return false;
  if (!c.paid_subscription_start) return false;
  if (plans && plans.length > 0) {
    const plan = plans.find((p) => p.id === c.plan_id);
    if (plan && Number(plan.price ?? 0) <= 0) return false;
  }
  if (subscriptionPayments) {
    return subscriptionPayments.some(
      (sp) =>
        sp.client_id === c.id &&
        sp.payment_status === "verified" &&
        Number(sp.amount) > 0
    );
  }
  return true;
}

export interface Stage5BonusResolution {
  status:
    | "direct"
    | "paid"
    | "credited"
    | "pending"
    | "payment_pending"
    | "reconciliation_required"
    | "qualified_uncredited"
    | "eligible";
  label: string;
  amount: number | null;
  commissionId?: string;
  transactionId?: string;
}

/**
 * Resolves exact Stage 5 ₹1,000 bonus state from verified database records.
 * Never claims "Credited" unless DB confirms the credit (and when walletTransactions
 * are provided, requires BOTH referral_commissions AND partner_wallet_transactions).
 */
export function resolveStage5BonusStatus(
  client: Client,
  commissions: ReferralCommission[],
  walletTransactions?: PartnerWalletTransaction[],
  subscriptionPayments?: SubscriptionPayment[],
  plans?: SubscriptionPlan[]
): Stage5BonusResolution {
  if (!client.partner_id) {
    return { status: "direct", label: "Direct Registration", amount: null };
  }

  const fiveIdx = resolveClientFiveStageIdx(client);
  const matching = commissions.filter(
    (cm) =>
      cm.client_id === client.id &&
      cm.partner_id === client.partner_id &&
      cm.status !== "reversed"
  );

  const expectedRefId = `BONUS-S5-${client.id}`;
  const walletTx = walletTransactions?.find(
    (tx) =>
      tx.partner_id === client.partner_id &&
      tx.type === "credit" &&
      tx.status === "completed" &&
      (tx.reference_id === expectedRefId || tx.client_id === client.id)
  );

  const paid = matching.find((cm) => cm.status === "paid");
  if (paid) {
    if (walletTransactions && !walletTx) {
      return {
        status: "reconciliation_required",
        label: "Ledger Sync Pending",
        amount: Number(paid.amount),
        commissionId: paid.id,
      };
    }
    return {
      status: "paid",
      label: `Paid · ₹${Number(paid.amount).toLocaleString("en-IN")}`,
      amount: Number(paid.amount),
      commissionId: paid.id,
      transactionId: walletTx?.id,
    };
  }

  const credited = matching.find((cm) => cm.status === "available" || cm.status === "approved");
  if (credited) {
    if (walletTransactions && !walletTx) {
      return {
        status: "reconciliation_required",
        label: "Ledger Sync Pending",
        amount: Number(credited.amount),
        commissionId: credited.id,
      };
    }
    return {
      status: "credited",
      label: `₹${Number(credited.amount).toLocaleString("en-IN")} Credited`,
      amount: Number(credited.amount),
      commissionId: credited.id,
      transactionId: walletTx?.id,
    };
  }

  if (walletTx && matching.length === 0) {
    return {
      status: "reconciliation_required",
      label: "Ledger Sync Pending",
      amount: Number(walletTx.amount),
      transactionId: walletTx.id,
    };
  }

  const pending = matching.find((cm) => cm.status === "pending");
  if (pending) {
    return {
      status: "pending",
      label: `Pending Verification · ₹${Number(pending.amount).toLocaleString("en-IN")}`,
      amount: Number(pending.amount),
      commissionId: pending.id,
    };
  }

  if (fiveIdx === 5) {
    if (!isClientSubscriptionPaymentConfirmed(client, subscriptionPayments, plans)) {
      return {
        status: "payment_pending",
        label: "Stage 5 · Awaiting Verified Payment",
        amount: null,
      };
    }
    return {
      status: "qualified_uncredited",
      label: "Payment Verified · Pending Credit",
      amount: null,
    };
  }

  return {
    status: "eligible",
    label: "₹1,000 on Paid Stage 5",
    amount: null,
  };
}

export interface AvailableStageTransition {
  idx: number;
  key: string;
  label: string;
  description: string;
  kind: "next" | "step_back" | "cancel" | "reopen";
}

export function getAvailableStageTransitions5(currentFiveIdx: number): AvailableStageTransition[] {
  const options: AvailableStageTransition[] = [];

  if (currentFiveIdx === 0) {
    if (isValidStageTransition(0, 1).valid) {
      const s1 = INSTALLATION_STAGES.find((s) => s.idx === 1)!;
      options.push({
        idx: 1,
        key: s1.key,
        label: `Reopen → Stage 1: ${s1.label}`,
        description: s1.description,
        kind: "reopen",
      });
    }
    return options;
  }

  if (currentFiveIdx < 5 && isValidStageTransition(currentFiveIdx, currentFiveIdx + 1).valid) {
    const next = INSTALLATION_STAGES.find((s) => s.idx === currentFiveIdx + 1)!;
    options.push({
      idx: next.idx,
      key: next.key,
      label: `Stage ${next.idx}: ${next.label}`,
      description: next.description,
      kind: "next",
    });
  }

  // Allow moving back only to previous active stages if admin needs to reschedule/correct
  for (let i = currentFiveIdx - 1; i >= 1; i--) {
    if (isValidStageTransition(currentFiveIdx, i).valid) {
      const prev = INSTALLATION_STAGES.find((s) => s.idx === i)!;
      options.push({
        idx: prev.idx,
        key: prev.key,
        label: `Revert → Stage ${prev.idx}: ${prev.label}`,
        description: prev.description,
        kind: "step_back",
      });
    }
  }

  if (isValidStageTransition(currentFiveIdx, 0).valid) {
    options.push({
      idx: 0,
      key: TERMINAL_CANCELLED_STAGE.key,
      label: `Stage 0: ${TERMINAL_CANCELLED_STAGE.label}`,
      description: TERMINAL_CANCELLED_STAGE.description,
      kind: "cancel",
    });
  }

  return options;
}

// ── Working Locations & Partner Metrics (Canonical 5-Stage & DB-Verified) ───

export interface WorkingLocationStats {
  location: {
    id: string;
    city: string;
    state: string;
    active: boolean;
    created_at: string;
  };
  assignedPartners: ReferralPartner[];
  referredShopsCount: number;
  totalCityShopsCount: number;
}

export function computeWorkingLocationMetrics(
  locations: Array<{ id: string; city: string; state: string; active: boolean; created_at: string }>,
  partners: ReferralPartner[],
  clients: Client[]
): WorkingLocationStats[] {
  const nonArchivedClients = clients.filter((c) => !c.archived_at);
  return locations.map((loc) => {
    const cityNorm = loc.city.trim().toLowerCase();
    const assignedPartners = partners.filter((p) =>
      (p.working_locations || []).some((wl) => wl.trim().toLowerCase() === cityNorm)
    );
    const cityClients = nonArchivedClients.filter(
      (c) => (c.city || "").trim().toLowerCase() === cityNorm
    );
    const referredShopsCount = cityClients.filter((c) => Boolean(c.partner_id)).length;
    return {
      location: loc,
      assignedPartners,
      referredShopsCount,
      totalCityShopsCount: cityClients.length,
    };
  });
}

export interface PartnerComputedMetrics {
  referredCount: number;
  installedCount: number;
  activeStage5Count: number;
  commissionEarned: number;
  commissionPending: number;
  commissionPaid: number;
  commissionAvailable: number;
  transactionCount: number;
}

export function computePartnerMetrics(
  partnerId: string,
  clients: Client[],
  commissions: ReferralCommission[]
): PartnerComputedMetrics {
  const referred = clients.filter((c) => !c.archived_at && c.partner_id === partnerId);
  const installedCount = referred.filter((c) => resolveClientFiveStageIdx(c) >= 4).length;
  const activeStage5Count = referred.filter((c) => resolveClientFiveStageIdx(c) === 5).length;

  const partnerComms = commissions.filter((c) => c.partner_id === partnerId);
  let commissionApproved = 0;
  let commissionAvailable = 0;
  let commissionPaid = 0;
  let commissionPending = 0;

  for (const cm of partnerComms) {
    const amt = Number(cm.amount) || 0;
    if (cm.status === "approved") commissionApproved += amt;
    else if (cm.status === "available") commissionAvailable += amt;
    else if (cm.status === "paid") commissionPaid += amt;
    else if (cm.status === "pending") commissionPending += amt;
  }

  return {
    referredCount: referred.length,
    installedCount,
    activeStage5Count,
    commissionEarned: commissionApproved + commissionAvailable + commissionPaid,
    commissionPending,
    commissionPaid,
    commissionAvailable: commissionApproved + commissionAvailable,
    transactionCount: partnerComms.length,
  };
}

// ── Supplier Passwordless Registration Helpers ──────────────────────────────

export async function checkSupplierDuplicates(params: {
  mobile: string;
  email: string;
  gstin?: string;
  existingClients?: Client[];
}): Promise<{ hasDuplicate: boolean; messages: string[] }> {
  const cleanMob = params.mobile.replace(/\D/g, "").slice(-10);
  const cleanEmail = params.email.trim().toLowerCase();
  const cleanGstin = (params.gstin || "").trim().toUpperCase();
  const messages: string[] = [];

  try {
    const { data, error } = await supabase.rpc("fn_check_supplier_registration_duplicates", {
      p_mobile: cleanMob,
      p_email: cleanEmail,
      p_gstin: cleanGstin || null,
    });
    if (!error && data) {
      if ((data as any).duplicate_mobile) messages.push(`Mobile ${cleanMob} is already registered.`);
      if ((data as any).duplicate_email) messages.push(`Email ${cleanEmail} is already registered.`);
      if ((data as any).duplicate_gstin) messages.push(`GSTIN ${cleanGstin} is already registered.`);
      return { hasDuplicate: messages.length > 0, messages };
    }
  } catch {
    // Safe fallback below
  }

  const list = params.existingClients || (await fetchClients().catch(() => []));
  if (list.some((c) => c.phone.replace(/\D/g, "").slice(-10) === cleanMob)) {
    messages.push(`Mobile ${cleanMob} is already registered to an existing client.`);
  }
  if (cleanEmail && list.some((c) => (c.email || "").trim().toLowerCase() === cleanEmail)) {
    messages.push(`Email ${cleanEmail} is already registered to an existing client.`);
  }
  if (cleanGstin && list.some((c) => (c.gst_no || "").trim().toUpperCase() === cleanGstin)) {
    messages.push(`GSTIN ${cleanGstin} is already registered to an existing client.`);
  }

  return { hasDuplicate: messages.length > 0, messages };
}

export async function uploadLogoToStorage(
  file: File,
  tenantId: string,
  buckets: string[] = ["supplier-logos"]
): Promise<{ publicUrl: string; storagePath: string; error?: string }> {
  const allowed = ["image/png", "image/jpeg", "image/jpg", "image/webp"];
  if (!allowed.includes(file.type)) {
    return { publicUrl: "", storagePath: "", error: "Only PNG, JPG, JPEG, or WebP images are supported." };
  }
  if (file.size > 2 * 1024 * 1024) {
    return { publicUrl: "", storagePath: "", error: "Logo image must be under 2 MB." };
  }

  const ext = file.name.split(".").pop()?.toLowerCase() || "png";
  const path = `${tenantId}/logo-${Date.now()}.${ext}`;
  let lastErrorMsg = "";

  for (const bucket of buckets) {
    const { error } = await supabase.storage.from(bucket).upload(path, file, {
      upsert: true,
      contentType: file.type,
    });
    if (!error) {
      const { data } = supabase.storage.from(bucket).getPublicUrl(path);
      return { publicUrl: data.publicUrl, storagePath: path };
    }
    lastErrorMsg = error.message;
  }

  return {
    publicUrl: "",
    storagePath: "",
    error: `Storage upload failed (${lastErrorMsg}). Verify storage bucket exists or paste an HTTPS image URL.`,
  };
}

export async function uploadSupplierLogoToStorage(
  file: File,
  tenantId: string
): Promise<{ publicUrl: string; storagePath: string; error?: string }> {
  return uploadLogoToStorage(file, tenantId, ["supplier-logos"]);
}

export async function uploadClientLogoToStorage(
  file: File,
  tenantId: string
): Promise<{ publicUrl: string; storagePath: string; error?: string }> {
  return uploadLogoToStorage(file, tenantId, ["shop-logos", "supplier-logos"]);
}

export async function sendSupplierActivationInvite(params: {
  clientId: string;
  tenantId: string;
  companyId: string;
  companyName: string;
  ownerName: string;
  mobile: string;
  email: string;
}): Promise<{
  success: boolean;
  emailDispatched: boolean;
  activationUrl?: string;
  activationStatus?: string;
  error?: string;
}> {
  const { data: sessionData } = await supabase.auth.getSession();
  const jwt = sessionData?.session?.access_token;
  if (!jwt) {
    return { success: false, emailDispatched: false, error: "Super Admin session expired." };
  }

  const appOrigin = typeof window !== "undefined" ? window.location.origin : "";
  const { data, error } = await supabase.functions.invoke("supplier-onboarding-invite", {
    headers: { Authorization: `Bearer ${jwt}` },
    body: {
      action: "invite",
      client_id: params.clientId,
      tenant_id: params.tenantId,
      company_id: params.companyId,
      company_name: params.companyName,
      owner_name: params.ownerName,
      mobile: params.mobile,
      email: params.email,
      app_origin: appOrigin,
    },
  });

  if (error) {
    return {
      success: false,
      emailDispatched: false,
      error: error.message || "Failed to dispatch supplier invitation.",
    };
  }

  return {
    success: Boolean((data as any)?.success),
    emailDispatched: Boolean((data as any)?.email_dispatched),
    activationUrl: (data as any)?.activation_url,
    activationStatus: (data as any)?.activation_status,
    error: (data as any)?.error,
  };
}
