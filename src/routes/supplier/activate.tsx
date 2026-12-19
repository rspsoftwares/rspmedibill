import { createFileRoute, useNavigate } from "@tanstack/react-router";
import React, { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Phone,
  ShieldAlert,
  ShieldCheck,
  Truck,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";

export const Route = createFileRoute("/supplier/activate")({
  head: () => ({
    meta: [
      { title: "Activate Account · RSP MediBill ERP" },
      { name: "description", content: "Complete supplier ERP onboarding and set your password." },
    ],
  }),
  component: SupplierActivatePage,
});

interface TokenVerificationResult {
  valid: boolean;
  reason?: string;
  client_id?: string;
  tenant_id?: string;
  company_id?: string;
  email?: string;
  mobile?: string;
  mobile_otp_verified_at?: string | null;
  expires_at?: string;
}

function SupplierActivatePage() {
  const navigate = useNavigate();
  const [token, setToken] = useState("");
  const [verifying, setVerifying] = useState(true);
  const [tokenInfo, setTokenInfo] = useState<TokenVerificationResult | null>(null);

  // Mobile OTP state
  const [otpSending, setOtpSending] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [smsConfigured, setSmsConfigured] = useState<boolean | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [mobileVerified, setMobileVerified] = useState(false);

  // Password state
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [activating, setActivating] = useState(false);
  const [completed, setCompleted] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const t = params.get("token") || "";
    setToken(t);
    if (!t) {
      setTokenInfo({ valid: false, reason: "Missing activation token in URL." });
      setVerifying(false);
      return;
    }

    supabase.functions
      .invoke("supplier-onboarding-invite", {
        body: { action: "verify_token", token: t },
      })
      .then(({ data, error }) => {
        if (error) {
          setTokenInfo({ valid: false, reason: error.message });
        } else {
          const res = data as TokenVerificationResult;
          setTokenInfo(res);
          if (res.mobile_otp_verified_at) setMobileVerified(true);
        }
      })
      .catch((err) => {
        setTokenInfo({ valid: false, reason: err?.message || "Failed to verify activation link." });
      })
      .finally(() => setVerifying(false));
  }, []);

  const handleSendOtp = async () => {
    setOtpSending(true);
    try {
      const { data, error } = await supabase.functions.invoke("supplier-onboarding-invite", {
        body: { action: "send_mobile_otp", token },
      });
      if (error || !(data as any)?.success) {
        const msg = (data as any)?.error || error?.message || "SMS OTP unavailable.";
        if ((data as any)?.sms_configured === false) {
          setSmsConfigured(false);
          toast.info("SMS OTP provider is not enabled yet. Email token verification remains active.");
        } else {
          toast.error(msg);
        }
        return;
      }
      setSmsConfigured(true);
      setOtpSent(true);
      toast.success("Verification OTP sent to your registered mobile.");
    } finally {
      setOtpSending(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!otpCode.trim()) return toast.error("Enter the OTP code sent to your phone.");
    setOtpVerifying(true);
    try {
      const { data, error } = await supabase.functions.invoke("supplier-onboarding-invite", {
        body: { action: "verify_mobile_otp", token, otp: otpCode.trim() },
      });
      if (error || !(data as any)?.success) {
        toast.error((data as any)?.error || error?.message || "Invalid OTP code.");
        return;
      }
      setMobileVerified(true);
      toast.success("Mobile number verified!");
    } finally {
      setOtpVerifying(false);
    }
  };

  const handleCompleteActivation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 8) {
      return toast.error("Password must be at least 8 characters long.");
    }
    if (
      !/[A-Z]/.test(password) ||
      !/[a-z]/.test(password) ||
      !/[0-9]/.test(password) ||
      !/[^A-Za-z0-9]/.test(password)
    ) {
      return toast.error("Include uppercase, lowercase, number, and special character.");
    }
    if (password !== confirmPassword) {
      return toast.error("Passwords do not match.");
    }

    setActivating(true);
    try {
      const { data, error } = await supabase.functions.invoke("supplier-onboarding-invite", {
        body: { action: "complete_activation", token, password },
      });
      if (error || !(data as any)?.success) {
        toast.error((data as any)?.error || error?.message || "Activation failed.");
        return;
      }
      setCompleted(true);
      toast.success("Account activated! Sign in with your mobile number & password.");
    } finally {
      setActivating(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F7FA] flex items-center justify-center p-4">
      <Card className="max-w-md w-full border-slate-200 shadow-lg bg-white">
        <CardHeader className="border-b border-slate-100 pb-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="h-9 w-9 rounded-xl bg-[#003B6F] text-white flex items-center justify-center">
                <Truck className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-slate-900">
                  RSP MediBill ERP Activation
                </CardTitle>
                <CardDescription className="text-[11px]">
                  Passwordless Supplier Onboarding &amp; Setup
                </CardDescription>
              </div>
            </div>
            <Badge className="bg-emerald-50 text-[#00A86B] border-emerald-200 text-[10px]">
              Secure Setup
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="p-5 space-y-4 text-xs">
          {verifying ? (
            <div className="py-10 flex flex-col items-center gap-2 text-slate-500">
              <Loader2 className="h-7 w-7 animate-spin text-[#00A86B]" />
              <span>Verifying your activation link...</span>
            </div>
          ) : !tokenInfo?.valid ? (
            <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl space-y-2 text-rose-900">
              <div className="font-bold flex items-center gap-1.5 text-sm">
                <ShieldAlert className="h-4.5 w-4.5 text-rose-600" />
                Activation Link Invalid or Expired
              </div>
              <p className="text-[11px]">{tokenInfo?.reason || "Please contact Super Admin for a fresh invite."}</p>
              <Button size="sm" variant="outline" onClick={() => navigate({ to: "/login" })} className="mt-2">
                Back to Login
              </Button>
            </div>
          ) : completed ? (
            <div className="space-y-4 py-2 text-center">
              <div className="h-12 w-12 rounded-2xl bg-emerald-100 text-[#00A86B] flex items-center justify-center mx-auto">
                <CheckCircle2 className="h-7 w-7" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900">Account Activated!</h3>
                <p className="text-xs text-slate-600">
                  Sign in with mobile <strong className="font-mono">{tokenInfo.mobile}</strong> and
                  your newly created password.
                </p>
              </div>
              <Button
                onClick={() => navigate({ to: "/login" })}
                className="w-full bg-[#00A86B] hover:bg-[#008f5a] text-white h-10 text-xs font-semibold"
              >
                Go to Supplier Login
              </Button>
            </div>
          ) : (
            <>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Client / Supplier</span>
                  <span className="font-mono font-bold text-slate-900">
                    {tokenInfo.client_id} {tokenInfo.company_id ? `• ${tokenInfo.company_id}` : ""}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Login Mobile</span>
                  <span className="font-mono font-bold text-[#003B6F]">+91 {tokenInfo.mobile}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Verified Email</span>
                  <span className="font-medium text-slate-800">{tokenInfo.email}</span>
                </div>
              </div>

              {/* Optional Mobile OTP Verification */}
              <div className="p-3 border border-slate-200 rounded-xl space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800 flex items-center gap-1.5">
                    <Phone className="h-3.5 w-3.5 text-[#003B6F]" />
                    Mobile Number Verification
                  </span>
                  {mobileVerified ? (
                    <Badge className="bg-emerald-100 text-emerald-800 border-0 text-[10px]">
                      <ShieldCheck className="h-3 w-3 mr-1" /> Verified
                    </Badge>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleSendOtp}
                      disabled={otpSending}
                      className="h-7 text-[11px]"
                    >
                      {otpSending ? "Sending..." : otpSent ? "Resend OTP" : "Send Mobile OTP"}
                    </Button>
                  )}
                </div>

                {smsConfigured === false && (
                  <p className="text-[11px] text-amber-700 bg-amber-50 p-2 rounded border border-amber-200">
                    SMS OTP provider is not configured on this environment; email-link cryptographic
                    token validation allows completing account setup below.
                  </p>
                )}

                {otpSent && !mobileVerified && (
                  <div className="flex gap-2">
                    <Input
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      placeholder="Enter 6-digit OTP"
                      maxLength={6}
                      className="h-8 text-xs font-mono"
                    />
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleVerifyOtp}
                      disabled={otpVerifying}
                      className="h-8 text-xs bg-[#003B6F] text-white"
                    >
                      {otpVerifying ? "..." : "Verify"}
                    </Button>
                  </div>
                )}
              </div>

              {/* Self-Service Strong Password Setup */}
              <form onSubmit={handleCompleteActivation} className="space-y-3 pt-1">
                <div className="space-y-1">
                  <Label className="text-xs font-semibold flex items-center gap-1.5">
                    <KeyRound className="h-3.5 w-3.5 text-[#00A86B]" />
                    Create Permanent Password *
                  </Label>
                  <div className="relative">
                    <Input
                      type={showPwd ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Min 8 chars: Aa1! symbol"
                      className="h-9 pr-9 text-xs"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwd((v) => !v)}
                      className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600"
                    >
                      {showPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Confirm Password *</Label>
                  <Input
                    type={showPwd ? "text" : "password"}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter strong password"
                    className="h-9 text-xs"
                    required
                  />
                </div>

                <Button
                  type="submit"
                  disabled={activating}
                  className="w-full h-10 bg-[#00A86B] hover:bg-[#008f5a] text-white text-xs font-semibold cursor-pointer"
                >
                  {activating ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                      Activating Account...
                    </>
                  ) : (
                    "Activate Account & Save Password"
                  )}
                </Button>
              </form>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
