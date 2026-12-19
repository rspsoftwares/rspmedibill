import React, { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  ImagePlus,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  MapPin,
  Phone,
  Save,
  ShieldCheck,
  Sparkles,
  Store,
  Trash2,
  Upload,
} from "lucide-react";
import {
  type Client,
  type PartnerShopLead,
  type ReferralPartner,
  type SubscriptionPlan,
  type WorkingLocation,
  createClient,
} from "@/lib/admin-partner-supabase";
import { getCompatiblePlans, type BusinessTypeId } from "@/lib/editions-plans";
import { buildNewTenant, injectTenants, listTenants, seedNewTenantStore } from "@/lib/tenant";
import { sb_insertTenant } from "@/lib/tenant-supabase";
import { sb_provisionShopAdmin } from "@/lib/shop-auth-supabase";
import {
  checkSupplierDuplicates,
  uploadClientLogoToStorage,
} from "@/lib/superadmin-dashboard";
import {
  INDIAN_STATES_DISTRICTS,
  PIN_PREFIX_SUGGESTIONS,
  validateIndianMobile,
  validateSafeHttpsImageUrl,
} from "./SupplierRegistrationWizard";
import { toast } from "sonner";

export const RETAILER_DRAFT_STORAGE_KEY = "rsp_retailer_registration_draft_v1";

export interface RetailerDraftState {
  step: 1 | 2 | 3 | 4;
  shopName: string;
  ownerName: string;
  mobile: string;
  email: string;
  contactPerson: string;
  gstin: string;
  drugLicenseNo: string;
  drugLicenseValidity: string;
  logoMode: "upload" | "url";
  logoUrlInput: string;
  address: string;
  state: string;
  district: string;
  city: string;
  pincode: string;
  googleMapsUrl: string;
  planId: string;
  durationDays: number;
  accountMode: "trial" | "paid";
  trialDays: number;
  startDate: string;
  expiryDate: string;
  partnerId: string;
  adminNotes: string;
}

const DEFAULT_RETAILER_DRAFT = (): RetailerDraftState => ({
  step: 1,
  shopName: "",
  ownerName: "",
  mobile: "",
  email: "",
  contactPerson: "",
  gstin: "",
  drugLicenseNo: "",
  drugLicenseValidity: "",
  logoMode: "upload",
  logoUrlInput: "",
  address: "",
  state: "Andhra Pradesh",
  district: "Sri Sathya Sai",
  city: "Hindupur",
  pincode: "",
  googleMapsUrl: "",
  planId: "standard_monthly",
  durationDays: 30,
  accountMode: "trial",
  trialDays: 5,
  startDate: new Date().toISOString().slice(0, 10),
  expiryDate: new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10),
  partnerId: "none",
  adminNotes: "",
});

export function validateGoogleMapsInput(raw: string): boolean {
  const val = raw.trim();
  if (!val) return true;
  if (/^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(val)) return true;
  return validateSafeHttpsImageUrl(val);
}

interface RetailerRegistrationWizardProps {
  existingClients?: Client[];
  partners: ReferralPartner[];
  plans: SubscriptionPlan[];
  locations: WorkingLocation[];
  initialLead?: PartnerShopLead | null;
  onSwitchBusinessType: (nextType: BusinessTypeId) => void;
  onSuccess: (client?: Client) => void;
  onCancel: () => void;
}

export function RetailerRegistrationWizard({
  existingClients,
  partners,
  plans,
  locations,
  initialLead,
  onSwitchBusinessType,
  onSuccess,
  onCancel,
}: RetailerRegistrationWizardProps) {
  const [form, setForm] = useState<RetailerDraftState>(() => {
    const base = DEFAULT_RETAILER_DRAFT();
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem(RETAILER_DRAFT_STORAGE_KEY);
        if (raw) {
          return { ...base, ...JSON.parse(raw) };
        }
      } catch {
        // Ignore corrupt draft
      }
    }
    return base;
  });

  // Prefill from initialLead when converting a referral partner lead
  useEffect(() => {
    if (!initialLead) return;
    setForm((prev) => ({
      ...prev,
      shopName: initialLead.shop_name || prev.shopName,
      ownerName: initialLead.owner_name || prev.ownerName,
      mobile: initialLead.phone || prev.mobile,
      email: initialLead.email || prev.email,
      address: initialLead.address || initialLead.shop_address || prev.address,
      city: initialLead.city || prev.city,
      state: initialLead.state || prev.state,
      pincode: initialLead.pincode || prev.pincode,
      partnerId: initialLead.partner_id || prev.partnerId,
      adminNotes: initialLead.admin_notes || prev.adminNotes,
    }));
  }, [initialLead]);

  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoLocalPreview, setLogoLocalPreview] = useState<string>("");
  const [logoImgError, setLogoImgError] = useState<boolean>(false);
  const [checkingDupes, setCheckingDupes] = useState(false);
  const [duplicateErrors, setDuplicateErrors] = useState<string[]>([]);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [pinSuggestionNote, setPinSuggestionNote] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const submitLockRef = useRef(false);

  const [stateSearch, setStateSearch] = useState("");
  const [districtSearch, setDistrictSearch] = useState("");
  const [citySearch, setCitySearch] = useState("");

  // Post-Creation Server Provisioned Credentials State (Zero manual admin passwords!)
  const [createdCredentials, setCreatedCredentials] = useState<{
    clientId: string;
    tenantId: string;
    shopName: string;
    phone: string;
    internalEmail: string;
    tempPassword?: string;
    mustChangePassword: boolean;
    provisionNotice?: string;
  } | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);

  const retailerPlans = useMemo(
    () => getCompatiblePlans(plans, "rsp_medibill"),
    [plans]
  );

  useEffect(() => {
    return () => {
      if (logoLocalPreview && logoLocalPreview.startsWith("blob:")) {
        URL.revokeObjectURL(logoLocalPreview);
      }
    };
  }, [logoLocalPreview]);

  const updateField = <K extends keyof RetailerDraftState>(
    key: K,
    val: RetailerDraftState[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: val }));
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
  };

  // Searchable States / Districts / Cities
  const allStateNames = useMemo(() => {
    const base = new Set(Object.keys(INDIAN_STATES_DISTRICTS));
    locations.forEach((l) => {
      if (l.state) base.add(l.state.trim());
    });
    return Array.from(base).sort();
  }, [locations]);

  const filteredStates = useMemo(() => {
    const q = stateSearch.trim().toLowerCase();
    return allStateNames.filter((s) => !q || s.toLowerCase().includes(q));
  }, [allStateNames, stateSearch]);

  const districtOptions = useMemo(() => {
    const list = INDIAN_STATES_DISTRICTS[form.state] || [];
    const q = districtSearch.trim().toLowerCase();
    return list.filter((d) => !q || d.toLowerCase().includes(q));
  }, [form.state, districtSearch]);

  const cityOptions = useMemo(() => {
    const set = new Set<string>();
    if (form.district) set.add(form.district.split(" (")[0]);
    locations
      .filter((l) => l.active && l.state?.toLowerCase() === form.state.toLowerCase())
      .forEach((l) => {
        if (l.city) set.add(l.city.trim());
      });
    const list = Array.from(set).sort();
    const q = citySearch.trim().toLowerCase();
    return list.filter((c) => !q || c.toLowerCase().includes(q));
  }, [form.district, form.state, locations, citySearch]);

  const handleSaveDraft = () => {
    try {
      localStorage.setItem(RETAILER_DRAFT_STORAGE_KEY, JSON.stringify(form));
      toast.success("Retailer registration draft saved locally.");
    } catch {
      toast.error("Could not persist retailer draft to browser storage.");
    }
  };

  const handleResetDraft = () => {
    try {
      localStorage.removeItem(RETAILER_DRAFT_STORAGE_KEY);
    } catch {
      // ignore
    }
    setForm(DEFAULT_RETAILER_DRAFT());
    setLogoFile(null);
    setLogoLocalPreview("");
    setDuplicateErrors([]);
    setFieldErrors({});
    setPinSuggestionNote("");
    toast.info("Retailer draft cleared.");
  };

  const handleLogoFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const allowed = ["image/png", "image/jpeg", "image/jpg", "image/webp"];
    if (!allowed.includes(f.type)) {
      toast.error("Only PNG, JPG, JPEG, or WebP images are allowed.");
      return;
    }
    if (f.size > 2 * 1024 * 1024) {
      toast.error("Logo image must be 2 MB or smaller.");
      return;
    }
    if (logoLocalPreview && logoLocalPreview.startsWith("blob:")) {
      URL.revokeObjectURL(logoLocalPreview);
    }
    setLogoFile(f);
    setLogoLocalPreview(URL.createObjectURL(f));
    setLogoImgError(false);
    updateField("logoMode", "upload");
  };

  const handleRemoveLogo = () => {
    if (logoLocalPreview && logoLocalPreview.startsWith("blob:")) {
      URL.revokeObjectURL(logoLocalPreview);
    }
    setLogoFile(null);
    setLogoLocalPreview("");
    updateField("logoUrlInput", "");
    setLogoImgError(false);
  };

  const handlePincodeChange = (val: string) => {
    const digits = val.replace(/\D/g, "").slice(0, 6);
    updateField("pincode", digits);
    setPinSuggestionNote("");
    if (digits.length === 6) {
      const match = PIN_PREFIX_SUGGESTIONS[digits.slice(0, 3)];
      if (match) {
        setPinSuggestionNote(`PIN matches ${match.city}, ${match.district}, ${match.state}`);
        setForm((prev) => ({
          ...prev,
          pincode: digits,
          state: prev.state || match.state,
          district: prev.district || match.district,
          city: prev.city || match.city,
        }));
      }
    }
  };

  const applyPinSuggestion = () => {
    const match = PIN_PREFIX_SUGGESTIONS[form.pincode.slice(0, 3)];
    if (!match) return;
    setForm((prev) => ({
      ...prev,
      state: match.state,
      district: match.district,
      city: match.city,
    }));
    toast.success(`Applied PIN suggestion: ${match.city}, ${match.state}`);
  };

  const syncDatesForSubscription = (
    nextPlanId: string,
    nextMode: "trial" | "paid",
    startDateStr: string,
    overrideDuration?: number
  ) => {
    const foundPlan = retailerPlans.find((p) => p.id === nextPlanId);
    const planDays =
      overrideDuration ??
      foundPlan?.duration_days ??
      (foundPlan?.billing_cycle === "yearly" ? 365 : 30);
    const trialDays = foundPlan?.trial_days ?? 5;
    const effectiveDays = nextMode === "trial" ? Math.max(1, trialDays) : Math.max(1, planDays);
    const startMs = Date.parse(startDateStr) || Date.now();
    const nextExpiry = new Date(startMs + effectiveDays * 86400_000).toISOString().slice(0, 10);

    setForm((prev) => ({
      ...prev,
      planId: nextPlanId,
      accountMode: nextMode,
      durationDays: planDays,
      trialDays,
      startDate: startDateStr,
      expiryDate: nextExpiry,
    }));
  };

  const validateStep1 = async (): Promise<boolean> => {
    const errors: Record<string, string> = {};
    if (!form.shopName.trim()) errors.shopName = "Medical Shop Name is required.";
    if (!form.ownerName.trim()) errors.ownerName = "Shop Owner Name is required.";
    if (!validateIndianMobile(form.mobile)) {
      errors.mobile = "Enter a valid 10-digit Indian mobile number starting with 6–9.";
    }
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      errors.email = "Enter a valid email address or leave blank.";
    }
    if (
      form.gstin.trim() &&
      !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(
        form.gstin.trim().toUpperCase()
      )
    ) {
      errors.gstin = "Invalid 15-character GSTIN format.";
    }
    if (form.logoMode === "url" && form.logoUrlInput.trim() && !validateSafeHttpsImageUrl(form.logoUrlInput)) {
      errors.logoUrlInput = "Logo URL must be a valid HTTPS URL (unsafe schemes rejected).";
    }

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return false;

    setCheckingDupes(true);
    try {
      const dupe = await checkSupplierDuplicates({
        mobile: form.mobile,
        email: form.email,
        gstin: form.gstin,
        existingClients,
      });
      setDuplicateErrors(dupe.messages);
      if (dupe.hasDuplicate) {
        toast.error("Duplicate mobile, email, or GSTIN found in existing accounts.");
        return false;
      }
    } finally {
      setCheckingDupes(false);
    }

    return true;
  };

  const validateStep2 = (): boolean => {
    const errors: Record<string, string> = {};
    if (!form.address.trim()) errors.address = "Shop street address is required.";
    if (!form.state.trim()) errors.state = "State is required.";
    if (!form.city.trim()) errors.city = "City is required.";
    if (!/^[1-9]\d{5}$/.test(form.pincode.trim())) {
      errors.pincode = "Enter a valid 6-digit Indian PIN Code.";
    }
    if (form.googleMapsUrl.trim() && !validateGoogleMapsInput(form.googleMapsUrl)) {
      errors.googleMapsUrl = "Enter a valid HTTPS Google Maps URL or lat,lng coordinates.";
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const validateStep3 = (): boolean => {
    const errors: Record<string, string> = {};
    if (!form.planId) errors.planId = "Select a Subscription Plan.";
    if (!form.startDate) errors.startDate = "Start date is required.";
    if (!form.expiryDate) errors.expiryDate = "Expiry date is required.";
    if (form.expiryDate < form.startDate) errors.expiryDate = "Renewal/Expiry date cannot precede start date.";
    if (form.durationDays < 1) errors.durationDays = "Duration must be at least 1 day.";
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleContinue = async () => {
    if (form.step === 1) {
      if (await validateStep1()) updateField("step", 2);
    } else if (form.step === 2) {
      if (validateStep2()) updateField("step", 3);
    } else if (form.step === 3) {
      if (validateStep3()) updateField("step", 4);
    }
  };

  const handleBack = () => {
    if (form.step > 1) {
      updateField("step", (form.step - 1) as 1 | 2 | 3 | 4);
    }
  };

  const handleCreateRetailer = async () => {
    if (submitLockRef.current || submitting) return;
    if (initialLead?.converted_client_id) {
      toast.info(`Lead ${initialLead.id} is already converted to Client ${initialLead.converted_client_id}.`);
      return;
    }
    submitLockRef.current = true;
    setSubmitting(true);
    try {
      // 1. Final duplicate safety check against existing shops
      const dupe = await checkSupplierDuplicates({
        mobile: form.mobile,
        email: form.email,
        gstin: form.gstin,
        existingClients,
      });
      if (dupe.hasDuplicate) {
        setDuplicateErrors(dupe.messages);
        toast.error(dupe.messages[0]);
        updateField("step", 1);
        return;
      }

      const cleanPhone = form.mobile.replace(/\D/g, "").slice(-10);
      const matchedTenant = listTenants().find(
        (t) =>
          (t.admin?.phone && t.admin.phone.replace(/\D/g, "").slice(-10) === cleanPhone) ||
          t.name.trim().toLowerCase() === form.shopName.trim().toLowerCase()
      );

      let tenantId: string;
      if (matchedTenant) {
        tenantId = matchedTenant.id;
      } else {
        const newTenant = buildNewTenant({
          name: form.shopName.trim(),
          type: "Medical",
          adminName: form.ownerName.trim(),
          adminPhone: cleanPhone,
        });
        newTenant.businessTypeId = "retailer";
        newTenant.productEditionId = "rsp_medibill";
        newTenant.planId = form.planId;
        newTenant.subscriptionStatus = form.accountMode === "paid" ? "active" : "trial";
        newTenant.subscriptionExpiresAt = new Date(form.expiryDate).toISOString();
        tenantId = newTenant.id;

        try {
          await sb_insertTenant(newTenant);
        } catch {
          // Non-fatal local tenant fallback preserved
        }
        seedNewTenantStore(newTenant);
        injectTenants([...listTenants(), newTenant]);
      }

      // 2. Upload shop logo if selected
      let resolvedLogoUrl = form.logoMode === "url" ? form.logoUrlInput.trim() : "";
      if (form.logoMode === "upload" && logoFile) {
        const uploaded = await uploadClientLogoToStorage(logoFile, tenantId);
        if (uploaded.error) {
          toast.warning(uploaded.error);
        } else {
          resolvedLogoUrl = uploaded.publicUrl;
        }
      }

      const composedNotes = [
        form.adminNotes.trim(),
        form.drugLicenseValidity ? `DL Valid Till: ${form.drugLicenseValidity}` : "",
        form.googleMapsUrl.trim() ? `Maps: ${form.googleMapsUrl.trim()}` : "",
      ]
        .filter(Boolean)
        .join(" | ");

      // 3. Create Retailer client record via existing service
      const createdClient = await createClient(
        {
          tenant_id: tenantId,
          shop_name: form.shopName.trim(),
          owner_name: form.ownerName.trim(),
          contact_person: form.contactPerson.trim() || undefined,
          phone: cleanPhone,
          email: form.email.trim() || undefined,
          address: form.address.trim(),
          city: form.city.trim(),
          district: form.district.trim() || undefined,
          state: form.state.trim(),
          pincode: form.pincode.trim(),
          business_type: "retail_pharmacy",
          business_type_id: "retailer",
          product_edition_id: "rsp_medibill",
          gst_no: form.gstin.trim().toUpperCase() || undefined,
          drug_license_no: form.drugLicenseNo.trim() || undefined,
          logo_url: resolvedLogoUrl || undefined,
          partner_id: form.partnerId !== "none" ? form.partnerId : undefined,
          plan_id: form.planId,
          subscription_start_date: new Date(form.startDate).toISOString(),
          subscription_expiry_date: new Date(form.expiryDate).toISOString(),
          trial_days: form.trialDays,
          renewal_status: form.accountMode === "paid" ? "auto_renew" : "trial",
          admin_notes: composedNotes || undefined,
        },
        "admin",
        "Main Admin"
      );

      // 4. Secure Server-Side Account Provisioning (NO manual password entered by Super Admin!)
      const deterministicEmail = `shop.${tenantId.toLowerCase()}@internal.rspmedibill.com`;
      let provEmail = deterministicEmail;
      let provTempPassword: string | undefined;
      let provNotice: string | undefined;

      try {
        const provRes = await sb_provisionShopAdmin({
          tenant_id: tenantId,
          shop_name: form.shopName.trim(),
          phone: cleanPhone,
          admin_name: form.ownerName.trim(),
          action: "register_and_provision",
        });

        if (!provRes.success) {
          provNotice =
            provRes.error ||
            "Shop registered, but Supabase Auth provisioning requires manual retry from the Clients Actions menu.";
          toast.warning(provNotice);
        } else if (provRes.credentials) {
          provEmail = provRes.credentials.internal_email || deterministicEmail;
          provTempPassword = provRes.credentials.temp_password;
        }
      } catch (provErr: any) {
        provNotice = `Auth provisioning deferred: ${provErr.message}`;
        toast.warning(provNotice);
      }

      try {
        localStorage.removeItem(RETAILER_DRAFT_STORAGE_KEY);
      } catch {
        // ignore
      }

      setCreatedCredentials({
        clientId: createdClient.id,
        tenantId,
        shopName: form.shopName.trim(),
        phone: cleanPhone,
        internalEmail: provEmail,
        tempPassword: provTempPassword,
        mustChangePassword: true,
        provisionNotice: provNotice,
      });

      toast.success(`Retailer account created for ${createdClient.shop_name}!`);
      onSuccess(createdClient);
    } catch (e: any) {
      toast.error(`Failed to create retailer account: ${e.message}`);
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const activeLogoPreview =
    form.logoMode === "upload" ? logoLocalPreview : form.logoUrlInput.trim();

  // ── POST-CREATION SUCCESS VIEW ──
  if (createdCredentials) {
    return (
      <div className="space-y-4 py-2 text-xs">
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex items-start gap-3">
          <CheckCircle2 className="h-6 w-6 text-[#00A86B] shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Retailer Account Created &amp; Provisioned
            </h3>
            <p className="text-[11px] text-slate-600 mt-0.5">
              {createdCredentials.provisionNotice
                ? createdCredentials.provisionNotice
                : "Server-side authentication provisioned with mandatory first-login password setup at /login."}
            </p>
          </div>
        </div>

        <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
          <div className="flex justify-between">
            <span className="text-slate-500">Software Edition</span>
            <Badge className="bg-[#00A86B] text-white text-[10px]">RSP MediBill (Retailer)</Badge>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Client ID</span>
            <span className="font-mono font-bold text-slate-900">{createdCredentials.clientId}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Tenant ID</span>
            <span className="font-mono font-bold text-blue-700">{createdCredentials.tenantId}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Login Mobile Identifier</span>
            <span className="font-mono font-bold text-slate-900">{createdCredentials.phone}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Internal Auth Alias</span>
            <span className="font-mono text-[11px] text-slate-700">
              {createdCredentials.internalEmail}
            </span>
          </div>
          {createdCredentials.tempPassword && (
            <div className="pt-2 border-t border-slate-200 flex justify-between items-center">
              <span className="text-slate-700 font-bold">Server One-Time Setup Code:</span>
              <span className="font-mono font-black text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                {createdCredentials.tempPassword}
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          {createdCredentials.tempPassword && (
            <Button
              type="button"
              onClick={() => {
                const text = [
                  `RSP MediBill — Retailer Shop Login`,
                  `Shop: ${createdCredentials.shopName}`,
                  `Client ID: ${createdCredentials.clientId} | Tenant: ${createdCredentials.tenantId}`,
                  `Login ID (Mobile): ${createdCredentials.phone}`,
                  `Internal Auth Alias: ${createdCredentials.internalEmail}`,
                  `One-Time First Login Code: ${createdCredentials.tempPassword}`,
                  `Mandatory password change required upon first sign-in at /login.`,
                ].join("\n");
                navigator.clipboard.writeText(text);
                setCopiedCreds(true);
                toast.success("Setup credentials copied to clipboard!");
                setTimeout(() => setCopiedCreds(false), 2500);
              }}
              className="bg-[#00A86B] hover:bg-[#008f5a] text-white text-xs h-9 gap-1.5"
            >
              {copiedCreds ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedCreds ? "Copied!" : "Copy Setup Details"}
            </Button>
          )}
          <Button
            type="button"
            onClick={() => {
              setCreatedCredentials(null);
              onCancel();
            }}
            className="bg-[#003B6F] hover:bg-[#002b52] text-white text-xs h-9"
          >
            Done &amp; Close
          </Button>
        </div>
      </div>
    );
  }

  const stepsMeta = [
    { num: 1, title: "Shop Info" },
    { num: 2, title: "Business Address" },
    { num: 3, title: "Login & Subscription" },
    { num: 4, title: "Review & Create" },
  ] as const;

  const selectedPlanObj = retailerPlans.find((p) => p.id === form.planId) || retailerPlans[0];

  return (
    <div className="flex flex-col max-h-[78vh]">
      {/* Mode Switcher Bar + 4-Step Indicator */}
      <div className="pb-3 border-b border-slate-200 space-y-3 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-3 py-2 rounded-lg border border-slate-200">
          <div className="flex items-center gap-2 text-xs">
            <Store className="h-4 w-4 text-[#00A86B]" />
            <span className="font-bold text-slate-800">Retailer Pharmacy</span>
            <Badge className="bg-[#00A86B] text-white text-[9px]">RSP MediBill</Badge>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onSwitchBusinessType("supplier_distributor")}
              className="text-[11px] font-semibold text-[#003B6F] hover:underline cursor-pointer"
            >
              Switch to Supplier / Distributor Form
            </button>
            <span className="text-slate-300">|</span>
            <button
              type="button"
              onClick={handleResetDraft}
              className="text-[11px] text-slate-500 hover:text-rose-600 cursor-pointer"
            >
              Reset Draft
            </button>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-1.5">
          {stepsMeta.map((s) => {
            const isActive = form.step === s.num;
            const isDone = form.step > s.num;
            return (
              <button
                key={s.num}
                type="button"
                disabled={s.num > form.step}
                onClick={() => s.num <= form.step && updateField("step", s.num)}
                className={`p-2 rounded-lg border text-left transition-all ${
                  isActive
                    ? "bg-[#003B6F] text-white border-[#003B6F]"
                    : isDone
                    ? "bg-emerald-50 text-emerald-800 border-emerald-200 cursor-pointer"
                    : "bg-white text-slate-400 border-slate-200 cursor-not-allowed"
                }`}
              >
                <div className="text-[10px] font-bold uppercase">Step {s.num}</div>
                <div className="text-[11px] font-semibold truncate">{s.title}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable Step Content */}
      <div className="flex-1 overflow-y-auto py-4 pr-1 space-y-4 text-xs">
        {duplicateErrors.length > 0 && (
          <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-900 space-y-1">
            <div className="font-bold flex items-center gap-1.5">
              <AlertCircle className="h-4 w-4 text-rose-600" />
              Duplicate Record Detected
            </div>
            {duplicateErrors.map((msg, i) => (
              <p key={i} className="text-[11px]">
                • {msg}
              </p>
            ))}
          </div>
        )}

        {/* ── STEP 1: SHOP INFORMATION ── */}
        {form.step === 1 && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Medical Shop Name *</Label>
                <Input
                  value={form.shopName}
                  onChange={(e) => updateField("shopName", e.target.value)}
                  placeholder="e.g. Sri Venkateswara Medicals"
                  className="h-9 text-xs"
                />
                {fieldErrors.shopName && (
                  <p className="text-[10px] text-rose-600">{fieldErrors.shopName}</p>
                )}
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Shop Owner Name *</Label>
                <Input
                  value={form.ownerName}
                  onChange={(e) => updateField("ownerName", e.target.value)}
                  placeholder="Owner full name"
                  className="h-9 text-xs"
                />
                {fieldErrors.ownerName && (
                  <p className="text-[10px] text-rose-600">{fieldErrors.ownerName}</p>
                )}
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Mobile Number (10 digits) *</Label>
                <Input
                  value={form.mobile}
                  onChange={(e) => updateField("mobile", e.target.value)}
                  placeholder="e.g. 9876543210"
                  maxLength={14}
                  className="h-9 text-xs"
                />
                {fieldErrors.mobile && (
                  <p className="text-[10px] text-rose-600">{fieldErrors.mobile}</p>
                )}
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Email Address</Label>
                <Input
                  type="email"
                  value={form.email}
                  onChange={(e) => updateField("email", e.target.value)}
                  placeholder="shop@pharmacy.com"
                  className="h-9 text-xs"
                />
                {fieldErrors.email && (
                  <p className="text-[10px] text-rose-600">{fieldErrors.email}</p>
                )}
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Contact Person</Label>
                <Input
                  value={form.contactPerson}
                  onChange={(e) => updateField("contactPerson", e.target.value)}
                  placeholder="Store Manager / Pharmacist"
                  className="h-9 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">GSTIN (Optional)</Label>
                <Input
                  value={form.gstin}
                  onChange={(e) => updateField("gstin", e.target.value.toUpperCase())}
                  placeholder="37ABCDE1234F1Z5"
                  maxLength={15}
                  className="h-9 text-xs font-mono"
                />
                {fieldErrors.gstin && (
                  <p className="text-[10px] text-rose-600">{fieldErrors.gstin}</p>
                )}
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Drug License Number</Label>
                <Input
                  value={form.drugLicenseNo}
                  onChange={(e) => updateField("drugLicenseNo", e.target.value)}
                  placeholder="e.g. AP/20/21/12345"
                  className="h-9 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Drug License Validity Date</Label>
                <Input
                  type="date"
                  value={form.drugLicenseValidity}
                  onChange={(e) => updateField("drugLicenseValidity", e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
            </div>

            {/* Shop Logo Section (Upload Image vs HTTPS URL) */}
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <ImagePlus className="h-4 w-4 text-[#00A86B]" />
                  Shop Logo (Optional)
                </Label>
                <div className="flex gap-1 bg-white p-0.5 border border-slate-200 rounded-lg">
                  <button
                    type="button"
                    onClick={() => updateField("logoMode", "upload")}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                      form.logoMode === "upload"
                        ? "bg-[#003B6F] text-white"
                        : "text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    Upload Image
                  </button>
                  <button
                    type="button"
                    onClick={() => updateField("logoMode", "url")}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                      form.logoMode === "url"
                        ? "bg-[#003B6F] text-white"
                        : "text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    Image URL
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                <div className="h-16 w-16 rounded-xl border border-slate-200 bg-white flex items-center justify-center overflow-hidden shrink-0">
                  {activeLogoPreview && !logoImgError ? (
                    <img
                      src={activeLogoPreview}
                      alt="Shop logo preview"
                      className="h-full w-full object-contain"
                      onError={() => setLogoImgError(true)}
                    />
                  ) : (
                    <Store className="h-6 w-6 text-slate-300" />
                  )}
                </div>

                <div className="flex-1 space-y-2 w-full">
                  {form.logoMode === "upload" ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
                        <Upload className="h-3.5 w-3.5 text-[#00A86B]" />
                        {logoFile ? "Replace Logo" : "Choose PNG / JPG / WebP"}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handleLogoFileSelected}
                          className="hidden"
                        />
                      </label>
                      {logoFile && (
                        <span className="text-[11px] text-slate-600 truncate max-w-[200px]">
                          {logoFile.name}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <div className="relative">
                        <Link2 className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
                        <Input
                          value={form.logoUrlInput}
                          onChange={(e) => {
                            updateField("logoUrlInput", e.target.value);
                            setLogoImgError(false);
                          }}
                          placeholder="https://cdn.example.com/shop-logo.png"
                          className="h-8 pl-8 text-xs"
                        />
                      </div>
                      {fieldErrors.logoUrlInput && (
                        <p className="text-[10px] text-rose-600">{fieldErrors.logoUrlInput}</p>
                      )}
                    </div>
                  )}

                  {(logoFile || form.logoUrlInput) && (
                    <button
                      type="button"
                      onClick={handleRemoveLogo}
                      className="text-[11px] text-rose-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" /> Remove Logo
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── STEP 2: BUSINESS ADDRESS ── */}
        {form.step === 2 && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs font-semibold">Shop Address *</Label>
                <Input
                  value={form.address}
                  onChange={(e) => updateField("address", e.target.value)}
                  placeholder="Door No, Medical Complex, Main Road, Landmark"
                  className="h-9 text-xs"
                />
                {fieldErrors.address && (
                  <p className="text-[10px] text-rose-600">{fieldErrors.address}</p>
                )}
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">PIN Code *</Label>
                <Input
                  value={form.pincode}
                  onChange={(e) => handlePincodeChange(e.target.value)}
                  placeholder="6-digit Indian PIN"
                  maxLength={6}
                  className="h-9 text-xs font-mono"
                />
                {fieldErrors.pincode && (
                  <p className="text-[10px] text-rose-600">{fieldErrors.pincode}</p>
                )}
                {pinSuggestionNote && (
                  <div className="flex items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 px-2 py-1 rounded text-[10px] text-emerald-800">
                    <span>{pinSuggestionNote}</span>
                    <button
                      type="button"
                      onClick={applyPinSuggestion}
                      className="font-bold underline shrink-0 cursor-pointer"
                    >
                      Apply
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">State *</Label>
                <Select
                  value={form.state}
                  onValueChange={(v) => {
                    updateField("state", v);
                    const firstDist = INDIAN_STATES_DISTRICTS[v]?.[0] || "";
                    if (firstDist) {
                      updateField("district", firstDist);
                      updateField("city", firstDist.split(" (")[0]);
                    }
                  }}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Select state" />
                  </SelectTrigger>
                  <SelectContent className="max-h-60">
                    <div className="p-1.5 border-b border-slate-100">
                      <Input
                        value={stateSearch}
                        onChange={(e) => setStateSearch(e.target.value)}
                        placeholder="Search state..."
                        className="h-7 text-xs"
                        onKeyDown={(e) => e.stopPropagation()}
                      />
                    </div>
                    {filteredStates.map((st) => (
                      <SelectItem key={st} value={st} className="text-xs">
                        {st}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {fieldErrors.state && (
                  <p className="text-[10px] text-rose-600">{fieldErrors.state}</p>
                )}
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">City *</Label>
                <Select value={form.city} onValueChange={(v) => updateField("city", v)}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Select city" />
                  </SelectTrigger>
                  <SelectContent className="max-h-60">
                    <div className="p-1.5 border-b border-slate-100">
                      <Input
                        value={citySearch}
                        onChange={(e) => setCitySearch(e.target.value)}
                        placeholder="Search city..."
                        className="h-7 text-xs"
                        onKeyDown={(e) => e.stopPropagation()}
                      />
                    </div>
                    {cityOptions.map((ct) => (
                      <SelectItem key={ct} value={ct} className="text-xs">
                        {ct}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  value={form.city}
                  onChange={(e) => updateField("city", e.target.value)}
                  placeholder="Or enter exact city / town manually"
                  className="h-8 text-[11px] mt-1"
                />
                {fieldErrors.city && (
                  <p className="text-[10px] text-rose-600">{fieldErrors.city}</p>
                )}
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">District (Optional)</Label>
                <Select value={form.district} onValueChange={(v) => updateField("district", v)}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Select district" />
                  </SelectTrigger>
                  <SelectContent className="max-h-60">
                    <div className="p-1.5 border-b border-slate-100">
                      <Input
                        value={districtSearch}
                        onChange={(e) => setDistrictSearch(e.target.value)}
                        placeholder="Search district..."
                        className="h-7 text-xs"
                        onKeyDown={(e) => e.stopPropagation()}
                      />
                    </div>
                    {districtOptions.map((d) => (
                      <SelectItem key={d} value={d} className="text-xs">
                        {d}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  value={form.district}
                  onChange={(e) => updateField("district", e.target.value)}
                  placeholder="Or type district"
                  className="h-8 text-[11px] mt-1"
                />
              </div>

              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs font-semibold">Google Maps Location (Optional)</Label>
                <div className="relative">
                  <MapPin className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <Input
                    value={form.googleMapsUrl}
                    onChange={(e) => updateField("googleMapsUrl", e.target.value)}
                    placeholder="https://maps.app.goo.gl/... or 13.8281, 77.4914"
                    className="h-9 pl-8 text-xs"
                  />
                </div>
                {fieldErrors.googleMapsUrl && (
                  <p className="text-[10px] text-rose-600">{fieldErrors.googleMapsUrl}</p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ── STEP 3: LOGIN & SUBSCRIPTION (ZERO MANUAL PASSWORDS) ── */}
        {form.step === 3 && (
          <div className="space-y-4">
            <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-[#003B6F] flex items-center gap-1.5 text-xs">
                  <ShieldCheck className="h-4 w-4 text-[#00A86B]" />
                  Automatic Secure Account Provisioning
                </span>
                <Badge className="bg-emerald-100 text-emerald-800 border-0 text-[9px] font-bold">
                  Server-Provisioned First Login
                </Badge>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-700 pt-1">
                <div className="bg-white rounded-lg p-2 border border-blue-100 flex items-center gap-2">
                  <Phone className="h-3.5 w-3.5 text-[#003B6F] shrink-0" />
                  <div>
                    <div className="text-[10px] text-slate-400">Shop Admin Login Mobile</div>
                    <div className="font-mono font-bold text-slate-900">
                      +91 {form.mobile.replace(/\D/g, "").slice(-10)}
                    </div>
                  </div>
                </div>
                <div className="bg-white rounded-lg p-2 border border-blue-100 flex items-center gap-2">
                  <KeyRound className="h-3.5 w-3.5 text-[#00A86B] shrink-0" />
                  <div>
                    <div className="text-[10px] text-slate-400">Password Setup Policy</div>
                    <div className="font-semibold text-slate-900">
                      Mandatory self-set at first login
                    </div>
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-slate-600">
                Super Admin does not enter a permanent or temporary password. The server securely
                provisions the tenant (`must_change_password = true`) for first-login setup at{" "}
                <code>/login</code>.
              </p>
            </div>

            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-800">Retailer Edition &amp; Subscription</span>
                <div className="flex items-center gap-1.5">
                  <Badge className="bg-[#00A86B] text-white text-[10px]">RSP MediBill</Badge>
                  <Badge
                    variant="outline"
                    className="text-[10px] text-slate-400 border-dashed gap-1"
                  >
                    <Lock className="h-2.5 w-2.5" /> Entrepreneur (Coming Soon)
                  </Badge>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Subscription Plan *</Label>
                  <Select
                    value={form.planId}
                    onValueChange={(v) =>
                      syncDatesForSubscription(v, form.accountMode, form.startDate)
                    }
                  >
                    <SelectTrigger className="h-9 text-xs bg-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {retailerPlans.map((p) => (
                        <SelectItem key={p.id} value={p.id} className="text-xs">
                          {p.name} ({p.price === 0 ? "Free" : `₹${p.price}/${p.billing_cycle}`})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Account Type (Trial / Paid) *</Label>
                  <Select
                    value={form.accountMode}
                    onValueChange={(v) =>
                      syncDatesForSubscription(
                        form.planId,
                        v as "trial" | "paid",
                        form.startDate,
                        form.durationDays
                      )
                    }
                  >
                    <SelectTrigger className="h-9 text-xs bg-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="trial">Trial / Demo Account ({form.trialDays} Days)</SelectItem>
                      <SelectItem value="paid">Paid Commercial Subscription</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Subscription Duration (Days) *</Label>
                  <Input
                    type="number"
                    min={1}
                    max={1095}
                    value={form.durationDays}
                    onChange={(e) => {
                      const d = Math.max(1, Number(e.target.value || 30));
                      syncDatesForSubscription(form.planId, form.accountMode, form.startDate, d);
                    }}
                    className="h-9 text-xs bg-white"
                  />
                  {fieldErrors.durationDays && (
                    <p className="text-[10px] text-rose-600">{fieldErrors.durationDays}</p>
                  )}
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Referring Partner (Optional)</Label>
                  <Select
                    value={form.partnerId}
                    onValueChange={(v) => updateField("partnerId", v)}
                  >
                    <SelectTrigger className="h-9 text-xs bg-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Direct Registration (No Partner)</SelectItem>
                      {partners.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name} ({p.id})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Subscription Start Date *</Label>
                  <Input
                    type="date"
                    value={form.startDate}
                    onChange={(e) =>
                      syncDatesForSubscription(
                        form.planId,
                        form.accountMode,
                        e.target.value,
                        form.durationDays
                      )
                    }
                    className="h-9 text-xs bg-white"
                  />
                  {fieldErrors.startDate && (
                    <p className="text-[10px] text-rose-600">{fieldErrors.startDate}</p>
                  )}
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Renewal / Expiry Date *</Label>
                  <Input
                    type="date"
                    value={form.expiryDate}
                    onChange={(e) => updateField("expiryDate", e.target.value)}
                    className="h-9 text-xs bg-white"
                  />
                  {fieldErrors.expiryDate && (
                    <p className="text-[10px] text-rose-600">{fieldErrors.expiryDate}</p>
                  )}
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <Label className="text-xs font-semibold">Admin Notes (Optional)</Label>
                  <Input
                    value={form.adminNotes}
                    onChange={(e) => updateField("adminNotes", e.target.value)}
                    placeholder="Onboarding notes, printer setup, or shop reference"
                    className="h-9 text-xs bg-white"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── STEP 4: REVIEW & CREATE ── */}
        {form.step === 4 && (
          <div className="space-y-3">
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-start gap-3">
              {activeLogoPreview && !logoImgError ? (
                <img
                  src={activeLogoPreview}
                  alt="Shop logo"
                  className="h-12 w-12 rounded-lg border border-slate-200 object-contain bg-white shrink-0"
                />
              ) : (
                <div className="h-12 w-12 rounded-lg bg-[#00A86B] text-white flex items-center justify-center shrink-0">
                  <Store className="h-5 w-5" />
                </div>
              )}
              <div className="flex-1 min-w-0 space-y-1">
                <div className="text-sm font-bold text-slate-900">{form.shopName}</div>
                <div className="text-[11px] text-slate-600">
                  Owner: <strong>{form.ownerName}</strong>
                  {form.contactPerson ? ` • Contact: ${form.contactPerson}` : ""}
                </div>
                <div className="text-[11px] text-slate-500">
                  GSTIN: <span className="font-mono">{form.gstin || "Optional / Not provided"}</span>{" "}
                  &bull; DL: <span>{form.drugLicenseNo || "N/A"}</span>
                  {form.drugLicenseValidity ? ` (Valid till ${form.drugLicenseValidity})` : ""}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 bg-white border border-slate-200 rounded-xl space-y-1">
                <div className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                  <MapPin className="h-3 w-3" /> Business Address
                </div>
                <p className="text-xs font-medium text-slate-800">{form.address}</p>
                <p className="text-[11px] text-slate-600">
                  {form.city}
                  {form.district ? `, ${form.district}` : ""}, {form.state} – {form.pincode}
                </p>
                {form.googleMapsUrl && (
                  <p className="text-[10px] text-blue-700 truncate">
                    Maps: {form.googleMapsUrl}
                  </p>
                )}
              </div>

              <div className="p-3 bg-white border border-slate-200 rounded-xl space-y-1">
                <div className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                  <KeyRound className="h-3 w-3" /> Login &amp; Subscription
                </div>
                <p className="text-[11px] text-slate-700">
                  Login Mobile: <strong className="font-mono">+91 {form.mobile.replace(/\D/g, "").slice(-10)}</strong>
                </p>
                {form.email && (
                  <p className="text-[11px] text-slate-700 truncate">
                    Email: <strong>{form.email}</strong>
                  </p>
                )}
                <p className="text-[11px] text-slate-700">
                  Edition: <strong className="text-[#00A86B]">RSP MediBill</strong> &bull;{" "}
                  <strong>{selectedPlanObj?.name || form.planId}</strong>
                </p>
                <p className="text-[11px] text-slate-500">
                  {form.accountMode === "paid" ? "Paid Account" : "Trial Account"} ({form.durationDays}{" "}
                  days) • {form.startDate} → {form.expiryDate}
                </p>
              </div>
            </div>

            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-[11px] text-emerald-900 flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#00A86B] shrink-0" />
              <span>
                Clicking <strong>Create Retailer Account</strong> provisions this pharmacy tenant,
                client record, and first-login credentials without modifying any existing shop.
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Sticky Footer Actions */}
      <div className="pt-3 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onCancel} className="text-xs">
            Cancel
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleSaveDraft}
            className="text-xs text-[#003B6F] gap-1"
          >
            <Save className="h-3.5 w-3.5" />
            Save Draft
          </Button>
        </div>

        <div className="flex items-center gap-2">
          {form.step > 1 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleBack}
              className="text-xs gap-1"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {form.step === 4 ? "Back to Edit" : "Back"}
            </Button>
          )}

          {form.step < 4 ? (
            <Button
              type="button"
              size="sm"
              onClick={handleContinue}
              disabled={checkingDupes}
              className="bg-[#003B6F] hover:bg-[#002b52] text-white text-xs gap-1 cursor-pointer"
            >
              {checkingDupes ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Validating...
                </>
              ) : (
                <>
                  Continue
                  <ArrowRight className="h-3.5 w-3.5" />
                </>
              )}
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              onClick={handleCreateRetailer}
              disabled={submitting}
              className="bg-[#00A86B] hover:bg-[#008f5a] text-white text-xs font-semibold gap-1.5 cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Creating Account...
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Create Retailer Account
                </>
              )}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
