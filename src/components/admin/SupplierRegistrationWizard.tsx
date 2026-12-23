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
  Mail,
  MapPin,
  Phone,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Truck,
  Upload,
} from "lucide-react";
import {
  type Client,
  type ReferralPartner,
  type SubscriptionPlan,
  type WorkingLocation,
  createClient,
} from "@/lib/admin-partner-supabase";
import {
  DEFAULT_ENTITLEMENTS,
  SUBSCRIPTION_TIER_PRESETS,
  getCompatiblePlans,
  type BusinessTypeId,
  type SubscriptionFeatureEntitlements,
  type SubscriptionTier,
} from "@/lib/editions-plans";
import { buildNewTenant, injectTenants, listTenants, seedNewTenantStore } from "@/lib/tenant";
import { sb_insertTenant } from "@/lib/tenant-supabase";
import { createInitialSupplierErpState, saveSupplierErpState } from "@/lib/supplier-erp-store";
import {
  checkSupplierDuplicates,
  uploadSupplierLogoToStorage,
} from "@/lib/superadmin-dashboard";
import { sb_provisionSupplierAuth } from "@/lib/supplier-auth-supabase";
import { toast } from "sonner";

export const SUPPLIER_DRAFT_STORAGE_KEY = "rsp_supplier_registration_draft_v1";

export const INDIAN_STATES_DISTRICTS: Record<string, string[]> = {
  "Andhra Pradesh": [
    "Ananthapuramu",
    "Sri Sathya Sai",
    "Chittoor",
    "Tirupati",
    "Guntur",
    "Krishna",
    "NTR",
    "Kurnool",
    "YSR Kadapa",
    "Visakhapatnam",
    "East Godavari",
  ],
  Karnataka: [
    "Bengaluru Urban",
    "Bengaluru Rural",
    "Mysuru",
    "Mangaluru (Dakshina Kannada)",
    "Hubballi-Dharwad",
    "Belagavi",
    "Ballari",
    "Tumakuru",
    "Shivamogga",
    "Kalaburagi",
  ],
  Telangana: [
    "Hyderabad",
    "Rangareddy",
    "Medchal-Malkajgiri",
    "Warangal",
    "Nizamabad",
    "Khammam",
    "Karimnagar",
  ],
  "Tamil Nadu": [
    "Chennai",
    "Coimbatore",
    "Madurai",
    "Tiruchirappalli",
    "Salem",
    "Erode",
    "Vellore",
    "Hosur (Krishnagiri)",
  ],
  Maharashtra: [
    "Mumbai City",
    "Mumbai Suburban",
    "Pune",
    "Nagpur",
    "Thane",
    "Nashik",
    "Chhatrapati Sambhajinagar",
  ],
  Kerala: ["Thiruvananthapuram", "Ernakulam", "Kozhikode", "Thrissur", "Kollam"],
  Gujarat: ["Ahmedabad", "Surat", "Vadodara", "Rajkot", "Gandhinagar"],
  Delhi: ["Central Delhi", "New Delhi", "South Delhi", "East Delhi", "West Delhi"],
  "Uttar Pradesh": ["Lucknow", "Noida (Gautam Buddha Nagar)", "Kanpur", "Varanasi", "Agra"],
  "West Bengal": ["Kolkata", "Howrah", "North 24 Parganas", "Siliguri (Darjeeling)"],
  Rajasthan: ["Jaipur", "Jodhpur", "Udaipur", "Kota"],
  "Madhya Pradesh": ["Indore", "Bhopal", "Jabalpur", "Gwalior"],
  Bihar: ["Patna", "Gaya", "Muzaffarpur"],
  Odisha: ["Khordha (Bhubaneswar)", "Cuttack", "Sambalpur"],
  Punjab: ["Ludhiana", "Amritsar", "Jalandhar", "SAS Nagar (Mohali)"],
  Haryana: ["Gurugram", "Faridabad", "Panipat"],
};

export const PIN_PREFIX_SUGGESTIONS: Record<
  string,
  { state: string; district: string; city: string }
> = {
  "560": { state: "Karnataka", district: "Bengaluru Urban", city: "Bengaluru" },
  "570": { state: "Karnataka", district: "Mysuru", city: "Mysuru" },
  "575": { state: "Karnataka", district: "Mangaluru (Dakshina Kannada)", city: "Mangaluru" },
  "515": { state: "Andhra Pradesh", district: "Sri Sathya Sai", city: "Hindupur" },
  "516": { state: "Andhra Pradesh", district: "YSR Kadapa", city: "Kadapa" },
  "517": { state: "Andhra Pradesh", district: "Tirupati", city: "Tirupati" },
  "520": { state: "Andhra Pradesh", district: "NTR", city: "Vijayawada" },
  "522": { state: "Andhra Pradesh", district: "Guntur", city: "Guntur" },
  "530": { state: "Andhra Pradesh", district: "Visakhapatnam", city: "Visakhapatnam" },
  "500": { state: "Telangana", district: "Hyderabad", city: "Hyderabad" },
  "600": { state: "Tamil Nadu", district: "Chennai", city: "Chennai" },
  "641": { state: "Tamil Nadu", district: "Coimbatore", city: "Coimbatore" },
  "400": { state: "Maharashtra", district: "Mumbai City", city: "Mumbai" },
  "411": { state: "Maharashtra", district: "Pune", city: "Pune" },
  "110": { state: "Delhi", district: "New Delhi", city: "New Delhi" },
  "380": { state: "Gujarat", district: "Ahmedabad", city: "Ahmedabad" },
  "700": { state: "West Bengal", district: "Kolkata", city: "Kolkata" },
  "302": { state: "Rajasthan", district: "Jaipur", city: "Jaipur" },
};

export interface SupplierDraftState {
  step: 1 | 2 | 3 | 4;
  companyName: string;
  ownerName: string;
  contactPerson: string;
  mobile: string;
  email: string;
  gstin: string;
  drugLicenseNo: string;
  drugLicenseValidity: string;
  companyPan: string;
  logoMode: "upload" | "url";
  logoUrlInput: string;
  addressLine1: string;
  addressLine2: string;
  state: string;
  district: string;
  city: string;
  pincode: string;
  planId: string;
  planTier: SubscriptionTier;
  accountStatus: "demo" | "active" | "suspended";
  startDate: string;
  expiryDate: string;
  trialDays: number;
  maxUsers: number;
  maxBranches: number;
  entitlements: SubscriptionFeatureEntitlements;
  partnerId: string;
  adminNotes: string;
}

const DEFAULT_DRAFT = (): SupplierDraftState => ({
  step: 1,
  companyName: "",
  ownerName: "",
  contactPerson: "",
  mobile: "",
  email: "",
  gstin: "",
  drugLicenseNo: "",
  drugLicenseValidity: "",
  companyPan: "",
  logoMode: "upload",
  logoUrlInput: "",
  addressLine1: "",
  addressLine2: "",
  state: "Andhra Pradesh",
  district: "Sri Sathya Sai",
  city: "Hindupur",
  pincode: "",
  planId: "erp_standard_monthly",
  planTier: "standard",
  accountStatus: "demo",
  startDate: new Date().toISOString().slice(0, 10),
  expiryDate: new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10),
  trialDays: 7,
  maxUsers: 10,
  maxBranches: 3,
  entitlements: { ...DEFAULT_ENTITLEMENTS },
  partnerId: "none",
  adminNotes: "",
});

export function validateSafeHttpsImageUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function validateIndianMobile(mobile: string): boolean {
  const digits = mobile.replace(/\D/g, "").slice(-10);
  return digits.length === 10 && /^[6-9]\d{9}$/.test(digits);
}

interface SupplierRegistrationWizardProps {
  existingClients?: Client[];
  partners: ReferralPartner[];
  plans: SubscriptionPlan[];
  locations: WorkingLocation[];
  onSwitchBusinessType: (nextType: BusinessTypeId) => void;
  onSuccess: (client?: Client) => void;
  onCancel: () => void;
}

export function SupplierRegistrationWizard({
  existingClients,
  partners,
  plans,
  locations,
  onSwitchBusinessType,
  onSuccess,
  onCancel,
}: SupplierRegistrationWizardProps) {
  const [form, setForm] = useState<SupplierDraftState>(() => {
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem(SUPPLIER_DRAFT_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          return { ...DEFAULT_DRAFT(), ...parsed };
        }
      } catch {
        // Ignore malformed draft
      }
    }
    return DEFAULT_DRAFT();
  });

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

  // Post-Creation Success Screen State (Zero passwords exposed!)
  const [createdResult, setCreatedResult] = useState<{
    clientId: string;
    supplierId: string;
    tenantId: string;
    companyName: string;
    ownerName: string;
    mobile: string;
    email: string;
    activationStatus: string;
    emailDispatched: boolean;
    activationUrl?: string;
    temp_password?: string;
    internal_email?: string;
    provision_notice?: string;
  } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const erpPlans = useMemo(
    () => getCompatiblePlans(plans, "rsp_medibill_erp"),
    [plans]
  );

  // Clean up object URLs on unmount/file replace
  useEffect(() => {
    return () => {
      if (logoLocalPreview && logoLocalPreview.startsWith("blob:")) {
        URL.revokeObjectURL(logoLocalPreview);
      }
    };
  }, [logoLocalPreview]);

  const updateField = <K extends keyof SupplierDraftState>(
    key: K,
    val: SupplierDraftState[K]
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
      localStorage.setItem(SUPPLIER_DRAFT_STORAGE_KEY, JSON.stringify(form));
      toast.success("Supplier registration draft saved locally.");
    } catch {
      toast.error("Could not persist draft to browser storage.");
    }
  };

  const handleClearDraft = () => {
    try {
      localStorage.removeItem(SUPPLIER_DRAFT_STORAGE_KEY);
    } catch {
      // ignore
    }
    setForm(DEFAULT_DRAFT());
    setLogoFile(null);
    setLogoLocalPreview("");
    setDuplicateErrors([]);
    setFieldErrors({});
    toast.info("Cleared saved draft.");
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
      const prefix = digits.slice(0, 3);
      const match = PIN_PREFIX_SUGGESTIONS[prefix];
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

  const handlePlanSelect = (selectedPlanId: string) => {
    const foundPlan = erpPlans.find((p) => p.id === selectedPlanId);
    const tier = ((foundPlan?.tier || "standard") as SubscriptionTier);
    const preset = SUBSCRIPTION_TIER_PRESETS[tier] || SUBSCRIPTION_TIER_PRESETS.standard;
    const startMs = Date.parse(form.startDate) || Date.now();
    const duration = foundPlan?.duration_days || preset.durationDays || 30;
    const nextExpiry = new Date(startMs + duration * 86400_000).toISOString().slice(0, 10);

    setForm((prev) => ({
      ...prev,
      planId: selectedPlanId,
      planTier: tier,
      trialDays: foundPlan?.trial_days ?? preset.trialDays,
      maxUsers: foundPlan?.max_users ?? preset.maxUsers,
      maxBranches: foundPlan?.max_branches ?? preset.maxBranches,
      expiryDate: nextExpiry,
      entitlements: {
        ...DEFAULT_ENTITLEMENTS,
        ...preset.entitlements,
        ...(foundPlan?.feature_entitlements || {}),
      },
    }));
  };

  const validateStep1 = async (): Promise<boolean> => {
    const errors: Record<string, string> = {};
    if (!form.companyName.trim()) errors.companyName = "Company Name is required.";
    if (!form.ownerName.trim()) errors.ownerName = "Business Owner Name is required.";
    if (!validateIndianMobile(form.mobile)) {
      errors.mobile = "Enter a valid 10-digit Indian mobile number starting with 6–9.";
    }
    if (!form.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      errors.email = "A valid unique Email Address is mandatory for supplier onboarding.";
    }
    if (
      form.gstin.trim() &&
      !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(
        form.gstin.trim().toUpperCase()
      )
    ) {
      errors.gstin = "Invalid 15-character GSTIN format.";
    }
    if (
      form.companyPan.trim() &&
      !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(form.companyPan.trim().toUpperCase())
    ) {
      errors.companyPan = "Invalid 10-character PAN format.";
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
        toast.error("Duplicate mobile, email, or GSTIN detected.");
        return false;
      }
    } finally {
      setCheckingDupes(false);
    }

    return true;
  };

  const validateStep2 = (): boolean => {
    const errors: Record<string, string> = {};
    if (!form.addressLine1.trim()) errors.addressLine1 = "Registered Address Line 1 is required.";
    if (!form.state.trim()) errors.state = "State is required.";
    if (!form.district.trim()) errors.district = "District is required.";
    if (!form.city.trim()) errors.city = "City is required.";
    if (!/^[1-9]\d{5}$/.test(form.pincode.trim())) {
      errors.pincode = "Enter a valid 6-digit Indian PIN Code.";
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const validateStep3 = (): boolean => {
    const errors: Record<string, string> = {};
    if (!form.startDate) errors.startDate = "Subscription start date is required.";
    if (!form.expiryDate) errors.expiryDate = "Subscription expiry date is required.";
    if (form.expiryDate < form.startDate) errors.expiryDate = "Expiry date cannot precede start date.";
    if (form.maxUsers < 1) errors.maxUsers = "Max users must be at least 1.";
    if (form.maxBranches < 1) errors.maxBranches = "Max branches must be at least 1.";
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleContinue = async () => {
    if (form.step === 1) {
      const ok = await validateStep1();
      if (ok) updateField("step", 2);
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

  const handleFinalCreate = async () => {
    if (submitLockRef.current || submitting) return;
    submitLockRef.current = true;
    setSubmitting(true);
    try {
      // 1. Final duplicate guard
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
      const supplierId = `SUP-${Date.now().toString().slice(-6)}`;

      const newTenant = buildNewTenant({
        name: form.companyName.trim(),
        type: "Medical",
        adminName: form.ownerName.trim(),
        adminPhone: cleanPhone,
      });
      newTenant.businessTypeId = "supplier_distributor";
      newTenant.productEditionId = "rsp_medibill_erp";
      newTenant.planId = form.planId;
      newTenant.subscriptionStatus = form.accountStatus === "active" ? "active" : "trial";
      newTenant.subscriptionExpiresAt = new Date(form.expiryDate).toISOString();
      newTenant.companyId = supplierId;

      const tenantId = newTenant.id;

      // 2. Upload logo to storage if file selected
      let resolvedLogoUrl = form.logoMode === "url" ? form.logoUrlInput.trim() : "";
      if (form.logoMode === "upload" && logoFile) {
        const uploaded = await uploadSupplierLogoToStorage(logoFile, tenantId);
        if (uploaded.error) {
          toast.warning(uploaded.error);
        } else {
          resolvedLogoUrl = uploaded.publicUrl;
        }
      }

      // 3. Persist tenant cleanly (without any password)
      try {
        await sb_insertTenant(newTenant);
      } catch {
        // Offline / local fallback still initializes tenant
      }
      seedNewTenantStore(newTenant);
      injectTenants([...listTenants(), newTenant]);

      const fullAddress = [form.addressLine1.trim(), form.addressLine2.trim()]
        .filter(Boolean)
        .join(", ");

      const erpState = createInitialSupplierErpState({
        companyId: supplierId,
        tenantId,
        companyName: form.companyName.trim(),
        ownerName: form.ownerName.trim(),
        mobile: cleanPhone,
        email: form.email.trim(),
        gstin: form.gstin.trim().toUpperCase(),
        drugLicenseNo: form.drugLicenseNo.trim(),
        address: fullAddress,
        state: form.state.trim(),
        district: form.district.trim(),
        city: form.city.trim(),
        pincode: form.pincode.trim(),
      });
      saveSupplierErpState(erpState);

      // 4. Create Client record in Super Admin directory
      const createdClient = await createClient(
        {
          tenant_id: tenantId,
          shop_name: form.companyName.trim(),
          owner_name: form.ownerName.trim(),
          contact_person: form.contactPerson.trim() || undefined,
          phone: cleanPhone,
          email: form.email.trim(),
          address: fullAddress,
          city: form.city.trim(),
          district: form.district.trim(),
          state: form.state.trim(),
          pincode: form.pincode.trim(),
          business_type: "supplier_distributor",
          business_type_id: "supplier_distributor",
          product_edition_id: "rsp_medibill_erp",
          gst_no: form.gstin.trim().toUpperCase() || undefined,
          drug_license_no: form.drugLicenseNo.trim() || undefined,
          company_pan: form.companyPan.trim().toUpperCase() || undefined,
          logo_url: resolvedLogoUrl || undefined,
          partner_id: form.partnerId !== "none" ? form.partnerId : undefined,
          plan_id: form.planId,
          subscription_start_date: form.startDate,
          subscription_expiry_date: form.expiryDate,
          trial_days: form.accountStatus === "active" ? 0 : form.trialDays,
          renewal_status: form.accountStatus === "active" ? "auto_renew" : "trial",
          admin_notes: form.adminNotes.trim() || undefined,
        },
        "admin",
        "Main Admin"
      );

      // 5. Provision dedicated Supplier Auth user with cryptographic temporary password & must_change_password = true
      const provRes = await sb_provisionSupplierAuth({
        client_id: createdClient.id,
        tenant_id: tenantId,
        company_name: form.companyName.trim(),
        admin_name: form.ownerName.trim(),
        email: form.email.trim(),
        phone: cleanPhone,
        company_id: supplierId,
      });

      let provTempPass: string | undefined;
      let resolvedSupplierId = supplierId;
      let provEmail = `supplier.${tenantId.toLowerCase()}@internal.rspmedibill.com`;
      let provNotice: string | undefined;
      if (!provRes.success) {
        provNotice = provRes.error || "Account created, but temporary password provisioning requires Edge Function deployment.";
        toast.warning(provNotice);
      } else if (provRes.credentials) {
        provTempPass = provRes.credentials.temp_password;
        provEmail = provRes.credentials.internal_email || provEmail;
        resolvedSupplierId = provRes.credentials.company_id || supplierId;
      }

      try {
        localStorage.removeItem(SUPPLIER_DRAFT_STORAGE_KEY);
      } catch {
        // ignore
      }

      setCreatedResult({
        clientId: createdClient.id,
        supplierId: resolvedSupplierId,
        tenantId,
        companyName: form.companyName.trim(),
        ownerName: form.ownerName.trim(),
        mobile: cleanPhone,
        email: form.email.trim(),
        activationStatus: "Pending First Login",
        emailDispatched: false,
        temp_password: provTempPass,
        internal_email: provEmail,
        provision_notice: provNotice,
      });

      toast.success(`Supplier ERP ${createdClient.id} created! Share temporary credentials with the owner.`);
      onSuccess(createdClient);
    } catch (e: any) {
      toast.error(`Failed to create supplier account: ${e.message}`);
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  // Active logo preview URL
  const activeLogoPreview =
    form.logoMode === "upload" ? logoLocalPreview : form.logoUrlInput.trim();

  // ── SUCCESS SUMMARY VIEW (Post-Creation) ──
  if (createdResult) {
    return (
      <div className="space-y-4 py-2 text-xs">
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex items-start gap-3">
          <CheckCircle2 className="h-6 w-6 text-[#00A86B] shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Supplier ERP Account Created Successfully
            </h3>
            <p className="text-[11px] text-slate-600 mt-0.5">
              Zero default passwords were created. The supplier owner sets their own strong
              password during self-service activation.
            </p>
          </div>
        </div>

        <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
          <div className="flex justify-between">
            <span className="text-slate-500">Client ID</span>
            <span className="font-mono font-bold text-slate-900">{createdResult.clientId}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Supplier / Company ID</span>
            <span className="font-mono font-bold text-[#003B6F]">{createdResult.supplierId}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Tenant ID</span>
            <span className="font-mono font-bold text-slate-800">{createdResult.tenantId}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Login Mobile Identifier</span>
            <span className="font-mono font-bold text-slate-900">{createdResult.mobile}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Invitation Email</span>
            <span className="font-medium text-slate-800">{createdResult.email}</span>
          </div>
          <div className="flex justify-between items-center pt-1 border-t border-slate-200">
            <span className="text-slate-500">Activation Status</span>
            <Badge className="bg-amber-100 text-amber-800 border-0 text-[10px] font-bold">
              {createdResult.activationStatus}
            </Badge>
          </div>
        </div>

        {createdResult.temp_password && (
          <div className="p-3.5 bg-slate-900 text-white rounded-xl space-y-2">
            <div className="text-[10px] text-amber-400 uppercase tracking-wider font-bold">
              One-Time Temporary Password (Owner must change on first login)
            </div>
            <div className="bg-black/60 border border-slate-700 rounded-md p-2.5 text-emerald-400 font-mono text-sm tracking-wide select-all break-all">
              {createdResult.temp_password}
            </div>
            <Button
              type="button"
              size="sm"
              className="h-7 text-xs bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
              onClick={() => {
                navigator.clipboard.writeText(
                  `Company: ${createdResult.companyName}\nMobile: ${createdResult.mobile}\nTemporary Password: ${createdResult.temp_password}`
                );
                setCopiedLink(true);
                toast.success("Temporary credentials copied!");
                setTimeout(() => setCopiedLink(false), 2500);
              }}
            >
              {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedLink ? "Credentials Copied" : "Copy Credentials"}
            </Button>
          </div>
        )}

        {createdResult.provision_notice && (
          <div className="p-3 bg-rose-50 border border-rose-200 text-rose-900 rounded-lg text-[11px] space-y-2">
            <div>
              <strong>Auth Provisioning Notice:</strong> {createdResult.provision_notice}
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-xs bg-white border-rose-300 text-rose-800 hover:bg-rose-100"
              onClick={async () => {
                const retryRes = await sb_provisionSupplierAuth({
                  client_id: createdResult.clientId,
                  tenant_id: createdResult.tenantId,
                  company_name: createdResult.companyName,
                  admin_name: createdResult.ownerName,
                  email: createdResult.email,
                  phone: createdResult.mobile,
                  company_id: createdResult.supplierId,
                });
                if (!retryRes.success) {
                  toast.error(retryRes.error || "Retry provisioning failed.");
                  setCreatedResult((prev) =>
                    prev ? { ...prev, provision_notice: retryRes.error || "Retry failed." } : prev
                  );
                } else if (retryRes.credentials) {
                  toast.success("Supabase Auth user & temporary password provisioned!");
                  setCreatedResult((prev) =>
                    prev
                      ? {
                          ...prev,
                          temp_password: retryRes.credentials!.temp_password,
                          internal_email: retryRes.credentials!.internal_email,
                          provision_notice: undefined,
                        }
                      : prev
                  );
                }
              }}
            >
              Retry Auth Provisioning
            </Button>
          </div>
        )}

        <div className="flex justify-end pt-2">
          <Button
            type="button"
            onClick={onCancel}
            className="bg-[#003B6F] hover:bg-[#002b52] text-white text-xs h-9"
          >
            Done &amp; Close
          </Button>
        </div>
      </div>
    );
  }

  const stepsMeta = [
    { num: 1, title: "Company Info" },
    { num: 2, title: "Business Address" },
    { num: 3, title: "Login & Plan" },
    { num: 4, title: "Review & Create" },
  ] as const;

  return (
    <div className="flex flex-col max-h-[78vh]">
      {/* Business Type Switcher Header + 4-Step Indicator */}
      <div className="pb-3 border-b border-slate-200 space-y-3 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-3 py-2 rounded-lg border border-slate-200">
          <div className="flex items-center gap-2 text-xs">
            <Truck className="h-4 w-4 text-[#003B6F]" />
            <span className="font-bold text-slate-800">Supplier / Distributor ERP</span>
            <Badge className="bg-[#003B6F] text-white text-[9px]">RSP MediBill ERP</Badge>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onSwitchBusinessType("retailer")}
              className="text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
            >
              Switch to Retailer Form
            </button>
            <span className="text-slate-300">|</span>
            <button
              type="button"
              onClick={handleClearDraft}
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

      {/* Scrollable Step Body */}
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

        {/* ── STEP 1: COMPANY INFORMATION ── */}
        {form.step === 1 && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Company Name *</Label>
                <Input
                  value={form.companyName}
                  onChange={(e) => updateField("companyName", e.target.value)}
                  placeholder="e.g. Sri Venkateswara Pharma Distributors"
                  className="h-9 text-xs"
                />
                {fieldErrors.companyName && (
                  <p className="text-[10px] text-rose-600">{fieldErrors.companyName}</p>
                )}
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Business Owner Name *</Label>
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
                <Label className="text-xs font-semibold">Email Address *</Label>
                <Input
                  type="email"
                  value={form.email}
                  onChange={(e) => updateField("email", e.target.value)}
                  placeholder="accounts@company.com (Mandatory)"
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
                  placeholder="Dispatch / Billing Manager"
                  className="h-9 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">GSTIN</Label>
                <Input
                  value={form.gstin}
                  onChange={(e) => updateField("gstin", e.target.value.toUpperCase())}
                  placeholder="29ABCDE1234F1Z5"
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
                  placeholder="e.g. KA-BLR-20B/21B-12345"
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

              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs font-semibold">Company PAN</Label>
                <Input
                  value={form.companyPan}
                  onChange={(e) => updateField("companyPan", e.target.value.toUpperCase())}
                  placeholder="ABCDE1234F"
                  maxLength={10}
                  className="h-9 text-xs font-mono sm:w-1/2"
                />
                {fieldErrors.companyPan && (
                  <p className="text-[10px] text-rose-600">{fieldErrors.companyPan}</p>
                )}
              </div>
            </div>

            {/* Company Logo Section (Upload Image vs HTTPS URL) */}
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <ImagePlus className="h-4 w-4 text-[#00A86B]" />
                  Company Logo (Optional)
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
                      alt="Company logo preview"
                      className="h-full w-full object-contain"
                      onError={() => setLogoImgError(true)}
                    />
                  ) : (
                    <Building2 className="h-6 w-6 text-slate-300" />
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
                          placeholder="https://cdn.example.com/supplier-logo.png"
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
                <Label className="text-xs font-semibold">Registered Address Line 1 *</Label>
                <Input
                  value={form.addressLine1}
                  onChange={(e) => updateField("addressLine1", e.target.value)}
                  placeholder="Door No, Building / Complex, Main Road"
                  className="h-9 text-xs"
                />
                {fieldErrors.addressLine1 && (
                  <p className="text-[10px] text-rose-600">{fieldErrors.addressLine1}</p>
                )}
              </div>

              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs font-semibold">Address Line 2 (Optional)</Label>
                <Input
                  value={form.addressLine2}
                  onChange={(e) => updateField("addressLine2", e.target.value)}
                  placeholder="Industrial Area, Pharma Market, Landmark"
                  className="h-9 text-xs"
                />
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

              {/* Searchable State */}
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

              {/* Searchable District with manual input fallback */}
              <div className="space-y-1">
                <Label className="text-xs font-semibold">District *</Label>
                <Select value={form.district} onValueChange={(v) => updateField("district", v)}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Select or edit district" />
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
                    {districtOptions.map((dist) => (
                      <SelectItem key={dist} value={dist} className="text-xs">
                        {dist}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  value={form.district}
                  onChange={(e) => updateField("district", e.target.value)}
                  placeholder="Or type exact district manually"
                  className="h-8 text-[11px] mt-1"
                />
                {fieldErrors.district && (
                  <p className="text-[10px] text-rose-600">{fieldErrors.district}</p>
                )}
              </div>

              {/* Searchable City with manual input fallback */}
              <div className="space-y-1">
                <Label className="text-xs font-semibold">City / Town *</Label>
                <Select value={form.city} onValueChange={(v) => updateField("city", v)}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Select or edit city" />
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
                  placeholder="Or enter exact city name"
                  className="h-8 text-[11px] mt-1"
                />
                {fieldErrors.city && (
                  <p className="text-[10px] text-rose-600">{fieldErrors.city}</p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ── STEP 3: LOGIN & SUBSCRIPTION (ZERO PASSWORDS!) ── */}
        {form.step === 3 && (
          <div className="space-y-4">
            {/* Passwordless Login Info Card */}
            <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[#003B6F] flex items-center gap-1.5 text-xs">
                  <ShieldCheck className="h-4 w-4 text-[#00A86B]" />
                  Passwordless Activation &amp; Mobile Login
                </span>
                <Badge className="bg-emerald-100 text-emerald-800 border-0 text-[9px] font-bold">
                  Zero Default Passwords
                </Badge>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-700 pt-1">
                <div className="bg-white rounded-lg p-2 border border-blue-100 flex items-center gap-2">
                  <Phone className="h-3.5 w-3.5 text-[#003B6F] shrink-0" />
                  <div>
                    <div className="text-[10px] text-slate-400">Login Identifier</div>
                    <div className="font-mono font-bold text-slate-900">
                      +91 {form.mobile.replace(/\D/g, "").slice(-10)}
                    </div>
                  </div>
                </div>
                <div className="bg-white rounded-lg p-2 border border-blue-100 flex items-center gap-2">
                  <Mail className="h-3.5 w-3.5 text-[#00A86B] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[10px] text-slate-400">Owner Email Address</div>
                    <div className="font-medium text-slate-900 truncate">{form.email}</div>
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-slate-600">
                The owner signs in with this mobile number and a one-time temporary password.
                The password is shown to the authorized Super Admin after account creation and
                must be changed on first login.
              </p>
            </div>

            {/* Software Edition + Plan Selection */}
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-800">Software Edition &amp; Plan</span>
                <div className="flex items-center gap-1.5">
                  <Badge className="bg-[#003B6F] text-white text-[10px]">RSP MediBill ERP</Badge>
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
                  <Select value={form.planId} onValueChange={handlePlanSelect}>
                    <SelectTrigger className="h-9 text-xs bg-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {erpPlans.map((p) => (
                        <SelectItem key={p.id} value={p.id} className="text-xs">
                          {p.name} ({p.price === 0 ? "Free" : `₹${p.price}/${p.billing_cycle}`})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Initial Account Status *</Label>
                  <Select
                    value={form.accountStatus}
                    onValueChange={(v) =>
                      updateField("accountStatus", v as SupplierDraftState["accountStatus"])
                    }
                  >
                    <SelectTrigger className="h-9 text-xs bg-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="demo">Demo / Trial</SelectItem>
                      <SelectItem value="active">Active Commercial</SelectItem>
                      <SelectItem value="suspended">Suspended (Pending Review)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Subscription Start Date *</Label>
                  <Input
                    type="date"
                    value={form.startDate}
                    onChange={(e) => updateField("startDate", e.target.value)}
                    className="h-9 text-xs bg-white"
                  />
                  {fieldErrors.startDate && (
                    <p className="text-[10px] text-rose-600">{fieldErrors.startDate}</p>
                  )}
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Expiry Date *</Label>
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

                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Trial Days</Label>
                  <Input
                    type="number"
                    min={0}
                    max={90}
                    value={form.trialDays}
                    onChange={(e) => updateField("trialDays", Number(e.target.value || 0))}
                    className="h-9 text-xs bg-white"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">Max Users *</Label>
                    <Input
                      type="number"
                      min={1}
                      value={form.maxUsers}
                      onChange={(e) => updateField("maxUsers", Number(e.target.value || 1))}
                      className="h-9 text-xs bg-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">Max Branches *</Label>
                    <Input
                      type="number"
                      min={1}
                      value={form.maxBranches}
                      onChange={(e) => updateField("maxBranches", Number(e.target.value || 1))}
                      className="h-9 text-xs bg-white"
                    />
                  </div>
                </div>
              </div>

              {/* Feature Entitlements */}
              <div className="space-y-1.5 pt-1">
                <Label className="text-xs font-semibold">Feature Entitlements</Label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {(
                    [
                      ["multiBranch", "Multi-Branch"],
                      ["gstReports", "GST Reports"],
                      ["advancedReports", "Advanced Analytics"],
                      ["interBranchTransfer", "Branch Transfers"],
                      ["bulkExcelExport", "Bulk Excel Export"],
                      ["auditLogs", "Audit Logs"],
                      ["customBranding", "Custom Branding"],
                    ] as const
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      className="flex items-center gap-2 bg-white px-2.5 py-1.5 rounded border border-slate-200 text-[11px] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={form.entitlements[key]}
                        onChange={(e) =>
                          updateField("entitlements", {
                            ...form.entitlements,
                            [key]: e.target.checked,
                          })
                        }
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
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
                    <SelectItem value="none">Direct (No Referral Partner)</SelectItem>
                    {partners.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name} ({p.id})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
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
                  alt="Logo"
                  className="h-12 w-12 rounded-lg border border-slate-200 object-contain bg-white shrink-0"
                />
              ) : (
                <div className="h-12 w-12 rounded-lg bg-[#003B6F] text-white flex items-center justify-center shrink-0">
                  <Building2 className="h-5 w-5" />
                </div>
              )}
              <div className="flex-1 min-w-0 space-y-1">
                <div className="text-sm font-bold text-slate-900">{form.companyName}</div>
                <div className="text-[11px] text-slate-600">
                  Owner: <strong>{form.ownerName}</strong>
                  {form.contactPerson ? ` • Contact: ${form.contactPerson}` : ""}
                </div>
                <div className="text-[11px] text-slate-500">
                  GSTIN: <span className="font-mono">{form.gstin || "N/A"}</span> &bull; DL:{" "}
                  <span>{form.drugLicenseNo || "N/A"}</span>
                  {form.drugLicenseValidity ? ` (Valid till ${form.drugLicenseValidity})` : ""}
                  {form.companyPan ? ` • PAN: ${form.companyPan}` : ""}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 bg-white border border-slate-200 rounded-xl space-y-1">
                <div className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                  <MapPin className="h-3 w-3" /> Business Address
                </div>
                <p className="text-xs font-medium text-slate-800">{form.addressLine1}</p>
                {form.addressLine2 && (
                  <p className="text-[11px] text-slate-600">{form.addressLine2}</p>
                )}
                <p className="text-[11px] text-slate-600">
                  {form.city}, {form.district}, {form.state} – {form.pincode}
                </p>
              </div>

              <div className="p-3 bg-white border border-slate-200 rounded-xl space-y-1">
                <div className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                  <KeyRound className="h-3 w-3" /> Access &amp; Subscription
                </div>
                <p className="text-[11px] text-slate-700">
                  Login Mobile: <strong className="font-mono">+91 {form.mobile.replace(/\D/g, "").slice(-10)}</strong>
                </p>
                <p className="text-[11px] text-slate-700 truncate">
                  Email: <strong>{form.email}</strong>
                </p>
                <p className="text-[11px] text-slate-700">
                  Edition: <strong className="text-[#003B6F]">RSP MediBill ERP</strong> &bull; Plan:{" "}
                  <strong>{form.planId.replace(/_/g, " ")}</strong>
                </p>
                <p className="text-[11px] text-slate-500">
                  {form.startDate} → {form.expiryDate} ({form.maxUsers} users / {form.maxBranches}{" "}
                  branches)
                </p>
              </div>
            </div>

            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-[11px] text-emerald-900 flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#00A86B] shrink-0" />
              <span>
                Clicking <strong>Create Supplier Account</strong> will register the existing
                Supplier client and prepare first-login credentials for the authorized Super Admin.
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Sticky Wizard Footer */}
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
              onClick={handleFinalCreate}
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
                  Create Supplier Account
                </>
              )}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
