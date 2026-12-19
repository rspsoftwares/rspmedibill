import { useEffect, useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  CheckCircle2,
  CreditCard,
  Banknote,
  Tag,
  ShieldCheck,
  Upload,
  AlertTriangle,
  Calendar,
  Building2,
  Sparkles,
  X,
} from "lucide-react";
import {
  type Client,
  type ReferralPartner,
  type SubscriptionPlan,
  type SubscriptionPayment,
  type SubscriptionCoupon,
  type SubscriptionCouponRedemption,
  confirmPaidSubscription,
  savePendingSubscriptionPayment,
  uploadPaymentScreenshot,
} from "@/lib/admin-partner-supabase";
import {
  type CanonicalPaymentMethod,
  calculateCalendarSubscriptionEnd,
  calculateRenewalWindow,
  resolveClientSubscriptionStatus,
  validateAndCalculateCoupon,
  validatePaymentSubmission,
} from "@/lib/subscription-workflow";
import { resolveClientFiveStageIdx, INSTALLATION_PIPELINE_5_STAGES } from "@/lib/superadmin-dashboard";

interface PaymentDetailsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  client: Client | null;
  mode: "initial" | "renewal";
  plans: SubscriptionPlan[];
  partners: ReferralPartner[];
  subscriptionPayments: SubscriptionPayment[];
  coupons: SubscriptionCoupon[];
  couponRedemptions: SubscriptionCouponRedemption[];
  pendingPaymentToVerify?: SubscriptionPayment | null;
  actorName?: string;
  onSuccess: () => void;
}

export function PaymentDetailsModal({
  open,
  onOpenChange,
  client,
  mode,
  plans,
  partners,
  subscriptionPayments,
  coupons,
  couponRedemptions,
  pendingPaymentToVerify = null,
  actorName = "Super Admin",
  onSuccess,
}: PaymentDetailsModalProps) {
  const activePaidPlans = useMemo(
    () => plans.filter((p) => p.active && Number(p.price ?? 0) > 0),
    [plans]
  );

  const [selectedPlanId, setSelectedPlanId] = useState<string>("");
  const [paymentMethod, setPaymentMethod] = useState<CanonicalPaymentMethod>("phonepe_upi");
  const [transactionReference, setTransactionReference] = useState("");
  const [paidAmountInput, setPaidAmountInput] = useState("");
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [receivedBy, setReceivedBy] = useState(actorName);
  const [paymentNotes, setPaymentNotes] = useState("");
  const [screenshotPath, setScreenshotPath] = useState<string | null>(null);
  const [uploadingScreenshot, setUploadingScreenshot] = useState(false);

  // Coupon state
  const [couponInput, setCouponInput] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<SubscriptionCoupon | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);

  // Explicit verification & confirmation step
  const [methodConfirmed, setMethodConfirmed] = useState(false);
  const [finalConfirmStep, setFinalConfirmStep] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Reset form when modal opens or client/mode changes
  useEffect(() => {
    if (!open || !client) return;

    const preferredPlan =
      (pendingPaymentToVerify && activePaidPlans.find((p) => p.id === pendingPaymentToVerify.plan_id)) ||
      activePaidPlans.find((p) => p.id === client.plan_id) ||
      activePaidPlans[0];

    setSelectedPlanId(preferredPlan?.id || "");
    const initMethod: CanonicalPaymentMethod =
      pendingPaymentToVerify?.payment_method === "cash" || pendingPaymentToVerify?.payment_mode === "cash"
        ? "cash"
        : "phonepe_upi";
    setPaymentMethod(initMethod);
    setTransactionReference(pendingPaymentToVerify?.transaction_reference || "");
    setPaymentDate(
      pendingPaymentToVerify?.payment_date
        ? pendingPaymentToVerify.payment_date.slice(0, 10)
        : new Date().toISOString().slice(0, 10)
    );
    setReceivedBy(pendingPaymentToVerify?.received_by || actorName);
    setPaymentNotes(pendingPaymentToVerify?.payment_notes || pendingPaymentToVerify?.notes || "");
    setScreenshotPath(pendingPaymentToVerify?.payment_screenshot_path || null);

    if (pendingPaymentToVerify?.coupon_code) {
      const found = coupons.find(
        (c) => c.code.trim().toUpperCase() === pendingPaymentToVerify.coupon_code!.trim().toUpperCase()
      );
      setCouponInput(pendingPaymentToVerify.coupon_code);
      setAppliedCoupon(found || null);
    } else {
      setCouponInput("");
      setAppliedCoupon(null);
    }
    setCouponError(null);
    setMethodConfirmed(false);
    setFinalConfirmStep(false);

    if (pendingPaymentToVerify) {
      setPaidAmountInput(String(pendingPaymentToVerify.paid_amount ?? pendingPaymentToVerify.amount ?? ""));
    } else if (preferredPlan) {
      setPaidAmountInput(String(preferredPlan.price));
    } else {
      setPaidAmountInput("");
    }
  }, [open, client, mode, pendingPaymentToVerify, activePaidPlans, coupons, actorName]);

  const selectedPlan = useMemo(
    () => activePaidPlans.find((p) => p.id === selectedPlanId) || null,
    [activePaidPlans, selectedPlanId]
  );

  const partner = useMemo(
    () => (client?.partner_id ? partners.find((p) => p.id === client.partner_id) || null : null),
    [client, partners]
  );

  const subscriptionSummary = useMemo(
    () => (client ? resolveClientSubscriptionStatus(client, subscriptionPayments) : null),
    [client, subscriptionPayments]
  );

  const existingVerifiedInitial = useMemo(() => {
    if (!client) return null;
    return (
      subscriptionPayments.find(
        (p) => p.client_id === client.id && p.payment_status === "verified" && !p.is_renewal
      ) || null
    );
  }, [client, subscriptionPayments]);

  const clientCouponRedemptionCount = useMemo(() => {
    if (!client || !appliedCoupon) return 0;
    return couponRedemptions.filter(
      (r) => r.client_id === client.id && r.coupon_id === appliedCoupon.id
    ).length;
  }, [client, appliedCoupon, couponRedemptions]);

  const pricing = useMemo(() => {
    const base = Number(selectedPlan?.price ?? 0);
    if (!selectedPlan || !appliedCoupon) {
      return {
        baseAmount: base,
        discountAmount: 0,
        payableAmount: base,
        couponValid: true,
      };
    }
    const res = validateAndCalculateCoupon(appliedCoupon, {
      plan: selectedPlan,
      clientRedemptionCount: clientCouponRedemptionCount,
    });
    return {
      baseAmount: res.baseAmount,
      discountAmount: res.valid ? res.discountAmount : 0,
      payableAmount: res.valid ? res.payableAmount : res.baseAmount,
      couponValid: res.valid,
      couponError: res.error,
    };
  }, [selectedPlan, appliedCoupon, clientCouponRedemptionCount]);

  // Keep paidAmountInput synced when plan/coupon changes if user hasn't edited away or on plan switch
  const handleSelectPlan = (planId: string) => {
    setSelectedPlanId(planId);
    const nextPlan = activePaidPlans.find((p) => p.id === planId);
    if (nextPlan) {
      if (appliedCoupon) {
        const count = client
          ? couponRedemptions.filter((r) => r.client_id === client.id && r.coupon_id === appliedCoupon.id).length
          : 0;
        const res = validateAndCalculateCoupon(appliedCoupon, {
          plan: nextPlan,
          clientRedemptionCount: count,
        });
        setPaidAmountInput(String(res.valid ? res.payableAmount : nextPlan.price));
        setCouponError(res.valid ? null : res.error || null);
      } else {
        setPaidAmountInput(String(nextPlan.price));
      }
    }
  };

  const handleValidateAndApplyCoupon = () => {
    const code = couponInput.trim().toUpperCase();
    if (!code) {
      setCouponError("Enter a coupon code.");
      return;
    }
    if (!selectedPlan) {
      setCouponError("Select a subscription plan first.");
      return;
    }
    const found = coupons.find((c) => c.code.trim().toUpperCase() === code);
    const count =
      client && found
        ? couponRedemptions.filter((r) => r.client_id === client.id && r.coupon_id === found.id).length
        : 0;
    const res = validateAndCalculateCoupon(found, {
      plan: selectedPlan,
      clientRedemptionCount: count,
    });
    if (!res.valid) {
      setAppliedCoupon(null);
      setCouponError(res.error || "Invalid coupon.");
      setPaidAmountInput(String(selectedPlan.price));
      return;
    }
    setAppliedCoupon(found!);
    setCouponError(null);
    setPaidAmountInput(String(res.payableAmount));
    toast.success(`Coupon ${res.couponCode} applied! Saved ₹${res.discountAmount.toLocaleString("en-IN")}.`);
  };

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null);
    setCouponInput("");
    setCouponError(null);
    if (selectedPlan) {
      setPaidAmountInput(String(selectedPlan.price));
    }
  };

  const handleScreenshotUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !client) return;
    setUploadingScreenshot(true);
    try {
      const path = await uploadPaymentScreenshot(client.id, file);
      setScreenshotPath(path);
      toast.success("Payment screenshot uploaded securely.");
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setUploadingScreenshot(false);
    }
  };

  // Preview subscription start & expiry using exact calendar logic
  const previewDates = useMemo(() => {
    if (!selectedPlan || !paymentDate) return null;
    const payIso = new Date(`${paymentDate}T12:00:00`).toISOString();
    try {
      if (mode === "renewal") {
        const win = calculateRenewalWindow(
          subscriptionSummary?.expiryDate || client?.subscription_expires_at,
          payIso,
          selectedPlan.billing_cycle,
          selectedPlan.duration_days
        );
        return { start: win.subscriptionStart, end: win.subscriptionEnd, renewedBeforeExpiry: win.renewedBeforeExpiry };
      }
      return {
        start: payIso,
        end: calculateCalendarSubscriptionEnd(payIso, selectedPlan.billing_cycle, selectedPlan.duration_days),
        renewedBeforeExpiry: false,
      };
    } catch {
      return null;
    }
  }, [selectedPlan, paymentDate, mode, subscriptionSummary, client]);

  const paidAmountNum = Number(paidAmountInput || 0);

  const handleSaveAsPending = async () => {
    if (!client || !selectedPlan) {
      toast.error("Select a valid subscription plan.");
      return;
    }
    setSubmitting(true);
    try {
      await savePendingSubscriptionPayment({
        clientId: client.id,
        planId: selectedPlan.id,
        paymentMethod,
        paidAmount: paidAmountNum > 0 ? paidAmountNum : pricing.payableAmount,
        transactionReference: transactionReference.trim() || null,
        paymentDate: new Date(`${paymentDate}T12:00:00`).toISOString(),
        couponCode: appliedCoupon && pricing.couponValid ? appliedCoupon.code : null,
        receivedBy: paymentMethod === "cash" ? receivedBy : null,
        paymentNotes,
        paymentScreenshotPath: screenshotPath,
        isRenewal: mode === "renewal",
        actorName,
      });
      toast.success("Saved as Pending Payment. Subscription will remain inactive until verified.");
      onOpenChange(false);
      onSuccess();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyAndConfirm = async () => {
    if (!client || !selectedPlan) {
      toast.error("Select an active paid subscription plan.");
      return;
    }
    if (mode === "initial" && existingVerifiedInitial) {
      toast.error("Initial paid subscription is already verified. Use Renew Subscription instead.");
      return;
    }

    const validation = validatePaymentSubmission({
      method: paymentMethod,
      transactionReference,
      paidAmount: paidAmountNum,
      payableAmount: pricing.payableAmount,
      paymentDate: `${paymentDate}T12:00:00`,
      confirmed: methodConfirmed,
      existingVerifiedPayments: subscriptionPayments,
      pendingPaymentId: pendingPaymentToVerify?.id || null,
    });

    if (!validation.valid) {
      toast.error(validation.error || "Please fix payment validation errors.");
      return;
    }

    if (!finalConfirmStep) {
      setFinalConfirmStep(true);
      return;
    }

    setSubmitting(true);
    try {
      const res = await confirmPaidSubscription({
        clientId: client.id,
        planId: selectedPlan.id,
        paymentMethod,
        paidAmount: paidAmountNum,
        transactionReference: transactionReference.trim() || null,
        paymentDate: new Date(`${paymentDate}T12:00:00`).toISOString(),
        couponCode: appliedCoupon && pricing.couponValid ? appliedCoupon.code : null,
        receivedBy: paymentMethod === "cash" ? receivedBy : null,
        paymentNotes,
        paymentScreenshotPath: screenshotPath,
        verifiedBy: actorName,
        isRenewal: mode === "renewal",
        pendingPaymentId: pendingPaymentToVerify?.id || null,
      });

      toast.success(
        mode === "renewal"
          ? `Subscription renewed for ${client.shop_name} (Ref: ${res.paymentReference || "Verified"}).`
          : `Payment verified & subscription activated for ${client.shop_name}!`
      );
      if (res.bonusResult?.credited) {
        toast.success(`₹1,000 partner commission credited to ${partner?.name || client.partner_id}!`);
      }
      onOpenChange(false);
      onSuccess();
    } catch (err: any) {
      toast.error(err.message);
      setFinalConfirmStep(false);
    } finally {
      setSubmitting(false);
    }
  };

  if (!client) return null;

  const fiveStageIdx = resolveClientFiveStageIdx(client);
  const stageDef = INSTALLATION_PIPELINE_5_STAGES.find((s) => s.idx === fiveStageIdx);
  const duplicateInitialBlocked = mode === "initial" && Boolean(existingVerifiedInitial);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-bold text-[#0B2545]">
            <ShieldCheck className="h-5 w-5 text-[#00A86B]" />
            {mode === "renewal"
              ? "Renew Subscription & Verify Payment"
              : "Stage 5 Payment Details & Subscription Activation"}
          </DialogTitle>
          <DialogDescription className="text-xs">
            Manual payment verification by Super Admin (PhonePe – Online UPI or Cash). Subscription activation and ₹1,000 partner commission occur only after payment verification.
          </DialogDescription>
        </DialogHeader>

        {duplicateInitialBlocked && existingVerifiedInitial && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <strong>Initial Paid Subscription Already Verified</strong> (Ref:{" "}
              <span className="font-mono">{existingVerifiedInitial.payment_reference || existingVerifiedInitial.transaction_reference}</span>, ₹
              {Number(existingVerifiedInitial.paid_amount ?? existingVerifiedInitial.amount).toLocaleString("en-IN")}). Duplicate initial payment is blocked — use{" "}
              <strong>Renew Subscription</strong> in Client Details for renewals.
            </div>
          </div>
        )}

        {/* A. Client Information (Read-Only) */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <Building2 className="h-3.5 w-3.5 text-[#00A86B]" />
              Client &amp; Partner Information (Read-Only)
            </span>
            <Badge variant="outline" className="text-[10px] bg-white">
              {fiveStageIdx === 0 ? "Cancelled" : `Stage ${fiveStageIdx}: ${stageDef?.name || client.installation_status}`}
            </Badge>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
            <div><span className="text-slate-400">Client ID:</span> <strong className="font-mono">{client.id}</strong></div>
            <div><span className="text-slate-400">Shop Name:</span> <strong>{client.shop_name}</strong></div>
            <div><span className="text-slate-400">Owner:</span> <strong>{client.owner_name}</strong></div>
            <div><span className="text-slate-400">Mobile:</span> <strong>{client.phone}</strong></div>
            <div><span className="text-slate-400">Email:</span> <strong>{client.email || "—"}</strong></div>
            <div>
              <span className="text-slate-400">Address:</span>{" "}
              <strong>{[client.address, client.city, client.state].filter(Boolean).join(", ") || "—"}</strong>
            </div>
            <div>
              <span className="text-slate-400">Referral Partner:</span>{" "}
              <strong>{partner ? `${partner.name} (${partner.id})` : client.partner_id || "Direct / Self"}</strong>
            </div>
            <div>
              <span className="text-slate-400">Stage 5 Date:</span>{" "}
              <strong>{fiveStageIdx === 5 ? new Date(client.updated_at).toLocaleDateString("en-IN") : "Not Stage 5 yet"}</strong>
            </div>
            {mode === "renewal" && subscriptionSummary?.expiryDate && (
              <div>
                <span className="text-slate-400">Current Expiry:</span>{" "}
                <strong className="text-amber-700">
                  {new Date(subscriptionSummary.expiryDate).toLocaleDateString("en-IN")}
                </strong>
              </div>
            )}
          </div>
        </div>

        {/* B. Dynamic Subscription Plan Selection */}
        <div className="space-y-2">
          <Label className="text-xs font-bold text-slate-700">
            Select Subscription Plan (Monthly / Yearly from Database) *
          </Label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {activePaidPlans.map((plan) => {
              const selected = plan.id === selectedPlanId;
              const isCycleYearly = plan.billing_cycle === "yearly";
              return (
                <button
                  key={plan.id}
                  type="button"
                  disabled={duplicateInitialBlocked}
                  onClick={() => handleSelectPlan(plan.id)}
                  className={`text-left p-3 rounded-xl border transition-all cursor-pointer ${
                    selected
                      ? "border-[#00A86B] bg-emerald-50/50 ring-2 ring-[#00A86B]/20"
                      : "border-slate-200 bg-white hover:border-slate-300"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm text-slate-900">{plan.name}</span>
                    <Badge variant="outline" className="text-[10px] capitalize">
                      {plan.billing_cycle}
                    </Badge>
                  </div>
                  <div className="flex items-baseline gap-2 mt-1">
                    <span className="text-lg font-extrabold text-[#0B2545]">
                      ₹{Number(plan.price).toLocaleString("en-IN")}
                    </span>
                    {plan.original_price && Number(plan.original_price) > Number(plan.price) && (
                      <span className="text-xs line-through text-slate-400">
                        ₹{Number(plan.original_price).toLocaleString("en-IN")}
                      </span>
                    )}
                    <span className="text-[11px] text-slate-500">
                      / {isCycleYearly ? "12 Calendar Months" : plan.duration_text || "1 Calendar Month"}
                    </span>
                  </div>
                  {Array.isArray(plan.features) && plan.features.length > 0 && (
                    <div className="text-[11px] text-slate-500 mt-1.5 line-clamp-2">
                      {plan.features.slice(0, 3).join(" • ")}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
          {activePaidPlans.length === 0 && (
            <p className="text-xs text-rose-600">
              No active paid plans (&gt; ₹0) found in subscription_plans. Free ₹0 plans cannot activate paid subscriptions.
            </p>
          )}
        </div>

        {/* C. Coupon Code Validation */}
        <div className="rounded-xl border border-slate-200 p-3.5 space-y-2.5 bg-white">
          <div className="flex items-center justify-between">
            <Label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
              <Tag className="h-3.5 w-3.5 text-[#00A86B]" />
              Coupon Code (Optional)
            </Label>
            {appliedCoupon && pricing.couponValid && (
              <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 text-[10px]" variant="outline">
                Applied: {appliedCoupon.code} (-₹{pricing.discountAmount.toLocaleString("en-IN")})
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Input
              value={couponInput}
              onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
              placeholder="Enter coupon code (e.g. WELCOME20)"
              className="text-xs font-mono uppercase flex-1 min-w-[180px]"
              disabled={duplicateInitialBlocked || Boolean(appliedCoupon && pricing.couponValid)}
            />
            {appliedCoupon && pricing.couponValid ? (
              <Button type="button" variant="outline" size="sm" onClick={handleRemoveCoupon} className="text-xs gap-1">
                <X className="h-3.5 w-3.5" /> Remove Coupon
              </Button>
            ) : (
              <Button type="button" variant="outline" size="sm" onClick={handleValidateAndApplyCoupon} className="text-xs">
                Validate Coupon
              </Button>
            )}
          </div>
          {couponError && <p className="text-[11px] text-rose-600 font-medium">{couponError}</p>}

          {/* Price Breakdown */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-100 text-xs">
            <div>
              <span className="text-slate-400 block text-[10px]">Original Plan Price</span>
              <strong>₹{pricing.baseAmount.toLocaleString("en-IN")}</strong>
            </div>
            <div>
              <span className="text-slate-400 block text-[10px]">Coupon Discount</span>
              <strong className="text-emerald-700">-₹{pricing.discountAmount.toLocaleString("en-IN")}</strong>
            </div>
            <div>
              <span className="text-slate-400 block text-[10px]">Final Payable Amount</span>
              <strong className="text-[#0B2545] text-sm">₹{pricing.payableAmount.toLocaleString("en-IN")}</strong>
            </div>
            <div>
              <span className="text-slate-400 block text-[10px]">Actual Amount Received</span>
              <strong className={Math.abs(paidAmountNum - pricing.payableAmount) > 0.01 ? "text-rose-600" : "text-emerald-700"}>
                ₹{paidAmountNum.toLocaleString("en-IN")}
              </strong>
            </div>
          </div>
        </div>

        {/* D. Payment Method (PhonePe - Online UPI or Cash ONLY) */}
        <div className="space-y-3 rounded-xl border border-slate-200 p-3.5 bg-white">
          <Label className="text-xs font-bold text-slate-700">Payment Method *</Label>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                setPaymentMethod("phonepe_upi");
                setMethodConfirmed(false);
                setFinalConfirmStep(false);
              }}
              className={`p-2.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer ${
                paymentMethod === "phonepe_upi"
                  ? "border-[#5f259f] bg-purple-50 text-[#5f259f]"
                  : "border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              <CreditCard className="h-4 w-4" />
              PhonePe – Online UPI
            </button>
            <button
              type="button"
              onClick={() => {
                setPaymentMethod("cash");
                setMethodConfirmed(false);
                setFinalConfirmStep(false);
              }}
              className={`p-2.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer ${
                paymentMethod === "cash"
                  ? "border-[#00A86B] bg-emerald-50 text-[#00A86B]"
                  : "border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              <Banknote className="h-4 w-4" />
              Cash
            </button>
          </div>

          {paymentMethod === "phonepe_upi" && (
            <div className="p-2.5 rounded-lg bg-purple-50/70 border border-purple-200 text-[11px] text-purple-900">
              <strong>Manual PhonePe Verification:</strong> There is no automated PhonePe API/webhook integration. Verify the UTR in your PhonePe Business / bank statement before confirming.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            {paymentMethod === "phonepe_upi" ? (
              <div>
                <Label className="text-xs font-semibold">UPI Transaction ID / UTR Number *</Label>
                <Input
                  value={transactionReference}
                  onChange={(e) => setTransactionReference(e.target.value)}
                  placeholder="e.g. T2612181045123456"
                  className="text-xs font-mono mt-1"
                />
              </div>
            ) : (
              <div>
                <Label className="text-xs font-semibold">Receipt Number / Reference (Optional)</Label>
                <Input
                  value={transactionReference}
                  onChange={(e) => setTransactionReference(e.target.value)}
                  placeholder="e.g. CASH-RCPT-1042"
                  className="text-xs font-mono mt-1"
                />
              </div>
            )}

            <div>
              <Label className="text-xs font-semibold">Actual Amount Received (₹) *</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={paidAmountInput}
                onChange={(e) => setPaidAmountInput(e.target.value)}
                className="text-xs font-bold mt-1"
              />
            </div>

            <div>
              <Label className="text-xs font-semibold">Payment Date *</Label>
              <Input
                type="date"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="text-xs mt-1"
              />
            </div>

            {paymentMethod === "cash" ? (
              <div>
                <Label className="text-xs font-semibold">Received By *</Label>
                <Input
                  value={receivedBy}
                  onChange={(e) => setReceivedBy(e.target.value)}
                  placeholder="Admin / Collector name"
                  className="text-xs mt-1"
                />
              </div>
            ) : (
              <div>
                <Label className="text-xs font-semibold">Payment Screenshot (Optional, Private)</Label>
                <div className="mt-1 flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs cursor-pointer">
                    <Upload className="h-3.5 w-3.5" />
                    <span>{uploadingScreenshot ? "Uploading..." : screenshotPath ? "Uploaded ✓" : "Upload PNG/JPG/PDF"}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,application/pdf"
                      className="hidden"
                      onChange={handleScreenshotUpload}
                      disabled={uploadingScreenshot}
                    />
                  </label>
                </div>
              </div>
            )}
          </div>

          <div>
            <Label className="text-xs font-semibold">Payment Notes (Optional)</Label>
            <Input
              value={paymentNotes}
              onChange={(e) => setPaymentNotes(e.target.value)}
              placeholder="Remarks, payer UPI handle, or cash handover notes..."
              className="text-xs mt-1"
            />
          </div>

          <label className="flex items-start gap-2 text-xs cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={methodConfirmed}
              onChange={(e) => {
                setMethodConfirmed(e.target.checked);
                setFinalConfirmStep(false);
              }}
              className="mt-0.5"
            />
            <span className="text-slate-700 font-medium">
              {paymentMethod === "phonepe_upi"
                ? "I confirm that I manually verified this PhonePe UPI / UTR transaction in the bank or PhonePe statement."
                : "I confirm that the cash amount was physically received."}
            </span>
          </label>
        </div>

        {/* E. Payment & Expiry Summary */}
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2 text-xs">
          <div className="font-bold text-slate-800 flex items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5 text-[#00A86B]" />
            Payment &amp; Subscription Summary
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <div><span className="text-slate-400">Client:</span> <strong>{client.shop_name}</strong></div>
            <div><span className="text-slate-400">Plan:</span> <strong>{selectedPlan?.name || "—"}</strong></div>
            <div><span className="text-slate-400">Payable:</span> <strong>₹{pricing.payableAmount.toLocaleString("en-IN")}</strong></div>
            <div><span className="text-slate-400">Method:</span> <strong>{paymentMethod === "phonepe_upi" ? "PhonePe – Online UPI" : "Cash"}</strong></div>
            <div><span className="text-slate-400">Reference:</span> <strong className="font-mono">{transactionReference || "—"}</strong></div>
            <div><span className="text-slate-400">Received:</span> <strong>₹{paidAmountNum.toLocaleString("en-IN")}</strong></div>
            {previewDates && (
              <>
                <div>
                  <span className="text-slate-400">Start:</span>{" "}
                  <strong>{new Date(previewDates.start).toLocaleDateString("en-IN")}</strong>
                </div>
                <div>
                  <span className="text-slate-400">Expiry:</span>{" "}
                  <strong className="text-[#00A86B]">{new Date(previewDates.end).toLocaleDateString("en-IN")}</strong>
                </div>
                {mode === "renewal" && (
                  <div>
                    <span className="text-slate-400">Renewal Mode:</span>{" "}
                    <strong>{previewDates.renewedBeforeExpiry ? "Extends Current Expiry" : "Starts From Payment Date"}</strong>
                  </div>
                )}
              </>
            )}
          </div>

          {finalConfirmStep && (
            <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 flex items-start gap-2 mt-2">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <strong>Final Confirmation Required:</strong> Click{" "}
                <strong>Confirm &amp; Activate Subscription</strong> again to lock this verified payment record
                {mode === "initial" && client.partner_id && fiveStageIdx === 5
                  ? " and release the ₹1,000 partner commission."
                  : "."}
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="flex flex-wrap gap-2 sm:justify-between">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} disabled={submitting}>
            Cancel
          </Button>
          <div className="flex flex-wrap gap-2">
            {!pendingPaymentToVerify && !duplicateInitialBlocked && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleSaveAsPending}
                disabled={submitting || !selectedPlan}
              >
                Save as Pending
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              className="bg-[#00A86B] hover:bg-[#00945E] gap-1.5"
              onClick={handleVerifyAndConfirm}
              disabled={submitting || duplicateInitialBlocked || !selectedPlan}
            >
              <Sparkles className="h-3.5 w-3.5" />
              {submitting
                ? "Processing..."
                : finalConfirmStep
                ? "Confirm & Activate Subscription"
                : "Verify & Confirm Payment"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
