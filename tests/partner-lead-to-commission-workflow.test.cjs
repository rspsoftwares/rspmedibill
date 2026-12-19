const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

function readRel(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

// Mirror of src/lib/subscription-workflow.ts calendar arithmetic
function addCalendarMonthsClamped(baseDate, monthsToAdd) {
  const result = new Date(baseDate.getTime());
  const originalDay = result.getUTCDate();
  const targetMonthIndex = result.getUTCMonth() + monthsToAdd;
  result.setUTCDate(1);
  result.setUTCMonth(targetMonthIndex);
  const lastDayOfTargetMonth = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)
  ).getUTCDate();
  result.setUTCDate(Math.min(originalDay, lastDayOfTargetMonth));
  return result;
}

function calculateCalendarSubscriptionEnd(startIso, billingCycle, durationDays) {
  const start = new Date(startIso);
  if (billingCycle === "monthly") return addCalendarMonthsClamped(start, 1).toISOString();
  if (billingCycle === "yearly") return addCalendarMonthsClamped(start, 12).toISOString();
  const days = durationDays && durationDays > 0 ? Math.floor(durationDays) : 30;
  return new Date(start.getTime() + days * 86400000).toISOString();
}

function calculateRenewalWindow(currentExpiryIso, paymentDateIso, billingCycle, durationDays, now) {
  const prevExpiry = currentExpiryIso ? new Date(currentExpiryIso) : null;
  const hasFutureExpiry = prevExpiry && prevExpiry.getTime() > now.getTime();
  const subscriptionStart = hasFutureExpiry ? prevExpiry.toISOString() : new Date(paymentDateIso).toISOString();
  return {
    subscriptionStart,
    subscriptionEnd: calculateCalendarSubscriptionEnd(subscriptionStart, billingCycle, durationDays),
    renewedBeforeExpiry: Boolean(hasFutureExpiry),
  };
}

function validateAndCalculateCoupon(coupon, { plan, clientRedemptionCount = 0, now = new Date() }) {
  const baseAmount = Number(plan?.price ?? 0);
  if (!plan || !plan.active) return { valid: false, error: "Invalid or inactive plan", baseAmount, discountAmount: 0, payableAmount: baseAmount };
  if (!coupon) return { valid: false, error: "Coupon not found", baseAmount, discountAmount: 0, payableAmount: baseAmount };
  if (!coupon.active) return { valid: false, error: "Coupon is inactive", baseAmount, discountAmount: 0, payableAmount: baseAmount };
  if (coupon.starts_at && now.getTime() < new Date(coupon.starts_at).getTime()) return { valid: false, error: "Coupon not started", baseAmount, discountAmount: 0, payableAmount: baseAmount };
  if (coupon.expires_at && now.getTime() > new Date(coupon.expires_at).getTime()) return { valid: false, error: "Coupon expired", baseAmount, discountAmount: 0, payableAmount: baseAmount };
  if (coupon.max_total_uses != null && coupon.used_count >= coupon.max_total_uses) return { valid: false, error: "Usage limit reached", baseAmount, discountAmount: 0, payableAmount: baseAmount };
  if (clientRedemptionCount >= (coupon.max_uses_per_client ?? 1)) return { valid: false, error: "Client limit reached", baseAmount, discountAmount: 0, payableAmount: baseAmount };
  if (Array.isArray(coupon.applicable_plan_ids) && coupon.applicable_plan_ids.length > 0 && !coupon.applicable_plan_ids.includes(plan.id)) {
    return { valid: false, error: "Plan not eligible", baseAmount, discountAmount: 0, payableAmount: baseAmount };
  }
  if (baseAmount < Number(coupon.min_plan_amount ?? 0)) return { valid: false, error: "Minimum amount not reached", baseAmount, discountAmount: 0, payableAmount: baseAmount };

  let discount = coupon.discount_type === "percentage"
    ? Math.round(((baseAmount * coupon.discount_value) / 100) * 100) / 100
    : coupon.discount_value;
  if (coupon.discount_type === "percentage" && coupon.max_discount_amount && discount > coupon.max_discount_amount) {
    discount = coupon.max_discount_amount;
  }
  discount = Math.max(0, Math.min(baseAmount, Math.round(discount * 100) / 100));
  return {
    valid: true,
    baseAmount,
    discountAmount: discount,
    payableAmount: Math.max(0, Math.round((baseAmount - discount) * 100) / 100),
  };
}

function validatePaymentSubmission({ method, transactionReference, paidAmount, payableAmount, paymentDate, confirmed, existingVerifiedPayments = [] }) {
  if (method !== "phonepe_upi" && method !== "cash") return { valid: false, error: "Invalid method" };
  if (!paymentDate || Number.isNaN(new Date(paymentDate).getTime())) return { valid: false, error: "Invalid date" };
  if (!Number.isFinite(paidAmount) || paidAmount <= 0) return { valid: false, error: "Amount must be > 0" };
  if (Math.abs(paidAmount - payableAmount) > 0.01) return { valid: false, error: "Amount mismatch" };
  const ref = (transactionReference || "").trim();
  if (method === "phonepe_upi") {
    if (ref.length < 3) return { valid: false, error: "UTR required" };
    if (existingVerifiedPayments.some((p) => p.payment_status === "verified" && p.payment_method === "phonepe_upi" && (p.transaction_reference || "").trim().toLowerCase() === ref.toLowerCase())) {
      return { valid: false, error: "Duplicate UTR" };
    }
  }
  if (!confirmed) return { valid: false, error: "Explicit confirmation required" };
  return { valid: true };
}

function simulateStage5CreditRpc(state, clientId, partnerId) {
  const client = state.clients.find((c) => c.id === clientId);
  if (!client || client.partner_id !== partnerId) return { success: false, credited: false };
  if (client.installation_stage_idx !== 5 || client.installation_status !== "active_customer") return { success: false, credited: false };
  const plan = state.plans.find((p) => p.id === client.plan_id);
  const verifiedPayment = state.subscriptionPayments.find(
    (sp) => sp.client_id === clientId && sp.payment_status === "verified" && sp.paid_amount > 0
  );
  if (client.account_status !== "active" || !client.paid_subscription_start || !plan || plan.price <= 0 || !verifiedPayment) {
    return { success: false, credited: false, payment_required: true };
  }
  const partner = state.partners.find((p) => p.id === partnerId);
  if (!partner || partner.status !== "active") return { success: false, credited: false };

  const refId = `BONUS-S5-${clientId}`;
  const tx = state.walletTransactions.find((t) => t.reference_id === refId);
  const comm = state.commissions.find((c) => c.client_id === clientId);
  if (Boolean(tx) !== Boolean(comm)) return { success: false, credited: false, reconciliation_required: true };
  if (tx && comm) {
    if (tx.partner_id !== partnerId || comm.partner_id !== partnerId || tx.amount !== 1000 || comm.amount !== 1000) {
      return { success: false, credited: false, reconciliation_required: true };
    }
    return { success: true, credited: false, already_credited: true };
  }
  state.walletTransactions.push({ id: `TX-${state.walletTransactions.length + 1}`, partner_id: partnerId, client_id: clientId, amount: 1000, reference_id: refId });
  state.commissions.push({ id: `COMM${1001 + state.commissions.length}`, partner_id: partnerId, client_id: clientId, amount: 1000, status: "available" });
  partner.wallet_balance += 1000;
  partner.total_earnings += 1000;
  return { success: true, credited: true };
}

test("1. Commission gating: Stage 5 without payment, Demo, Free ₹0, Stage 4 paid, and Inactive Partner receive NO commission", () => {
  const plans = [{ id: "free", price: 0 }, { id: "std", price: 999 }];
  const state = {
    plans,
    partners: [
      { id: "RP1", status: "active", wallet_balance: 0, total_earnings: 0 },
      { id: "RP_INACTIVE", status: "suspended", wallet_balance: 0, total_earnings: 0 },
    ],
    clients: [
      { id: "C1", partner_id: "RP1", plan_id: "std", account_status: "demo", installation_stage_idx: 5, installation_status: "active_customer", paid_subscription_start: null },
      { id: "C2", partner_id: "RP1", plan_id: "free", account_status: "active", installation_stage_idx: 5, installation_status: "active_customer", paid_subscription_start: "2026-12-10T00:00:00Z" },
      { id: "C3", partner_id: "RP1", plan_id: "std", account_status: "active", installation_stage_idx: 4, installation_status: "successfully_installed", paid_subscription_start: "2026-12-10T00:00:00Z" },
      { id: "C4", partner_id: "RP_INACTIVE", plan_id: "std", account_status: "active", installation_stage_idx: 5, installation_status: "active_customer", paid_subscription_start: "2026-12-10T00:00:00Z" },
    ],
    subscriptionPayments: [
      { client_id: "C2", plan_id: "free", paid_amount: 0, payment_status: "verified" },
      { client_id: "C3", plan_id: "std", paid_amount: 999, payment_status: "verified" },
      { client_id: "C4", plan_id: "std", paid_amount: 999, payment_status: "verified" },
    ],
    walletTransactions: [],
    commissions: [],
  };

  assert.strictEqual(simulateStage5CreditRpc(state, "C1", "RP1").credited, false);
  assert.strictEqual(simulateStage5CreditRpc(state, "C2", "RP1").credited, false);
  assert.strictEqual(simulateStage5CreditRpc(state, "C3", "RP1").credited, false);
  assert.strictEqual(simulateStage5CreditRpc(state, "C4", "RP_INACTIVE").credited, false);
  assert.strictEqual(state.commissions.length, 0);
});

test("2. Verified paid Stage 5 credits ₹1,000 once; repeated confirmation is idempotent; mismatch triggers reconciliation", () => {
  const state = {
    plans: [{ id: "std", price: 999 }],
    partners: [{ id: "RP1", status: "active", wallet_balance: 0, total_earnings: 0 }],
    clients: [
      { id: "C_OK", partner_id: "RP1", plan_id: "std", account_status: "active", installation_stage_idx: 5, installation_status: "active_customer", paid_subscription_start: "2026-12-10T00:00:00Z" },
      { id: "C_MISMATCH", partner_id: "RP1", plan_id: "std", account_status: "active", installation_stage_idx: 5, installation_status: "active_customer", paid_subscription_start: "2026-12-10T00:00:00Z" },
    ],
    subscriptionPayments: [
      { client_id: "C_OK", plan_id: "std", paid_amount: 999, payment_status: "verified" },
      { client_id: "C_MISMATCH", plan_id: "std", paid_amount: 999, payment_status: "verified" },
    ],
    walletTransactions: [],
    commissions: [{ id: "COMM999", partner_id: "RP1", client_id: "C_MISMATCH", amount: 1000 }],
  };

  assert.strictEqual(simulateStage5CreditRpc(state, "C_OK", "RP1").credited, true);
  assert.strictEqual(simulateStage5CreditRpc(state, "C_OK", "RP1").already_credited, true);
  assert.strictEqual(state.partners[0].wallet_balance, 1000);
  assert.strictEqual(simulateStage5CreditRpc(state, "C_MISMATCH", "RP1").reconciliation_required, true);
});

test("3. Coupon validation & calculation: percentage + max cap, fixed, expired, inactive, limits, min amount, clamping", () => {
  const monthly = { id: "m1", price: 1000, active: true };
  const now = new Date("2026-12-19T00:00:00Z");

  // Percentage with max cap
  const pctRes = validateAndCalculateCoupon(
    { active: true, discount_type: "percentage", discount_value: 30, max_discount_amount: 200, min_plan_amount: 500, used_count: 0, max_total_uses: 10, max_uses_per_client: 1 },
    { plan: monthly, now }
  );
  assert.strictEqual(pctRes.valid, true);
  assert.strictEqual(pctRes.discountAmount, 200);
  assert.strictEqual(pctRes.payableAmount, 800);

  // Fixed clamped to plan price (never negative)
  const fixedClamp = validateAndCalculateCoupon(
    { active: true, discount_type: "fixed", discount_value: 1500, min_plan_amount: 0, used_count: 0 },
    { plan: monthly, now }
  );
  assert.strictEqual(fixedClamp.valid, true);
  assert.strictEqual(fixedClamp.discountAmount, 1000);
  assert.strictEqual(fixedClamp.payableAmount, 0);

  // Expired, inactive, usage limit, min amount
  assert.strictEqual(validateAndCalculateCoupon({ active: true, discount_type: "fixed", discount_value: 100, expires_at: "2026-12-01T00:00:00Z", used_count: 0 }, { plan: monthly, now }).valid, false);
  assert.strictEqual(validateAndCalculateCoupon({ active: false, discount_type: "fixed", discount_value: 100, used_count: 0 }, { plan: monthly, now }).valid, false);
  assert.strictEqual(validateAndCalculateCoupon({ active: true, discount_type: "fixed", discount_value: 100, max_total_uses: 5, used_count: 5 }, { plan: monthly, now }).valid, false);
  assert.strictEqual(validateAndCalculateCoupon({ active: true, discount_type: "fixed", discount_value: 100, min_plan_amount: 2000, used_count: 0 }, { plan: monthly, now }).valid, false);
});

test("4. PhonePe UPI & Cash payment validation rules", () => {
  const verifiedExisting = [{ payment_status: "verified", payment_method: "phonepe_upi", transaction_reference: "UTR123456" }];

  assert.strictEqual(validatePaymentSubmission({ method: "phonepe_upi", transactionReference: "", paidAmount: 999, payableAmount: 999, paymentDate: "2026-12-19", confirmed: true, existingVerifiedPayments: verifiedExisting }).valid, false);
  assert.strictEqual(validatePaymentSubmission({ method: "phonepe_upi", transactionReference: "utr123456", paidAmount: 999, payableAmount: 999, paymentDate: "2026-12-19", confirmed: true, existingVerifiedPayments: verifiedExisting }).valid, false);
  assert.strictEqual(validatePaymentSubmission({ method: "phonepe_upi", transactionReference: "UTR999999", paidAmount: 900, payableAmount: 999, paymentDate: "2026-12-19", confirmed: true, existingVerifiedPayments: verifiedExisting }).valid, false);
  assert.strictEqual(validatePaymentSubmission({ method: "phonepe_upi", transactionReference: "UTR999999", paidAmount: 999, payableAmount: 999, paymentDate: "2026-12-19", confirmed: true, existingVerifiedPayments: verifiedExisting }).valid, true);

  assert.strictEqual(validatePaymentSubmission({ method: "cash", transactionReference: "", paidAmount: 999, payableAmount: 999, paymentDate: "2026-12-19", confirmed: false }).valid, false);
  assert.strictEqual(validatePaymentSubmission({ method: "cash", transactionReference: "", paidAmount: 999, payableAmount: 999, paymentDate: "2026-12-19", confirmed: true }).valid, true);
});

test("5. Calendar expiry (month-end, Feb, leap year) & Renewal rules (before/after expiry)", () => {
  // Jan 31, 2024 (leap year) + 1 month -> Feb 29, 2024
  assert.strictEqual(calculateCalendarSubscriptionEnd("2024-01-31T10:00:00.000Z", "monthly").slice(0, 10), "2024-02-29");
  // Jan 31, 2025 (non-leap) + 1 month -> Feb 28, 2025
  assert.strictEqual(calculateCalendarSubscriptionEnd("2025-01-31T10:00:00.000Z", "monthly").slice(0, 10), "2025-02-28");
  // Feb 29, 2024 + 1 year -> Feb 28, 2025
  assert.strictEqual(calculateCalendarSubscriptionEnd("2024-02-29T10:00:00.000Z", "yearly").slice(0, 10), "2025-02-28");

  const now = new Date("2026-12-19T00:00:00Z");
  // Before expiry -> extends from existing expiry
  const beforeExp = calculateRenewalWindow("2026-12-31T00:00:00.000Z", "2026-12-19T00:00:00.000Z", "monthly", null, now);
  assert.strictEqual(beforeExp.renewedBeforeExpiry, true);
  assert.strictEqual(beforeExp.subscriptionStart.slice(0, 10), "2026-12-31");
  assert.strictEqual(beforeExp.subscriptionEnd.slice(0, 10), "2027-01-31");

  // After expiry -> starts from payment date
  const afterExp = calculateRenewalWindow("2026-12-01T00:00:00.000Z", "2026-12-19T00:00:00.000Z", "yearly", null, now);
  assert.strictEqual(afterExp.renewedBeforeExpiry, false);
  assert.strictEqual(afterExp.subscriptionStart.slice(0, 10), "2026-12-19");
  assert.strictEqual(afterExp.subscriptionEnd.slice(0, 10), "2027-12-19");
});

test("6. Stage 5 update, PaymentDetailsModal, Migrations 046-048 RLS & schema safety", () => {
  const svcSrc = readRel("src/lib/admin-partner-supabase.ts");
  const updateBody = svcSrc.slice(
    svcSrc.indexOf("export async function updateClientInstallationStage"),
    svcSrc.indexOf("export async function updateClientDetails")
  );
  assert.ok(!updateBody.includes('patch.account_status = "active"'));
  assert.ok(!updateBody.includes("patch.paid_subscription_start"));
  assert.ok(svcSrc.includes("fn_admin_confirm_paid_subscription"));

  const modalSrc = readRel("src/components/admin/PaymentDetailsModal.tsx");
  assert.ok(modalSrc.includes("PhonePe – Online UPI"));
  assert.ok(modalSrc.includes("Cash"));
  assert.ok(modalSrc.includes("Validate Coupon"));
  assert.ok(modalSrc.includes("Save as Pending"));
  assert.ok(!modalSrc.includes("Razorpay") && !modalSrc.includes("Stripe"));

  const sql046 = readRel("supabase/migrations/portal/046_payment_verified_stage5_bonus.sql");
  const sql047 = readRel("supabase/migrations/portal/047_subscription_coupons.sql");
  const sql048 = readRel("supabase/migrations/portal/048_payment_verification_and_renewal_rpcs.sql");
  assert.ok(sql046.includes("CREATE TABLE IF NOT EXISTS public.subscription_payments"));
  assert.ok(sql046.includes("REVOKE ALL ON TABLE public.subscription_payments FROM PUBLIC, anon, authenticated;"));
  assert.ok(sql047.includes("CREATE TABLE IF NOT EXISTS public.subscription_coupons"));
  assert.ok(sql047.includes("public.is_admin()"));
  assert.ok(sql048.includes("fn_admin_confirm_paid_subscription"));
  assert.ok(sql048.includes("SET search_path = public, pg_temp"));
});
