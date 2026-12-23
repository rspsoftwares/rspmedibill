// ── RSP MediBill ERP (Supplier / Distributor Edition): Store & Pure Logic ────
import {
  evaluateSubscriptionAccess,
  isEntitlementFeatureEnabled,
  type ClientEntitlementSnapshot,
} from "@/lib/editions-plans";

export type SupplierUserRole =
  | "supplier_owner"
  | "branch_manager"
  | "accountant"
  | "staff";

export interface SupplierCompany {
  id: string;
  clientId?: string;
  tenantId: string;
  productEditionId: "rsp_medibill_erp";
  companyName: string;
  ownerName: string;
  contactPerson?: string;
  mobile: string;
  email?: string;
  gstin?: string;
  drugLicenseNo?: string;
  panNo?: string;
  address?: string;
  state: string;
  district?: string;
  city?: string;
  pincode?: string;
  logoUrl?: string;
  invoicePrefix: string;
  termsAndConditions: string;
  allowNegativeStock: boolean;
  bankDetails?: string;
  upiId?: string;
  status: "trial" | "demo" | "active" | "expired" | "suspended" | "inactive";
  createdAt: string;
  updatedAt: string;
}

export interface SupplierBranch {
  id: string;
  companyId: string;
  branchCode: string;
  branchName: string;
  isHeadOffice: boolean;
  address?: string;
  city?: string;
  district?: string;
  state: string;
  pincode?: string;
  contactPerson?: string;
  phone?: string;
  gstin?: string;
  status: "active" | "inactive";
  createdAt: string;
}

export interface SupplierStaffUser {
  id: string;
  companyId: string;
  branchId?: string | null;
  fullName: string;
  phone: string;
  email?: string;
  role: SupplierUserRole;
  permissions: {
    customers: boolean;
    products: boolean;
    inventory: boolean;
    purchases: boolean;
    invoices: boolean;
    cancelInvoices: boolean;
    payments: boolean;
    reports: boolean;
    branches: boolean;
    staff: boolean;
  };
  isActive: boolean;
  createdAt: string;
}

export interface SupplierRetailerCustomer {
  id: string;
  companyId: string;
  branchId?: string;
  customerType: "registered_retailer" | "external_retailer";
  linkedTenantId?: string;
  shopName: string;
  ownerName: string;
  contactPerson?: string;
  mobile: string;
  email?: string;
  gstin?: string;
  drugLicenseNo?: string;
  address?: string;
  district?: string;
  state: string;
  pincode?: string;
  openingBalance: number;
  currentBalance: number;
  creditLimit: number;
  paymentTerms: string;
  status: "active" | "inactive" | "blocked";
  createdAt: string;
}

export interface SupplierProduct {
  id: string;
  companyId: string;
  globalMedicineId?: string;
  medicineName: string;
  manufacturer: string;
  medicineType: string;
  composition: string;
  strength: string;
  dosageForm: string;
  packSize: string;
  hsnCode: string;
  gstPercent: number;
  mrp: number;
  purchaseRate: number;
  sellingRate: number;
  minStockLevel: number;
  status: "active" | "inactive";
  createdAt: string;
}

export interface SupplierBatch {
  id: string;
  companyId: string;
  branchId: string;
  productId: string;
  batchNumber: string;
  expiryDate: string; // YYYY-MM-DD
  qtyAvailable: number;
  freeQtyAvailable: number;
  purchaseRate: number;
  sellingRate: number;
  mrp: number;
  gstPercent: number;
  rackLocation?: string;
  status: "active" | "quarantined" | "expired" | "depleted";
  updatedAt: string;
}

export interface SupplierPurchaseItem {
  id: string;
  productId: string;
  batchId: string;
  medicineName: string;
  batchNumber: string;
  expiryDate: string;
  qty: number;
  freeQty: number;
  purchaseRate: number;
  sellingRate: number;
  mrp: number;
  gstPercent: number;
  lineTotal: number;
}

export interface SupplierPurchase {
  id: string;
  companyId: string;
  branchId: string;
  vendorName: string;
  vendorGstin?: string;
  vendorPhone?: string;
  billNumber: string;
  purchaseDate: string;
  subtotal: number;
  taxAmount: number;
  grandTotal: number;
  amountPaid: number;
  balanceDue: number;
  paymentMode: string;
  notes?: string;
  items: SupplierPurchaseItem[];
  createdAt: string;
}

export interface SupplierInvoiceLineInput {
  productId: string;
  batchId: string;
  medicineName: string;
  hsnCode: string;
  packSize: string;
  batchNumber: string;
  expiryDate: string;
  qty: number;
  freeQty: number;
  mrp: number;
  sellingRate: number;
  discountPercent: number;
  gstPercent: number;
}

export interface SupplierInvoiceLineCalculated extends SupplierInvoiceLineInput {
  id: string;
  grossAmount: number;
  discountAmount: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  lineTotal: number;
}

export interface SupplierSalesInvoice {
  id: string;
  companyId: string;
  branchId: string;
  customerId: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  status: "draft" | "finalized" | "cancelled";
  paymentStatus: "unpaid" | "partial" | "paid";
  taxMode: "intra_state" | "inter_state";
  placeOfSupply: string;
  customerName: string;
  customerGstin?: string;
  customerPhone?: string;
  billingAddress?: string;
  shippingAddress?: string;
  paymentTerms: string;
  subtotal: number;
  discountTotal: number;
  taxableValue: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  additionalCharges: number;
  roundOff: number;
  grandTotal: number;
  amountReceived: number;
  balanceDue: number;
  notes?: string;
  idempotencyKey?: string;
  cancelReason?: string;
  cancelledAt?: string;
  createdByName?: string;
  items: SupplierInvoiceLineCalculated[];
  createdAt: string;
}

export interface SupplierSalesReturn {
  id: string;
  companyId: string;
  branchId: string;
  customerId: string;
  customerName: string;
  invoiceId?: string;
  invoiceNumber?: string;
  returnNumber: string;
  returnDate: string;
  reason: string;
  subtotal: number;
  taxAmount: number;
  grandTotal: number;
  items: {
    id: string;
    productId: string;
    batchId: string;
    medicineName: string;
    batchNumber: string;
    qty: number;
    rate: number;
    gstPercent: number;
    lineTotal: number;
  }[];
  createdAt: string;
}

export interface SupplierPayment {
  id: string;
  companyId: string;
  branchId: string;
  customerId: string;
  customerName: string;
  receiptNumber: string;
  paymentDate: string;
  paymentMethod: "cash" | "upi" | "bank_transfer" | "cheque" | "other";
  referenceNumber?: string;
  amount: number;
  unallocatedAmount: number;
  notes?: string;
  allocations: { invoiceId: string; invoiceNumber: string; amount: number }[];
  createdAt: string;
}

export interface SupplierLedgerEntry {
  id: string;
  companyId: string;
  branchId?: string;
  ledgerType: "customer" | "vendor";
  partyId: string;
  partyName: string;
  entryDate: string;
  referenceType: string;
  referenceId: string;
  referenceNo?: string;
  debitAmount: number;
  creditAmount: number;
  balanceAfter: number;
  narration: string;
  createdAt: string;
}

export interface SupplierStockMovement {
  id: string;
  companyId: string;
  branchId: string;
  productId: string;
  batchId?: string;
  batchNumber?: string;
  movementType:
    | "purchase"
    | "sale"
    | "sale_cancel"
    | "sales_return"
    | "transfer_out"
    | "transfer_in"
    | "adjustment";
  qtyChange: number;
  balanceAfter: number;
  referenceId?: string;
  referenceNo?: string;
  notes?: string;
  createdAt: string;
}

export interface SupplierStockTransfer {
  id: string;
  companyId: string;
  transferNo: string;
  fromBranchId: string;
  toBranchId: string;
  productId: string;
  batchId: string;
  medicineName: string;
  batchNumber: string;
  qty: number;
  notes?: string;
  createdAt: string;
}

export interface SupplierAuditLog {
  id: string;
  companyId: string;
  branchId?: string;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: string;
}

export interface SupplierErpState {
  company: SupplierCompany;
  branches: SupplierBranch[];
  staff: SupplierStaffUser[];
  customers: SupplierRetailerCustomer[];
  products: SupplierProduct[];
  batches: SupplierBatch[];
  purchases: SupplierPurchase[];
  invoices: SupplierSalesInvoice[];
  salesReturns: SupplierSalesReturn[];
  payments: SupplierPayment[];
  ledgerEntries: SupplierLedgerEntry[];
  stockMovements: SupplierStockMovement[];
  stockTransfers: SupplierStockTransfer[];
  auditLogs: SupplierAuditLog[];
  invoiceCounterByBranch: Record<string, number>;
  entitlements: ClientEntitlementSnapshot;
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export function rolePermissionsFor(role: SupplierUserRole): SupplierStaffUser["permissions"] {
  switch (role) {
    case "supplier_owner":
      return {
        customers: true,
        products: true,
        inventory: true,
        purchases: true,
        invoices: true,
        cancelInvoices: true,
        payments: true,
        reports: true,
        branches: true,
        staff: true,
      };
    case "branch_manager":
      return {
        customers: true,
        products: true,
        inventory: true,
        purchases: true,
        invoices: true,
        cancelInvoices: true,
        payments: true,
        reports: true,
        branches: false,
        staff: true,
      };
    case "accountant":
      return {
        customers: true,
        products: false,
        inventory: false,
        purchases: true,
        invoices: true,
        cancelInvoices: true,
        payments: true,
        reports: true,
        branches: false,
        staff: false,
      };
    case "staff":
    default:
      return {
        customers: true,
        products: true,
        inventory: true,
        purchases: true,
        invoices: true,
        cancelInvoices: false,
        payments: true,
        reports: false,
        branches: false,
        staff: false,
      };
  }
}

export function calculateSupplierInvoiceTotals(
  items: SupplierInvoiceLineInput[],
  supplierState: string,
  customerState: string,
  additionalCharges = 0
): {
  taxMode: "intra_state" | "inter_state";
  lines: SupplierInvoiceLineCalculated[];
  subtotal: number;
  discountTotal: number;
  taxableValue: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  additionalCharges: number;
  roundOff: number;
  grandTotal: number;
} {
  const sState = (supplierState || "Karnataka").trim().toLowerCase();
  const cState = (customerState || sState).trim().toLowerCase();
  const taxMode: "intra_state" | "inter_state" = sState === cState ? "intra_state" : "inter_state";

  let subtotal = 0;
  let discountTotal = 0;
  let taxableValue = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let igstTotal = 0;

  const lines: SupplierInvoiceLineCalculated[] = items.map((item, idx) => {
    const qty = Math.max(0, Number(item.qty) || 0);
    const rate = Math.max(0, Number(item.sellingRate) || 0);
    const discPct = Math.min(100, Math.max(0, Number(item.discountPercent) || 0));
    const gstPct = Math.max(0, Number(item.gstPercent) || 0);

    const grossAmount = round2(qty * rate);
    const discountAmount = round2(grossAmount * (discPct / 100));
    const taxableAmount = round2(grossAmount - discountAmount);
    const gstAmount = round2(taxableAmount * (gstPct / 100));

    let cgstAmount = 0;
    let sgstAmount = 0;
    let igstAmount = 0;

    if (taxMode === "intra_state") {
      cgstAmount = round2(gstAmount / 2);
      sgstAmount = round2(gstAmount - cgstAmount);
    } else {
      igstAmount = gstAmount;
    }

    const lineTotal = round2(taxableAmount + cgstAmount + sgstAmount + igstAmount);

    subtotal = round2(subtotal + grossAmount);
    discountTotal = round2(discountTotal + discountAmount);
    taxableValue = round2(taxableValue + taxableAmount);
    cgstTotal = round2(cgstTotal + cgstAmount);
    sgstTotal = round2(sgstTotal + sgstAmount);
    igstTotal = round2(igstTotal + igstAmount);

    return {
      ...item,
      id: `LINE-${idx + 1}-${item.batchId}`,
      grossAmount,
      discountAmount,
      taxableAmount,
      cgstAmount,
      sgstAmount,
      igstAmount,
      lineTotal,
    };
  });

  const charges = round2(Math.max(0, Number(additionalCharges) || 0));
  const exactTotal = round2(taxableValue + cgstTotal + sgstTotal + igstTotal + charges);
  const grandTotal = Math.round(exactTotal);
  const roundOff = round2(grandTotal - exactTotal);

  return {
    taxMode,
    lines,
    subtotal,
    discountTotal,
    taxableValue,
    cgstTotal,
    sgstTotal,
    igstTotal,
    additionalCharges: charges,
    roundOff,
    grandTotal,
  };
}

export function buildSupplierGstReport(invoices: SupplierSalesInvoice[]) {
  const activeInvoices = invoices.filter((inv) => inv.status === "finalized");
  const hsnMap = new Map<
    string,
    {
      hsnCode: string;
      gstPercent: number;
      qty: number;
      taxableValue: number;
      cgstAmount: number;
      sgstAmount: number;
      igstAmount: number;
      totalTax: number;
      totalValue: number;
    }
  >();

  let totalTaxable = 0;
  let totalCgst = 0;
  let totalSgst = 0;
  let totalIgst = 0;
  let totalGrand = 0;

  for (const inv of activeInvoices) {
    totalTaxable = round2(totalTaxable + inv.taxableValue);
    totalCgst = round2(totalCgst + inv.cgstTotal);
    totalSgst = round2(totalSgst + inv.sgstTotal);
    totalIgst = round2(totalIgst + inv.igstTotal);
    totalGrand = round2(totalGrand + inv.grandTotal);

    for (const line of inv.items) {
      const key = `${line.hsnCode || "3004"}::${line.gstPercent}`;
      const existing = hsnMap.get(key) || {
        hsnCode: line.hsnCode || "3004",
        gstPercent: line.gstPercent,
        qty: 0,
        taxableValue: 0,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        totalTax: 0,
        totalValue: 0,
      };
      existing.qty += line.qty;
      existing.taxableValue = round2(existing.taxableValue + line.taxableAmount);
      existing.cgstAmount = round2(existing.cgstAmount + line.cgstAmount);
      existing.sgstAmount = round2(existing.sgstAmount + line.sgstAmount);
      existing.igstAmount = round2(existing.igstAmount + line.igstAmount);
      existing.totalTax = round2(existing.cgstAmount + existing.sgstAmount + existing.igstAmount);
      existing.totalValue = round2(existing.totalValue + line.lineTotal);
      hsnMap.set(key, existing);
    }
  }

  return {
    invoiceCount: activeInvoices.length,
    totalTaxable,
    totalCgst,
    totalSgst,
    totalIgst,
    totalTax: round2(totalCgst + totalSgst + totalIgst),
    totalGrand,
    hsnSummary: Array.from(hsnMap.values()).sort((a, b) => a.hsnCode.localeCompare(b.hsnCode)),
  };
}

export function computeSupplierKPIs(
  state: SupplierErpState,
  branchFilterId: string | "all" = "all",
  today = new Date()
) {
  const isoToday = today.toISOString().slice(0, 10);
  const monthPrefix = isoToday.slice(0, 7);
  const expiryHorizon = new Date(today.getTime() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const branchMatch = (bId?: string | null) =>
    branchFilterId === "all" || !bId || bId === branchFilterId;

  const activeInvoices = state.invoices.filter(
    (inv) => inv.status === "finalized" && branchMatch(inv.branchId)
  );

  const totalSalesToday = round2(
    activeInvoices
      .filter((i) => i.invoiceDate === isoToday)
      .reduce((acc, i) => acc + i.grandTotal, 0)
  );

  const monthlySales = round2(
    activeInvoices
      .filter((i) => i.invoiceDate.startsWith(monthPrefix))
      .reduce((acc, i) => acc + i.grandTotal, 0)
  );

  const totalRetailerCustomers = state.customers.filter((c) => c.status === "active").length;

  const outstandingAmount = round2(
    state.customers
      .filter((c) => c.status === "active")
      .reduce((acc, c) => acc + Math.max(0, c.currentBalance), 0)
  );

  const paymentsReceived = round2(
    state.payments
      .filter((p) => branchMatch(p.branchId))
      .reduce((acc, p) => acc + p.amount, 0)
  );

  const activeProducts = state.products.filter((p) => p.status === "active");
  const branchBatches = state.batches.filter(
    (b) => branchMatch(b.branchId) && b.qtyAvailable > 0
  );

  const totalStockValue = round2(
    branchBatches.reduce((acc, b) => acc + b.qtyAvailable * b.purchaseRate, 0)
  );

  const stockByProduct = new Map<string, number>();
  for (const b of branchBatches) {
    stockByProduct.set(b.productId, (stockByProduct.get(b.productId) || 0) + b.qtyAvailable);
  }

  const lowStockProducts = activeProducts.filter(
    (p) => (stockByProduct.get(p.id) || 0) <= p.minStockLevel
  ).length;

  const expiringStock = branchBatches.filter(
    (b) => b.expiryDate && b.expiryDate <= expiryHorizon
  ).length;

  const activeBranches = state.branches.filter((b) => b.status === "active").length;

  return {
    totalSalesToday,
    monthlySales,
    totalRetailerCustomers,
    outstandingAmount,
    paymentsReceived,
    totalMedicineProducts: activeProducts.length,
    totalStockValue,
    lowStockProducts,
    expiringStock,
    activeBranches,
  };
}

// ── Local Company-Isolated ERP Store & Atomic Operations ──────────────────────

const STORAGE_PREFIX = "rsp_supplier_erp_v1::";

export function createInitialSupplierErpState(params: {
  companyId: string;
  tenantId: string;
  companyName: string;
  ownerName: string;
  mobile: string;
  email?: string;
  gstin?: string;
  drugLicenseNo?: string;
  panNo?: string;
  address?: string;
  state?: string;
  district?: string;
  city?: string;
  pincode?: string;
  planId?: string;
  status?: string;
  expiryDate?: string;
  maxUsers?: number;
  maxBranches?: number;
  featureEntitlements?: Record<string, boolean>;
}): SupplierErpState {
  const nowIso = new Date().toISOString();
  const hqBranchId = `BR-${params.tenantId}-HQ`;

  const company: SupplierCompany = {
    id: params.companyId,
    tenantId: params.tenantId,
    productEditionId: "rsp_medibill_erp",
    companyName: params.companyName,
    ownerName: params.ownerName,
    contactPerson: params.ownerName,
    mobile: params.mobile,
    email: params.email,
    gstin: params.gstin,
    drugLicenseNo: params.drugLicenseNo,
    panNo: params.panNo,
    address: params.address,
    state: params.state || "Karnataka",
    district: params.district,
    city: params.city || "Bengaluru",
    pincode: params.pincode,
    invoicePrefix: "INV",
    termsAndConditions:
      "1. Goods once sold will not be taken back.\n2. Subject to company jurisdiction.\n3. Interest @ 18% p.a. on overdue invoices.",
    allowNegativeStock: false,
    status: (params.status as any) || "active",
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const hqBranch: SupplierBranch = {
    id: hqBranchId,
    companyId: params.companyId,
    branchCode: "HQ01",
    branchName: `${params.companyName} (Head Office)`,
    isHeadOffice: true,
    address: params.address,
    city: params.city || "Bengaluru",
    district: params.district,
    state: params.state || "Karnataka",
    pincode: params.pincode,
    contactPerson: params.ownerName,
    phone: params.mobile,
    gstin: params.gstin,
    status: "active",
    createdAt: nowIso,
  };

  const ownerUser: SupplierStaffUser = {
    id: `SU-${params.tenantId}-OWNER`,
    companyId: params.companyId,
    branchId: null,
    fullName: params.ownerName,
    phone: params.mobile,
    email: params.email,
    role: "supplier_owner",
    permissions: rolePermissionsFor("supplier_owner"),
    isActive: true,
    createdAt: nowIso,
  };

  const entitlements = evaluateSubscriptionAccess({
    businessTypeId: "supplier_distributor",
    editionId: "rsp_medibill_erp",
    planId: params.planId || "standard_monthly",
    status: params.status || "active",
    expiryDate: params.expiryDate,
    maxUsers: params.maxUsers ?? 10,
    maxBranches: params.maxBranches ?? 5,
    featureEntitlements: params.featureEntitlements,
  });

  return {
    company,
    branches: [hqBranch],
    staff: [ownerUser],
    customers: [],
    products: [],
    batches: [],
    purchases: [],
    invoices: [],
    salesReturns: [],
    payments: [],
    ledgerEntries: [],
    stockMovements: [],
    stockTransfers: [],
    auditLogs: [
      {
        id: `SAL-${Date.now()}`,
        companyId: params.companyId,
        branchId: hqBranchId,
        actorName: params.ownerName,
        actorRole: "supplier_owner",
        action: "COMPANY_INITIALIZED",
        entityType: "supplier_company",
        entityId: params.companyId,
        summary: `Initialized ${params.companyName} under RSP MediBill ERP`,
        createdAt: nowIso,
      },
    ],
    invoiceCounterByBranch: { [hqBranchId]: 0 },
    entitlements,
  };
}

export function loadSupplierErpState(
  companyId: string,
  fallbackSeed: Parameters<typeof createInitialSupplierErpState>[0]
): SupplierErpState {
  if (typeof window === "undefined") {
    return createInitialSupplierErpState(fallbackSeed);
  }
  const key = STORAGE_PREFIX + companyId;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as SupplierErpState;
      if (parsed && parsed.company?.id === companyId) {
        return parsed;
      }
    }
  } catch {
    // Re-seed if corrupted
  }
  const seeded = createInitialSupplierErpState(fallbackSeed);
  localStorage.setItem(key, JSON.stringify(seeded));
  return seeded;
}

export function saveSupplierErpState(state: SupplierErpState): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(STORAGE_PREFIX + state.company.id, JSON.stringify(state));
}

export function assertErpWritable(state: SupplierErpState): void {
  const ent = evaluateSubscriptionAccess({
    businessTypeId: "supplier_distributor",
    editionId: "rsp_medibill_erp",
    planId: state.entitlements.planId,
    status: state.company.status,
    expiryDate: state.entitlements.expiryDate,
    maxUsers: state.entitlements.maxUsers,
    maxBranches: state.entitlements.maxBranches,
    featureEntitlements: state.entitlements.featureEntitlements,
  });
  if (!ent.writable) {
    throw new Error(ent.blockedReason || "Subscription is inactive; read-only mode active.");
  }
}

export function applySupplierInvoiceAtomic(
  prevState: SupplierErpState,
  input: {
    branchId: string;
    customerId: string;
    invoiceDate: string;
    dueDate: string;
    additionalCharges?: number;
    amountReceived?: number;
    paymentMethod?: "cash" | "upi" | "bank_transfer" | "cheque" | "other";
    paymentRef?: string;
    notes?: string;
    idempotencyKey?: string;
    actorName?: string;
    items: SupplierInvoiceLineInput[];
  }
): { state: SupplierErpState; invoice: SupplierSalesInvoice; idempotentReplay: boolean } {
  assertErpWritable(prevState);

  if (input.idempotencyKey) {
    const existing = prevState.invoices.find(
      (i) => i.idempotencyKey && i.idempotencyKey === input.idempotencyKey
    );
    if (existing) {
      return { state: prevState, invoice: existing, idempotentReplay: true };
    }
  }

  const branch = prevState.branches.find(
    (b) => b.id === input.branchId && b.status === "active"
  );
  if (!branch) throw new Error("Selected branch is invalid or inactive.");

  const customer = prevState.customers.find(
    (c) => c.id === input.customerId && c.status === "active"
  );
  if (!customer) throw new Error("Selected retailer customer is invalid or inactive.");

  if (!input.items.length) {
    throw new Error("Invoice must contain at least one medicine row.");
  }

  // Validate stock availability upfront so whole operation fails atomically before mutating anything
  const batchesClone = prevState.batches.map((b) => ({ ...b }));
  for (const item of input.items) {
    if (item.qty <= 0 || item.freeQty < 0) {
      throw new Error(`Invalid quantity for ${item.medicineName}`);
    }
    const batch = batchesClone.find(
      (b) => b.id === item.batchId && b.branchId === branch.id
    );
    if (!batch) {
      throw new Error(`Batch ${item.batchNumber} not found in branch ${branch.branchName}.`);
    }
    const deduct = item.qty + item.freeQty;
    if (!prevState.company.allowNegativeStock && batch.qtyAvailable < deduct) {
      throw new Error(
        `Insufficient stock for ${item.medicineName} (Batch ${batch.batchNumber}): available ${batch.qtyAvailable}, requested ${deduct}`
      );
    }
    batch.qtyAvailable -= deduct;
    batch.status = batch.qtyAvailable <= 0 ? "depleted" : "active";
    batch.updatedAt = new Date().toISOString();
  }

  const calc = calculateSupplierInvoiceTotals(
    input.items,
    branch.state || prevState.company.state,
    customer.state || prevState.company.state,
    input.additionalCharges || 0
  );

  const nextSeq = (prevState.invoiceCounterByBranch[branch.id] || 0) + 1;
  const invoiceNumber = `${prevState.company.invoicePrefix || "INV"}-${branch.branchCode}-${String(nextSeq).padStart(5, "0")}`;
  const invoiceId = `SINV-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const nowIso = new Date().toISOString();

  const received = round2(
    Math.min(calc.grandTotal, Math.max(0, Number(input.amountReceived) || 0))
  );
  const balanceDue = round2(Math.max(0, calc.grandTotal - received));
  const paymentStatus: SupplierSalesInvoice["paymentStatus"] =
    balanceDue <= 0 ? "paid" : received > 0 ? "partial" : "unpaid";

  const invoice: SupplierSalesInvoice = {
    id: invoiceId,
    companyId: prevState.company.id,
    branchId: branch.id,
    customerId: customer.id,
    invoiceNumber,
    invoiceDate: input.invoiceDate,
    dueDate: input.dueDate,
    status: "finalized",
    paymentStatus,
    taxMode: calc.taxMode,
    placeOfSupply: customer.state,
    customerName: customer.shopName,
    customerGstin: customer.gstin,
    customerPhone: customer.mobile,
    billingAddress: customer.address,
    shippingAddress: customer.address,
    paymentTerms: customer.paymentTerms,
    subtotal: calc.subtotal,
    discountTotal: calc.discountTotal,
    taxableValue: calc.taxableValue,
    cgstTotal: calc.cgstTotal,
    sgstTotal: calc.sgstTotal,
    igstTotal: calc.igstTotal,
    additionalCharges: calc.additionalCharges,
    roundOff: calc.roundOff,
    grandTotal: calc.grandTotal,
    amountReceived: received,
    balanceDue,
    notes: input.notes,
    idempotencyKey: input.idempotencyKey,
    createdByName: input.actorName || prevState.company.ownerName,
    items: calc.lines,
    createdAt: nowIso,
  };

  const newMovements: SupplierStockMovement[] = calc.lines.map((line, i) => {
    const updatedBatch = batchesClone.find((b) => b.id === line.batchId);
    return {
      id: `SSM-${Date.now()}-${i}`,
      companyId: prevState.company.id,
      branchId: branch.id,
      productId: line.productId,
      batchId: line.batchId,
      batchNumber: line.batchNumber,
      movementType: "sale",
      qtyChange: -(line.qty + line.freeQty),
      balanceAfter: updatedBatch?.qtyAvailable ?? 0,
      referenceId: invoiceId,
      referenceNo: invoiceNumber,
      notes: `Invoice ${invoiceNumber} to ${customer.shopName}`,
      createdAt: nowIso,
    };
  });

  let runningCustomerBalance = round2(customer.currentBalance + calc.grandTotal);
  const newLedgerEntries: SupplierLedgerEntry[] = [
    {
      id: `SLE-${Date.now()}-INV`,
      companyId: prevState.company.id,
      branchId: branch.id,
      ledgerType: "customer",
      partyId: customer.id,
      partyName: customer.shopName,
      entryDate: input.invoiceDate,
      referenceType: "sales_invoice",
      referenceId: invoiceId,
      referenceNo: invoiceNumber,
      debitAmount: calc.grandTotal,
      creditAmount: 0,
      balanceAfter: runningCustomerBalance,
      narration: `Tax Invoice ${invoiceNumber}`,
      createdAt: nowIso,
    },
  ];

  const newPayments = [...prevState.payments];
  if (received > 0) {
    const paymentId = `SPAY-${Date.now()}`;
    const receiptNo = `RCPT-${invoiceNumber}`;
    runningCustomerBalance = round2(runningCustomerBalance - received);
    newPayments.unshift({
      id: paymentId,
      companyId: prevState.company.id,
      branchId: branch.id,
      customerId: customer.id,
      customerName: customer.shopName,
      receiptNumber: receiptNo,
      paymentDate: input.invoiceDate,
      paymentMethod: input.paymentMethod || "upi",
      referenceNumber: input.paymentRef,
      amount: received,
      unallocatedAmount: 0,
      notes: `Received with invoice ${invoiceNumber}`,
      allocations: [{ invoiceId, invoiceNumber, amount: received }],
      createdAt: nowIso,
    });
    newLedgerEntries.unshift({
      id: `SLE-${Date.now()}-PAY`,
      companyId: prevState.company.id,
      branchId: branch.id,
      ledgerType: "customer",
      partyId: customer.id,
      partyName: customer.shopName,
      entryDate: input.invoiceDate,
      referenceType: "payment",
      referenceId: paymentId,
      referenceNo: receiptNo,
      debitAmount: 0,
      creditAmount: received,
      balanceAfter: runningCustomerBalance,
      narration: `Payment (${(input.paymentMethod || "upi").toUpperCase()}) against ${invoiceNumber}`,
      createdAt: nowIso,
    });
  }

  const nextState: SupplierErpState = {
    ...prevState,
    batches: batchesClone,
    customers: prevState.customers.map((c) =>
      c.id === customer.id ? { ...c, currentBalance: runningCustomerBalance } : c
    ),
    invoices: [invoice, ...prevState.invoices],
    payments: newPayments,
    ledgerEntries: [...newLedgerEntries, ...prevState.ledgerEntries],
    stockMovements: [...newMovements, ...prevState.stockMovements],
    invoiceCounterByBranch: {
      ...prevState.invoiceCounterByBranch,
      [branch.id]: nextSeq,
    },
    auditLogs: [
      {
        id: `SAL-${Date.now()}`,
        companyId: prevState.company.id,
        branchId: branch.id,
        actorName: input.actorName || prevState.company.ownerName,
        actorRole: "supplier_user",
        action: "FINALIZE_INVOICE",
        entityType: "supplier_sales_invoice",
        entityId: invoiceId,
        summary: `Finalized ${invoiceNumber} for ${customer.shopName} (₹${calc.grandTotal.toFixed(2)})`,
        createdAt: nowIso,
      },
      ...prevState.auditLogs,
    ],
  };

  return { state: nextState, invoice, idempotentReplay: false };
}

export function applySupplierBranchTransfer(
  prevState: SupplierErpState,
  input: {
    fromBranchId: string;
    toBranchId: string;
    batchId: string;
    qty: number;
    notes?: string;
    actorName?: string;
  }
): { state: SupplierErpState; transfer: SupplierStockTransfer } {
  assertErpWritable(prevState);
  const featCheck = isEntitlementFeatureEnabled(prevState.entitlements, "interBranchTransfer");
  if (!featCheck.allowed) {
    throw new Error(featCheck.reason);
  }

  if (input.fromBranchId === input.toBranchId) {
    throw new Error("Source and destination branches must be different.");
  }
  if (input.qty <= 0) {
    throw new Error("Transfer quantity must be greater than zero.");
  }

  const fromBranch = prevState.branches.find((b) => b.id === input.fromBranchId && b.status === "active");
  const toBranch = prevState.branches.find((b) => b.id === input.toBranchId && b.status === "active");
  if (!fromBranch || !toBranch) throw new Error("Both branches must exist and be active.");

  const batchesClone = prevState.batches.map((b) => ({ ...b }));
  const srcBatch = batchesClone.find(
    (b) => b.id === input.batchId && b.branchId === fromBranch.id
  );
  if (!srcBatch) throw new Error("Source batch not found.");
  if (srcBatch.qtyAvailable < input.qty) {
    throw new Error(`Insufficient stock in ${fromBranch.branchName} (${srcBatch.qtyAvailable} available).`);
  }

  const product = prevState.products.find((p) => p.id === srcBatch.productId);
  const nowIso = new Date().toISOString();

  srcBatch.qtyAvailable -= input.qty;
  srcBatch.status = srcBatch.qtyAvailable <= 0 ? "depleted" : "active";
  srcBatch.updatedAt = nowIso;

  let dstBatch = batchesClone.find(
    (b) =>
      b.branchId === toBranch.id &&
      b.productId === srcBatch.productId &&
      b.batchNumber === srcBatch.batchNumber
  );

  if (dstBatch) {
    dstBatch.qtyAvailable += input.qty;
    dstBatch.status = "active";
    dstBatch.updatedAt = nowIso;
  } else {
    dstBatch = {
      ...srcBatch,
      id: `SB-${toBranch.branchCode}-${Date.now()}`,
      branchId: toBranch.id,
      qtyAvailable: input.qty,
      freeQtyAvailable: 0,
      status: "active",
      updatedAt: nowIso,
    };
    batchesClone.push(dstBatch);
  }

  const transferNo = `TRF-${Date.now().toString().slice(-6)}`;
  const transfer: SupplierStockTransfer = {
    id: `STRF-${Date.now()}`,
    companyId: prevState.company.id,
    transferNo,
    fromBranchId: fromBranch.id,
    toBranchId: toBranch.id,
    productId: srcBatch.productId,
    batchId: srcBatch.id,
    medicineName: product?.medicineName || "Medicine",
    batchNumber: srcBatch.batchNumber,
    qty: input.qty,
    notes: input.notes,
    createdAt: nowIso,
  };

  const movements: SupplierStockMovement[] = [
    {
      id: `SSM-${Date.now()}-OUT`,
      companyId: prevState.company.id,
      branchId: fromBranch.id,
      productId: srcBatch.productId,
      batchId: srcBatch.id,
      batchNumber: srcBatch.batchNumber,
      movementType: "transfer_out",
      qtyChange: -input.qty,
      balanceAfter: srcBatch.qtyAvailable,
      referenceId: transfer.id,
      referenceNo: transferNo,
      notes: `Transferred to ${toBranch.branchName}`,
      createdAt: nowIso,
    },
    {
      id: `SSM-${Date.now()}-IN`,
      companyId: prevState.company.id,
      branchId: toBranch.id,
      productId: srcBatch.productId,
      batchId: dstBatch.id,
      batchNumber: srcBatch.batchNumber,
      movementType: "transfer_in",
      qtyChange: input.qty,
      balanceAfter: dstBatch.qtyAvailable,
      referenceId: transfer.id,
      referenceNo: transferNo,
      notes: `Received from ${fromBranch.branchName}`,
      createdAt: nowIso,
    },
  ];

  const nextState: SupplierErpState = {
    ...prevState,
    batches: batchesClone,
    stockTransfers: [transfer, ...prevState.stockTransfers],
    stockMovements: [...movements, ...prevState.stockMovements],
    auditLogs: [
      {
        id: `SAL-${Date.now()}`,
        companyId: prevState.company.id,
        branchId: fromBranch.id,
        actorName: input.actorName || prevState.company.ownerName,
        actorRole: "supplier_owner",
        action: "INTER_BRANCH_TRANSFER",
        entityType: "supplier_stock_transfer",
        entityId: transfer.id,
        summary: `Transferred ${input.qty} units of ${transfer.medicineName} (${transfer.batchNumber}) ${fromBranch.branchCode} -> ${toBranch.branchCode}`,
        createdAt: nowIso,
      },
      ...prevState.auditLogs,
    ],
  };

  return { state: nextState, transfer };
}
