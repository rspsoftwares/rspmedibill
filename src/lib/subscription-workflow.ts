import type {
  Client,
  SubscriptionPlan,
  SubscriptionPayment,
  SubscriptionCoupon,
} from "@/lib/admin-partner-supabase";

export type CanonicalPaymentMethod = "phonepe_upi" | "cash";

export type ClientSubscriptionLifecycleStatus =
  | "Pending Payment"
  | "Active"
  | "Expiring Soon"
  | "Expired"
  | "Renewal Pending";

/**
 * Adds calendar months in UTC/IST-consistent manner, clamping month-end days
 * (e.g. Jan 31 + 1 month -> Feb 28 or Feb 29 in leap years; Feb 29, 2024 + 1 year -> Feb 28, 2025).
 */
export function addCalendarMonthsClamped(baseDate: Date, monthsToAdd: number): Date {
  const result = new Date(baseDate.getTime());
  const originalDay = result.getUTCDate();
  const targetMonthIndex = result.getUTCMonth() + monthsToAdd;

  // Move to day 1 first so JS Date doesn't overflow Jan 31 -> Mar 3
  result.setUTCDate(1);
  result.setUTCMonth(targetMonthIndex);

  // Days in the target month (month + 1, day 0)
  const lastDayOfTargetMonth = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)
  ).getUTCDate();

  result.setUTCDate(Math.min(originalDay, lastDayOfTargetMonth));
  return result;
}

/**
 * Calculates calendar-accurate subscription end timestamp:
 * - monthly: +1 calendar month
 * - yearly: +12 calendar months (1 calendar year)
 * - custom: +duration_days (default 30)
 */
export function calculateCalendarSubscriptionEnd(
  startIso: string,
  billingCycle: SubscriptionPlan["billing_cycle"] | string,
  durationDays?: number | null
): string {
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) {
    throw new Error("Invalid subscription start date.");
  }

  const cycle = String(billingCycle || "monthly").toLowerCase().trim();
  if (cycle === "monthly") {
    return addCalendarMonthsClamped(start, 1).toISOString();
  }
  if (cycle === "yearly") {
    return addCalendarMonthsClamped(start, 12).toISOString();
  }

  const days = durationDays && durationDays > 0 ? Math.floor(durationDays) : 30;
  return new Date(start.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

export interface RenewalWindowResult {
  subscriptionStart: string;
  subscriptionEnd: string;
  previousExpiryAt: string | null;
  renewedBeforeExpiry: boolean;
}

/**
 * Implements Section 8 Renewal Date Rules:
 * A. Renewing before current expiry: start = existing expiry, end = start + selected plan duration.
 * B. Renewing after expiry (or no prior expiry): start = verified payment date, end = start + selected plan duration.
 */
export function calculateRenewalWindow(
  currentExpiryIso: string | null | undefined,
  paymentDateIso: string,
  billingCycle: SubscriptionPlan["billing_cycle"] | string,
  durationDays?: number | null,
  now = new Date()
): RenewalWindowResult {
  const payDate = new Date(paymentDateIso);
  if (Number.isNaN(payDate.getTime())) {
    throw new Error("Invalid payment date.");
  }

  const prevExpiry = currentExpiryIso ? new Date(currentExpiryIso) : null;
  const hasValidFutureExpiry =
    prevExpiry !== null &&
    !Number.isNaN(prevExpiry.getTime()) &&
    prevExpiry.getTime() > now.getTime();

  const subscriptionStart = hasValidFutureExpiry
    ? prevExpiry!.toISOString()
    : payDate.toISOString();
  const subscriptionEnd = calculateCalendarSubscriptionEnd(
    subscriptionStart,
    billingCycle,
    durationDays
  );

  return {
    subscriptionStart,
    subscriptionEnd,
    previousExpiryAt: prevExpiry && !Number.isNaN(prevExpiry.getTime()) ? prevExpiry.toISOString() : null,
    renewedBeforeExpiry: hasValidFutureExpiry,
  };
}

export interface ClientSubscriptionSummary {
  status: ClientSubscriptionLifecycleStatus;
  startDate: string | null;
  expiryDate: string | null;
  remainingDays: number | null;
  latestVerifiedPayment: SubscriptionPayment | null;
  hasPendingPayment: boolean;
}

export function resolveClientSubscriptionStatus(
  client: Client,
  payments: SubscriptionPayment[] = [],
  now = new Date()
): ClientSubscriptionSummary {
  const clientPayments = payments
    .filter((p) => p.client_id === client.id)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  const verifiedPayments = clientPayments
    .filter((p) => p.payment_status === "verified")
    .sort(
      (a, b) =>
        new Date(b.subscription_end || b.verified_at || b.created_at).getTime() -
        new Date(a.subscription_end || a.verified_at || a.created_at).getTime()
    );

  const latestVerified = verifiedPayments[0] || null;
  const hasPendingPayment = clientPayments.some((p) => p.payment_status === "pending");

  const startDate =
    latestVerified?.subscription_start || client.paid_subscription_start || null;
  const expiryDate =
    latestVerified?.subscription_end || client.subscription_expires_at || null;

  if (!latestVerified && client.account_status !== "active") {
    return {
      status: "Pending Payment",
      startDate,
      expiryDate,
      remainingDays: null,
      latestVerifiedPayment: null,
      hasPendingPayment,
    };
  }

  if (expiryDate) {
    const expMs = new Date(expiryDate).getTime();
    if (!Number.isNaN(expMs)) {
      const diffDays = Math.ceil((expMs - now.getTime()) / (24 * 60 * 60 * 1000));
      if (diffDays <= 0) {
        return {
          status: hasPendingPayment ? "Renewal Pending" : "Expired",
          startDate,
          expiryDate,
          remainingDays: 0,
          latestVerifiedPayment: latestVerified,
          hasPendingPayment,
        };
      }
      if (hasPendingPayment) {
        return {
          status: "Renewal Pending",
          startDate,
          expiryDate,
          remainingDays: diffDays,
          latestVerifiedPayment: latestVerified,
          hasPendingPayment,
        };
      }
      if (diffDays <= 15) {
        return {
          status: "Expiring Soon",
          startDate,
          expiryDate,
          remainingDays: diffDays,
          latestVerifiedPayment: latestVerified,
          hasPendingPayment,
        };
      }
      return {
        status: "Active",
        startDate,
        expiryDate,
        remainingDays: diffDays,
        latestVerifiedPayment: latestVerified,
        hasPendingPayment,
      };
    }
  }

  return {
    status: hasPendingPayment ? "Renewal Pending" : "Active",
    startDate,
    expiryDate,
    remainingDays: null,
    latestVerifiedPayment: latestVerified,
    hasPendingPayment,
  };
}

export interface CouponValidationResult {
  valid: boolean;
  error?: string;
  coupon?: SubscriptionCoupon;
  couponCode?: string;
  discountType?: "percentage" | "fixed";
  discountValue?: number;
  baseAmount: number;
  discountAmount: number;
  payableAmount: number;
}

export function validateAndCalculateCoupon(
  coupon: SubscriptionCoupon | null | undefined,
  params: {
    plan: SubscriptionPlan | null | undefined;
    clientRedemptionCount?: number;
    now?: Date;
  }
): CouponValidationResult {
  const { plan, clientRedemptionCount = 0, now = new Date() } = params;
  const baseAmount = Number(plan?.price ?? 0);

  if (!plan || !plan.active) {
    return {
      valid: false,
      error: "Selected subscription plan is invalid or inactive.",
      baseAmount,
      discountAmount: 0,
      payableAmount: baseAmount,
    };
  }

  if (!coupon) {
    return {
      valid: false,
      error: "Coupon code not found.",
      baseAmount,
      discountAmount: 0,
      payableAmount: baseAmount,
    };
  }

  if (!coupon.active) {
    return {
      valid: false,
      error: "Coupon is inactive.",
      baseAmount,
      discountAmount: 0,
      payableAmount: baseAmount,
    };
  }

  if (coupon.starts_at && now.getTime() < new Date(coupon.starts_at).getTime()) {
    return {
      valid: false,
      error: "Coupon is not active yet.",
      baseAmount,
      discountAmount: 0,
      payableAmount: baseAmount,
    };
  }

  if (coupon.expires_at && now.getTime() > new Date(coupon.expires_at).getTime()) {
    return {
      valid: false,
      error: "Coupon has expired.",
      baseAmount,
      discountAmount: 0,
      payableAmount: baseAmount,
    };
  }

  if (
    coupon.max_total_uses !== null &&
    coupon.max_total_uses !== undefined &&
    coupon.used_count >= coupon.max_total_uses
  ) {
    return {
      valid: false,
      error: "Coupon usage limit has been reached.",
      baseAmount,
      discountAmount: 0,
      payableAmount: baseAmount,
    };
  }

  if (clientRedemptionCount >= (coupon.max_uses_per_client ?? 1)) {
    return {
      valid: false,
      error: "This client has already reached the redemption limit for this coupon.",
      baseAmount,
      discountAmount: 0,
      payableAmount: baseAmount,
    };
  }

  if (
    Array.isArray(coupon.applicable_plan_ids) &&
    coupon.applicable_plan_ids.length > 0 &&
    !coupon.applicable_plan_ids.includes(plan.id)
  ) {
    return {
      valid: false,
      error: "Coupon is not applicable to the selected plan.",
      baseAmount,
      discountAmount: 0,
      payableAmount: baseAmount,
    };
  }

  if (
    Array.isArray(coupon.applicable_billing_cycles) &&
    coupon.applicable_billing_cycles.length > 0 &&
    !coupon.applicable_billing_cycles.includes(plan.billing_cycle)
  ) {
    return {
      valid: false,
      error: "Coupon is not applicable to this billing cycle.",
      baseAmount,
      discountAmount: 0,
      payableAmount: baseAmount,
    };
  }

  if (baseAmount < Number(coupon.min_plan_amount ?? 0)) {
    return {
      valid: false,
      error: `Minimum plan amount of ₹${Number(coupon.min_plan_amount).toLocaleString("en-IN")} is required.`,
      baseAmount,
      discountAmount: 0,
      payableAmount: baseAmount,
    };
  }

  let discount = 0;
  if (coupon.discount_type === "percentage") {
    discount = Math.round(((baseAmount * Number(coupon.discount_value)) / 100) * 100) / 100;
    if (coupon.max_discount_amount && discount > Number(coupon.max_discount_amount)) {
      discount = Number(coupon.max_discount_amount);
    }
  } else {
    discount = Number(coupon.discount_value);
  }

  // Clamp discount so it never exceeds plan price or produces negative payable amount
  discount = Math.max(0, Math.min(baseAmount, Math.round(discount * 100) / 100));
  const payableAmount = Math.max(0, Math.round((baseAmount - discount) * 100) / 100);

  return {
    valid: true,
    coupon,
    couponCode: coupon.code.trim().toUpperCase(),
    discountType: coupon.discount_type,
    discountValue: Number(coupon.discount_value),
    baseAmount,
    discountAmount: discount,
    payableAmount,
  };
}

export interface PaymentSubmissionValidationInput {
  method: CanonicalPaymentMethod;
  transactionReference: string;
  paidAmount: number;
  payableAmount: number;
  paymentDate: string;
  confirmed: boolean;
  existingVerifiedPayments?: SubscriptionPayment[];
  pendingPaymentId?: string | null;
}

export function validatePaymentSubmission(
  input: PaymentSubmissionValidationInput
): { valid: boolean; error?: string } {
  const {
    method,
    transactionReference,
    paidAmount,
    payableAmount,
    paymentDate,
    confirmed,
    existingVerifiedPayments = [],
    pendingPaymentId = null,
  } = input;

  if (method !== "phonepe_upi" && method !== "cash") {
    return { valid: false, error: "Select PhonePe – Online UPI or Cash." };
  }

  if (!paymentDate || Number.isNaN(new Date(paymentDate).getTime())) {
    return { valid: false, error: "Enter a valid payment date." };
  }

  if (!Number.isFinite(paidAmount) || paidAmount <= 0) {
    return { valid: false, error: "Actual amount received must be greater than ₹0." };
  }

  if (Math.abs(paidAmount - payableAmount) > 0.01) {
    return {
      valid: false,
      error: `Actual amount received (₹${paidAmount.toLocaleString("en-IN")}) does not match Final Payable Amount (₹${payableAmount.toLocaleString("en-IN")}).`,
    };
  }

  const trimmedRef = (transactionReference || "").trim();
  if (method === "phonepe_upi") {
    if (trimmedRef.length < 3) {
      return {
        valid: false,
        error: "UPI Transaction ID / UTR Number is required for PhonePe – Online UPI payments.",
      };
    }
    const duplicate = existingVerifiedPayments.some(
      (p) =>
        p.payment_status === "verified" &&
        (p.payment_method === "phonepe_upi" || p.payment_mode === "upi" || p.payment_mode === "phonepe_upi") &&
        (p.transaction_reference || "").trim().toLowerCase() === trimmedRef.toLowerCase() &&
        p.id !== pendingPaymentId
    );
    if (duplicate) {
      return {
        valid: false,
        error: "This PhonePe UPI Transaction ID / UTR is already used by another verified payment.",
      };
    }
  }

  if (!confirmed) {
    return {
      valid: false,
      error:
        method === "phonepe_upi"
          ? "Please confirm that you manually verified this PhonePe UPI transaction."
          : "Please confirm that cash payment was received.",
    };
  }

  return { valid: true };
}
