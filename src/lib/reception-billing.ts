export type ReceptionPaymentMode = "Cash" | "Online" | "Split";
export type ReceptionPaymentStatus = "Paid" | "Partially Paid" | "Unpaid";
export type ReceptionServiceCategory = "sugar_test" | "ecg" | "general";

export interface ReceptionService {
  id: string;
  tenant_id: string;
  service_name: string;
  description?: string | null;
  default_amount: number;
  allow_amount_edit: boolean;
  service_category: ReceptionServiceCategory;
  active: boolean;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReceptionSelectedServiceItem {
  service_id: string;
  service_name: string;
  service_category: ReceptionServiceCategory;
  amount: number;
  quantity: number;
}

export interface ReceptionInvoice {
  id: string;
  tenant_id: string;
  invoice_number: string;
  invoice_date: string;
  invoice_type: "op_only" | "services_only" | "combined";
  patient_id: string;
  visit_id?: string | null;
  doctor_name?: string | null;
  token_number?: number | null;
  op_fee: number;
  services_total: number;
  total_amount: number;
  payment_mode: ReceptionPaymentMode;
  cash_amount: number;
  online_amount: number;
  paid_amount: number;
  balance_amount: number;
  payment_status: ReceptionPaymentStatus;
  transaction_ref?: string | null;
  idempotency_key?: string | null;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReceptionInvoiceItem {
  id: string;
  tenant_id: string;
  invoice_id: string;
  item_type: "op_consultation" | "additional_service";
  service_id?: string | null;
  item_name: string;
  service_category: "op_consultation" | ReceptionServiceCategory;
  unit_amount: number;
  quantity: number;
  line_total: number;
  created_at: string;
}

export interface PaymentBreakdownResult {
  valid: boolean;
  error?: string;
  cashAmount: number;
  onlineAmount: number;
  paidAmount: number;
  balanceAmount: number;
  paymentStatus: ReceptionPaymentStatus;
}

export function roundMoney(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round(val * 100) / 100;
}

export function classifyServiceCategory(
  serviceName: string,
  explicitCategory?: string | null
): ReceptionServiceCategory {
  if (explicitCategory === "sugar_test" || explicitCategory === "ecg" || explicitCategory === "general") {
    return explicitCategory;
  }
  const lower = (serviceName || "").trim().toLowerCase();
  if (lower.includes("sugar")) return "sugar_test";
  if (lower === "ecg" || lower.includes("ecg")) return "ecg";
  return "general";
}

export function calculatePaymentBreakdown(params: {
  totalAmount: number;
  paymentMode: ReceptionPaymentMode;
  cashAmount: number;
  onlineAmount: number;
  transactionRef?: string;
}): PaymentBreakdownResult {
  const totalAmount = roundMoney(Math.max(0, Number(params.totalAmount) || 0));
  let cashAmount = roundMoney(Number(params.cashAmount) || 0);
  let onlineAmount = roundMoney(Number(params.onlineAmount) || 0);

  if (cashAmount < 0 || onlineAmount < 0) {
    return {
      valid: false,
      error: "Payment amounts cannot be negative.",
      cashAmount: 0,
      onlineAmount: 0,
      paidAmount: 0,
      balanceAmount: totalAmount,
      paymentStatus: totalAmount === 0 ? "Paid" : "Unpaid",
    };
  }

  if (params.paymentMode === "Cash") {
    onlineAmount = 0;
  } else if (params.paymentMode === "Online") {
    cashAmount = 0;
  }

  const paidAmount = roundMoney(cashAmount + onlineAmount);
  if (paidAmount > totalAmount + 0.001) {
    return {
      valid: false,
      error: `Paid amount (₹${paidAmount.toFixed(2)}) cannot exceed Total Bill (₹${totalAmount.toFixed(2)}).`,
      cashAmount,
      onlineAmount,
      paidAmount,
      balanceAmount: 0,
      paymentStatus: "Paid",
    };
  }

  const balanceAmount = roundMoney(Math.max(0, totalAmount - paidAmount));
  let paymentStatus: ReceptionPaymentStatus = "Unpaid";
  if (totalAmount === 0 || paidAmount >= totalAmount - 0.001) {
    paymentStatus = "Paid";
  } else if (paidAmount > 0) {
    paymentStatus = "Partially Paid";
  }

  return {
    valid: true,
    cashAmount,
    onlineAmount,
    paidAmount,
    balanceAmount,
    paymentStatus,
  };
}

export function computeNextDailyTokenPreview(
  visits: Array<{ visit_date: string; token_number: number }>,
  targetDate: string
): number {
  const maxTok = visits
    .filter((v) => v.visit_date === targetDate)
    .reduce((max, v) => Math.max(max, Number(v.token_number) || 0), 0);
  return maxTok + 1;
}

export interface OpCollectionReport {
  totalOpVisits: number;
  registeredOpVisits: number;
  walkInOpVisits: number;
  totalOpFees: number;
  cashCollection: number;
  onlineCollection: number;
  outstandingOpAmount: number;
}

export interface ServicesCollectionReport {
  totalServicesSold: number;
  sugarTestCount: number;
  ecgCount: number;
  otherServicesCount: number;
  totalServiceRevenue: number;
  cashCollection: number;
  onlineCollection: number;
  outstandingServiceAmount: number;
}

export interface CombinedRevenueReport {
  opConsultationFees: number;
  sugarTestRevenue: number;
  ecgRevenue: number;
  otherServicesRevenue: number;
  totalRevenue: number;
  totalCollected: number;
  totalOutstanding: number;
}

export interface DynamicServiceBreakdownRow {
  serviceName: string;
  isOpConsultation: boolean;
  count: number;
  amount: number;
  percentage: number;
}

export interface PatientRevenueRow {
  patientId: string;
  visitsCount: number;
  invoicesCount: number;
  totalBilled: number;
  totalCollected: number;
  outstanding: number;
}

export interface DoctorRevenueRow {
  doctorName: string;
  visitsCount: number;
  opFees: number;
  totalBilled: number;
}

export function getPeriodDateRange(
  preset: "today" | "yesterday" | "week" | "month" | "year" | "custom",
  todayStr: string
): { fromDate: string; toDate: string } {
  const base = new Date(`${todayStr}T00:00:00`);
  const fmt = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  };

  if (preset === "today") return { fromDate: todayStr, toDate: todayStr };
  if (preset === "yesterday") {
    const y = new Date(base.getTime() - 86400000);
    const s = fmt(y);
    return { fromDate: s, toDate: s };
  }
  if (preset === "week") {
    const w = new Date(base.getTime() - 6 * 86400000);
    return { fromDate: fmt(w), toDate: todayStr };
  }
  if (preset === "month") {
    return { fromDate: `${todayStr.slice(0, 8)}01`, toDate: todayStr };
  }
  if (preset === "year") {
    return { fromDate: `${todayStr.slice(0, 4)}-01-01`, toDate: todayStr };
  }
  return { fromDate: todayStr, toDate: todayStr };
}

export function computeReceptionRevenueReports(params: {
  visits: Array<{ visit_date: string; op_type: string; op_fee?: number | null; patient_id?: string; doctor_name?: string | null }>;
  invoices: ReceptionInvoice[];
  invoiceItems: ReceptionInvoiceItem[];
  fromDate: string;
  toDate: string;
}): {
  opReport: OpCollectionReport;
  servicesReport: ServicesCollectionReport;
  combinedReport: CombinedRevenueReport;
  serviceBreakdown: DynamicServiceBreakdownRow[];
  patientBreakdown: PatientRevenueRow[];
  doctorBreakdown: DoctorRevenueRow[];
  totalServiceTransactions: number;
} {
  const inRange = (d: string) => {
    if (params.fromDate && d < params.fromDate) return false;
    if (params.toDate && d > params.toDate) return false;
    return true;
  };

  const filteredVisits = params.visits.filter((v) => inRange(v.visit_date));
  const filteredInvoices = params.invoices.filter((inv) => inRange(inv.invoice_date));
  const invoiceIds = new Set(filteredInvoices.map((inv) => inv.id));
  const filteredItems = params.invoiceItems.filter((item) => invoiceIds.has(item.invoice_id));

  let totalOpFees = 0;
  let opCash = 0;
  let opOnline = 0;
  let opOutstanding = 0;

  let totalServiceRevenue = 0;
  let svcCash = 0;
  let svcOnline = 0;
  let svcOutstanding = 0;

  for (const inv of filteredInvoices) {
    const opAmt = roundMoney(Number(inv.op_fee) || 0);
    const svcAmt = roundMoney(Number(inv.services_total) || 0);
    const total = roundMoney(Number(inv.total_amount) || opAmt + svcAmt);
    const paid = roundMoney(Number(inv.paid_amount) || 0);
    const cash = roundMoney(Number(inv.cash_amount) || 0);
    const online = roundMoney(Number(inv.online_amount) || 0);

    totalOpFees = roundMoney(totalOpFees + opAmt);
    totalServiceRevenue = roundMoney(totalServiceRevenue + svcAmt);

    if (total <= 0) continue;

    const opShare = opAmt / total;
    const svcShare = svcAmt / total;

    const opCollected = roundMoney(paid * opShare);
    const svcCollected = roundMoney(paid - opCollected);

    opOutstanding = roundMoney(opOutstanding + Math.max(0, opAmt - opCollected));
    svcOutstanding = roundMoney(svcOutstanding + Math.max(0, svcAmt - svcCollected));

    if (paid > 0) {
      const cashRatio = cash / paid;
      const onlineRatio = online / paid;
      opCash = roundMoney(opCash + opCollected * cashRatio);
      opOnline = roundMoney(opOnline + opCollected * onlineRatio);
      svcCash = roundMoney(svcCash + svcCollected * cashRatio);
      svcOnline = roundMoney(svcOnline + svcCollected * onlineRatio);
    }
  }

  let totalServicesSold = 0;
  let sugarTestCount = 0;
  let ecgCount = 0;
  let otherServicesCount = 0;
  let sugarTestRevenue = 0;
  let ecgRevenue = 0;
  let otherServicesRevenue = 0;

  const svcAgg = new Map<string, { isOp: boolean; count: number; amount: number }>();

  if (totalOpFees > 0 || filteredVisits.length > 0) {
    svcAgg.set("OP Consultation", {
      isOp: true,
      count: filteredVisits.length,
      amount: totalOpFees,
    });
  }

  for (const item of filteredItems) {
    if (item.item_type !== "additional_service") continue;
    const qty = Math.max(1, Number(item.quantity) || 1);
    const lineTotal = roundMoney(Number(item.line_total) || 0);
    const cat = classifyServiceCategory(item.item_name, item.service_category);
    totalServicesSold += qty;
    if (cat === "sugar_test") {
      sugarTestCount += qty;
      sugarTestRevenue = roundMoney(sugarTestRevenue + lineTotal);
    } else if (cat === "ecg") {
      ecgCount += qty;
      ecgRevenue = roundMoney(ecgRevenue + lineTotal);
    } else {
      otherServicesCount += qty;
      otherServicesRevenue = roundMoney(otherServicesRevenue + lineTotal);
    }

    const key = (item.item_name || "Additional Service").trim();
    const prev = svcAgg.get(key) || { isOp: false, count: 0, amount: 0 };
    svcAgg.set(key, {
      isOp: false,
      count: prev.count + qty,
      amount: roundMoney(prev.amount + lineTotal),
    });
  }

  const totalRevenue = roundMoney(totalOpFees + sugarTestRevenue + ecgRevenue + otherServicesRevenue);
  const serviceBreakdown: DynamicServiceBreakdownRow[] = Array.from(svcAgg.entries())
    .map(([serviceName, row]) => ({
      serviceName,
      isOpConsultation: row.isOp,
      count: row.count,
      amount: row.amount,
      percentage: totalRevenue > 0 ? roundMoney((row.amount / totalRevenue) * 100) : 0,
    }))
    .sort((a, b) => (a.isOpConsultation ? -1 : b.isOpConsultation ? 1 : b.amount - a.amount));

  // Patient-wise aggregation
  const pAgg = new Map<string, PatientRevenueRow>();
  for (const v of filteredVisits) {
    if (!v.patient_id) continue;
    const cur = pAgg.get(v.patient_id) || {
      patientId: v.patient_id,
      visitsCount: 0,
      invoicesCount: 0,
      totalBilled: 0,
      totalCollected: 0,
      outstanding: 0,
    };
    cur.visitsCount += 1;
    pAgg.set(v.patient_id, cur);
  }
  for (const inv of filteredInvoices) {
    const cur = pAgg.get(inv.patient_id) || {
      patientId: inv.patient_id,
      visitsCount: 0,
      invoicesCount: 0,
      totalBilled: 0,
      totalCollected: 0,
      outstanding: 0,
    };
    cur.invoicesCount += 1;
    cur.totalBilled = roundMoney(cur.totalBilled + Number(inv.total_amount || 0));
    cur.totalCollected = roundMoney(cur.totalCollected + Number(inv.paid_amount || 0));
    cur.outstanding = roundMoney(cur.outstanding + Number(inv.balance_amount || 0));
    pAgg.set(inv.patient_id, cur);
  }
  const patientBreakdown = Array.from(pAgg.values()).sort((a, b) => b.totalBilled - a.totalBilled);

  // Doctor-wise aggregation
  const dAgg = new Map<string, DoctorRevenueRow>();
  const visitInvMap = new Map<string, ReceptionInvoice>();
  for (const inv of filteredInvoices) {
    if (inv.visit_id) visitInvMap.set(inv.visit_id, inv);
  }
  for (const v of filteredVisits as Array<{ id?: string; doctor_name?: string | null; op_fee?: number | null }>) {
    const dName = (v.doctor_name || "Unassigned").trim() || "Unassigned";
    const cur = dAgg.get(dName) || { doctorName: dName, visitsCount: 0, opFees: 0, totalBilled: 0 };
    cur.visitsCount += 1;
    const inv = v.id ? visitInvMap.get(v.id) : undefined;
    const opAmt = inv ? Number(inv.op_fee || 0) : Number(v.op_fee || 0);
    const totalAmt = inv ? Number(inv.total_amount || 0) : opAmt;
    cur.opFees = roundMoney(cur.opFees + opAmt);
    cur.totalBilled = roundMoney(cur.totalBilled + totalAmt);
    dAgg.set(dName, cur);
  }
  const doctorBreakdown = Array.from(dAgg.values()).sort((a, b) => b.totalBilled - a.totalBilled);

  const opReport: OpCollectionReport = {
    totalOpVisits: filteredVisits.length,
    registeredOpVisits: filteredVisits.filter((v) => v.op_type === "Registered").length,
    walkInOpVisits: filteredVisits.filter((v) => v.op_type === "Walk-in").length,
    totalOpFees,
    cashCollection: opCash,
    onlineCollection: opOnline,
    outstandingOpAmount: opOutstanding,
  };

  const servicesReport: ServicesCollectionReport = {
    totalServicesSold,
    sugarTestCount,
    ecgCount,
    otherServicesCount,
    totalServiceRevenue,
    cashCollection: svcCash,
    onlineCollection: svcOnline,
    outstandingServiceAmount: svcOutstanding,
  };

  const totalCollected = roundMoney(opCash + opOnline + svcCash + svcOnline);
  const totalOutstanding = roundMoney(opOutstanding + svcOutstanding);

  const combinedReport: CombinedRevenueReport = {
    opConsultationFees: totalOpFees,
    sugarTestRevenue,
    ecgRevenue,
    otherServicesRevenue,
    totalRevenue,
    totalCollected,
    totalOutstanding,
  };

  return {
    opReport,
    servicesReport,
    combinedReport,
    serviceBreakdown,
    patientBreakdown,
    doctorBreakdown,
    totalServiceTransactions: totalServicesSold,
  };
}

/**
 * In-memory adapter converting a Reception OP / Additional Services invoice
 * into a Sale-compatible object for rendering through the existing Settings
 * print template engine (`printReceipt` / `buildInvoiceDocumentHTML`) without
 * creating any Billing/POS sales records.
 */
export function buildReceptionSaleAdapter(params: {
  invoice: ReceptionInvoice;
  items: ReceptionInvoiceItem[];
  patient: {
    patient_name?: string | null;
    uhid?: string | null;
    mobile_number?: string | null;
  };
}) {
  const { invoice, items, patient } = params;
  const uhidPart = patient.uhid ? `UHID: ${patient.uhid}` : "";
  const tokenPart = invoice.token_number ? `Token #${invoice.token_number}` : "";
  const metaSuffix = [uhidPart, tokenPart].filter(Boolean).join(" · ");
  const customerName = metaSuffix
    ? `${patient.patient_name || "Patient"} (${metaSuffix})`
    : patient.patient_name || "Patient";

  const effectiveItems =
    items.length > 0
      ? items
      : [
          {
            id: `${invoice.id}-fallback`,
            tenant_id: invoice.tenant_id,
            invoice_id: invoice.id,
            item_type: "op_consultation" as const,
            service_id: null,
            item_name: invoice.invoice_type === "services_only" ? "Additional Services" : "OP Consultation",
            service_category: "op_consultation" as const,
            unit_amount: invoice.total_amount,
            quantity: 1,
            line_total: invoice.total_amount,
            created_at: invoice.created_at,
          },
        ];

  const paymentSummary = [
    invoice.payment_mode,
    invoice.payment_status,
    `Paid ₹${Number(invoice.paid_amount || 0).toFixed(2)}`,
    `Bal ₹${Number(invoice.balance_amount || 0).toFixed(2)}`,
    invoice.transaction_ref ? `Ref: ${invoice.transaction_ref}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return {
    id: invoice.invoice_number,
    date: invoice.invoice_date,
    customerName,
    phone: patient.mobile_number || "",
    doctor: invoice.doctor_name || "",
    payment: paymentSummary as any,
    cashierName: invoice.created_by || "Reception",
    items: effectiveItems.map((it) => ({
      id: it.id,
      name: it.item_name,
      batch: invoice.token_number ? `Token #${invoice.token_number}` : "OP",
      mrp: Number(it.unit_amount || 0),
      unitMrp: Number(it.unit_amount || 0),
      qty: Number(it.quantity || 1),
      totalUnits: Number(it.quantity || 1),
      gst: 0,
      discount: 0,
      total: Number(it.line_total || 0),
    })),
    sub: Number(invoice.total_amount || 0),
    disc: 0,
    gst: 0,
    grand: Number(invoice.total_amount || 0),
  };
}
