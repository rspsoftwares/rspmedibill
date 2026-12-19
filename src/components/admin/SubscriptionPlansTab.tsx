import React, { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tag,
  Plus,
  Edit2,
  CheckCircle2,
  XCircle,
  Search,
  Sparkles,
  ShieldCheck,
  TrendingUp,
  Percent,
  Calendar,
  Layers,
  ArrowUpDown,
  AlertCircle,
} from "lucide-react";
import {
  type SubscriptionPlan,
  createSubscriptionPlan,
  updateSubscriptionPlan,
  toggleSubscriptionPlanStatus,
} from "@/lib/admin-partner-supabase";
import {
  SUBSCRIPTION_TIER_PRESETS,
  DEFAULT_ENTITLEMENTS,
  type SubscriptionTier,
  type SubscriptionFeatureEntitlements,
} from "@/lib/editions-plans";
import { toast } from "sonner";

interface SubscriptionPlansTabProps {
  plans: SubscriptionPlan[];
  onRefresh: () => void;
}

export function SubscriptionPlansTab({ plans, onRefresh }: SubscriptionPlansTabProps) {
  // Search & Filters
  const [search, setSearch] = useState("");
  const [cycleFilter, setCycleFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  // Modals state
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<SubscriptionPlan | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Form state for Create / Edit
  const [planId, setPlanId] = useState("");
  const [name, setName] = useState("");
  const [tier, setTier] = useState<SubscriptionTier>("standard");
  const [productEditionId, setProductEditionId] = useState<string>("all");
  const [price, setPrice] = useState<number | "">("");
  const [originalPrice, setOriginalPrice] = useState<number | "">("");
  const [discountPercent, setDiscountPercent] = useState<number | "">("");
  const [billingCycle, setBillingCycle] = useState<"monthly" | "yearly" | "custom">("monthly");
  const [durationDays, setDurationDays] = useState<number | "">(30);
  const [durationText, setDurationText] = useState("30 Days");
  const [maxUsers, setMaxUsers] = useState<number | "">(10);
  const [maxBranches, setMaxBranches] = useState<number | "">(2);
  const [trialDays, setTrialDays] = useState<number | "">(7);
  const [storageLimitMb, setStorageLimitMb] = useState<number | "">(2048);
  const [entitlements, setEntitlements] = useState<SubscriptionFeatureEntitlements>({ ...DEFAULT_ENTITLEMENTS });
  const [defaultPartnerBonus, setDefaultPartnerBonus] = useState<number | "">(1000);
  const [description, setDescription] = useState("");
  const [isActive, setIsActive] = useState(true);

  // Stats calculation
  const totalPlans = plans.length;
  const activePlansCount = plans.filter((p) => p.active).length;
  const inactivePlansCount = plans.filter((p) => !p.active).length;
  const maxBonus = plans.length > 0 ? Math.max(...plans.map((p) => p.default_partner_bonus || 0)) : 0;

  // Filtered plans
  const filteredPlans = plans.filter((p) => {
    const matchesSearch =
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.id.toLowerCase().includes(search.toLowerCase()) ||
      (p.description && p.description.toLowerCase().includes(search.toLowerCase()));

    const matchesCycle = cycleFilter === "all" || p.billing_cycle === cycleFilter;
    const matchesStatus =
      statusFilter === "all" ||
      (statusFilter === "active" && p.active) ||
      (statusFilter === "inactive" && !p.active);

    return matchesSearch && matchesCycle && matchesStatus;
  });

  const applyTierPreset = (nextTier: SubscriptionTier) => {
    setTier(nextTier);
    const preset = SUBSCRIPTION_TIER_PRESETS[nextTier];
    setPrice(preset.defaultPrice);
    setBillingCycle(preset.billingCycle);
    setDurationDays(preset.durationDays);
    setDurationText(`${preset.durationDays} Days`);
    setMaxUsers(preset.maxUsers);
    setMaxBranches(preset.maxBranches);
    setTrialDays(preset.trialDays);
    setStorageLimitMb(preset.storageLimitMb);
    setDefaultPartnerBonus(preset.defaultPartnerBonus);
    setEntitlements({ ...preset.entitlements });
    if (!description) setDescription(preset.description);
  };

  // Open Create Modal
  const handleOpenCreateModal = () => {
    setPlanId("");
    setName("");
    setTier("standard");
    setProductEditionId("all");
    setPrice(999);
    setOriginalPrice("");
    setDiscountPercent("");
    setBillingCycle("monthly");
    setDurationDays(30);
    setDurationText("30 Days");
    setMaxUsers(10);
    setMaxBranches(2);
    setTrialDays(7);
    setStorageLimitMb(2048);
    setEntitlements({ ...DEFAULT_ENTITLEMENTS });
    setDefaultPartnerBonus(1000);
    setDescription("");
    setIsActive(true);
    setCreateModalOpen(true);
  };

  // Auto-generate ID and sync duration from billing cycle
  const handleBillingCycleChange = (val: "monthly" | "yearly" | "custom") => {
    setBillingCycle(val);
    if (val === "monthly") {
      setDurationDays(30);
      setDurationText("30 Days (1 Month)");
    } else if (val === "yearly") {
      setDurationDays(365);
      setDurationText("365 Days (1 Year)");
    } else {
      setDurationDays(90);
      setDurationText("90 Days (Quarterly)");
    }
  };

  // Auto-calculate discount when price or originalPrice changes
  const handlePriceChange = (newPrice: number | "") => {
    setPrice(newPrice);
    if (typeof newPrice === "number" && typeof originalPrice === "number" && originalPrice > newPrice) {
      const disc = Math.round(((originalPrice - newPrice) / originalPrice) * 100);
      setDiscountPercent(disc);
    }
  };

  const handleOriginalPriceChange = (newOrig: number | "") => {
    setOriginalPrice(newOrig);
    if (typeof price === "number" && typeof newOrig === "number" && newOrig > price) {
      const disc = Math.round(((newOrig - price) / newOrig) * 100);
      setDiscountPercent(disc);
    }
  };

  const handleDiscountPercentChange = (newDisc: number | "") => {
    setDiscountPercent(newDisc);
    if (typeof newDisc === "number" && typeof originalPrice === "number" && originalPrice > 0) {
      const calculatedSelling = Math.max(0, Math.round(originalPrice * (1 - newDisc / 100)));
      setPrice(calculatedSelling);
    }
  };

  // Open Edit Modal
  const handleOpenEditModal = (p: SubscriptionPlan) => {
    setSelectedPlan(p);
    setPlanId(p.id);
    setName(p.name);
    setTier((p.tier as SubscriptionTier) || "standard");
    setProductEditionId(p.product_edition_id || "all");
    setPrice(p.price);
    setOriginalPrice(p.original_price ?? "");
    setDiscountPercent(p.discount_percent ?? "");
    setBillingCycle(p.billing_cycle || "monthly");
    setDurationDays(p.duration_days ?? (p.billing_cycle === "yearly" ? 365 : 30));
    setDurationText(p.duration_text || (p.billing_cycle === "yearly" ? "365 Days" : "30 Days"));
    setMaxUsers(p.max_users ?? 10);
    setMaxBranches(p.max_branches ?? 2);
    setTrialDays(p.trial_days ?? 7);
    setStorageLimitMb(p.storage_limit_mb ?? 2048);
    setEntitlements({ ...DEFAULT_ENTITLEMENTS, ...(p.feature_entitlements || {}) });
    setDefaultPartnerBonus(p.default_partner_bonus);
    setDescription(p.description || "");
    setIsActive(p.active);
    setEditModalOpen(true);
  };

  // Validate form inputs
  const validateForm = (isEdit: boolean): string | null => {
    if (!name.trim()) return "Plan Name is required.";
    if (!isEdit && !planId.trim()) return "Plan ID is required.";
    if (!isEdit && !/^[a-z0-9_]+$/.test(planId.trim())) {
      return "Plan ID must contain only lowercase letters, numbers, and underscores (e.g. quarterly_pro).";
    }
    if (!isEdit && plans.some((p) => p.id === planId.trim())) {
      return `Plan with ID "${planId.trim()}" already exists. Please choose a unique ID.`;
    }
    if (typeof price !== "number" || price < 0) return "Price cannot be negative.";
    if (typeof defaultPartnerBonus !== "number" || defaultPartnerBonus < 0) {
      return "Partner Referral Commission cannot be negative.";
    }
    if (typeof originalPrice === "number" && originalPrice > 0 && originalPrice < price) {
      return "Original Price cannot be less than the selling Price.";
    }
    if (typeof durationDays !== "number" || durationDays <= 0) {
      return "Duration must be at least 1 day.";
    }
    return null;
  };

  // Submit Create Plan
  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errorMsg = validateForm(false);
    if (errorMsg) return toast.error(errorMsg);

    setSubmitting(true);
    try {
      await createSubscriptionPlan({
        id: planId.trim(),
        name: name.trim(),
        tier,
        product_edition_id:
          productEditionId === "all"
            ? null
            : (productEditionId as "rsp_medibill" | "rsp_medibill_erp"),
        price: Number(price),
        original_price: originalPrice !== "" ? Number(originalPrice) : undefined,
        discount_percent: discountPercent !== "" ? Number(discountPercent) : undefined,
        billing_cycle: billingCycle,
        duration_days: Number(durationDays),
        duration_text: durationText.trim() || `${durationDays} Days`,
        max_users: Number(maxUsers) || 5,
        max_branches: Number(maxBranches) || 1,
        trial_days: Number(trialDays) || 0,
        storage_limit_mb: Number(storageLimitMb) || 1024,
        feature_entitlements: entitlements,
        default_partner_bonus: Number(defaultPartnerBonus),
        description: description.trim() || undefined,
        active: isActive,
      });

      toast.success(`Subscription Plan "${name}" created successfully!`);
      setCreateModalOpen(false);
      onRefresh();
    } catch (err: any) {
      toast.error(`Failed to create plan: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  // Submit Edit Plan
  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlan) return;
    const errorMsg = validateForm(true);
    if (errorMsg) return toast.error(errorMsg);

    setSubmitting(true);
    try {
      await updateSubscriptionPlan(selectedPlan.id, {
        name: name.trim(),
        tier,
        product_edition_id:
          productEditionId === "all"
            ? null
            : (productEditionId as "rsp_medibill" | "rsp_medibill_erp"),
        price: Number(price),
        original_price: originalPrice !== "" ? Number(originalPrice) : undefined,
        discount_percent: discountPercent !== "" ? Number(discountPercent) : undefined,
        billing_cycle: billingCycle,
        duration_days: Number(durationDays),
        duration_text: durationText.trim() || `${durationDays} Days`,
        max_users: Number(maxUsers) || 5,
        max_branches: Number(maxBranches) || 1,
        trial_days: Number(trialDays) || 0,
        storage_limit_mb: Number(storageLimitMb) || 1024,
        feature_entitlements: entitlements,
        default_partner_bonus: Number(defaultPartnerBonus),
        description: description.trim() || undefined,
        active: isActive,
      });

      toast.success(`Subscription Plan "${name}" updated successfully!`);
      setEditModalOpen(false);
      onRefresh();
    } catch (err: any) {
      toast.error(`Failed to update plan: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  // Toggle active status
  const handleToggleStatus = async (plan: SubscriptionPlan) => {
    const newStatus = !plan.active;
    try {
      await toggleSubscriptionPlanStatus(plan.id, newStatus);
      toast.success(`Plan "${plan.name}" is now ${newStatus ? "Active" : "Deactivated"}.`);
      onRefresh();
    } catch (err: any) {
      toast.error(`Failed to change plan status: ${err.message}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* ── TOP HEADER & ACTIONS ─────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <Tag className="h-5 w-5 text-[#00A86B]" />
            Subscription Plan Management
          </h2>
          <p className="text-xs text-slate-500">
            Configure customer billing tiers, pricing models, promotional discounts, and partner referral incentives.
          </p>
        </div>

        <Button
          onClick={handleOpenCreateModal}
          className="bg-[#00A86B] hover:bg-[#00925d] text-white text-xs font-semibold shadow-xs"
        >
          <Plus className="h-4 w-4 mr-1.5" /> Create New Plan
        </Button>
      </div>

      {/* ── METRICS OVERVIEW ──────────────────────────────────────────────── */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card className="border-slate-200 shadow-2xs">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Total Plans</p>
              <h3 className="text-2xl font-black text-slate-900 mt-0.5">{totalPlans}</h3>
            </div>
            <div className="h-10 w-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-600">
              <Layers className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-slate-200 shadow-2xs">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Active Plans</p>
              <h3 className="text-2xl font-black text-emerald-600 mt-0.5">{activePlansCount}</h3>
            </div>
            <div className="h-10 w-10 rounded-full bg-emerald-50 flex items-center justify-center text-emerald-600">
              <CheckCircle2 className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-slate-200 shadow-2xs">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Deactivated</p>
              <h3 className="text-2xl font-black text-slate-400 mt-0.5">{inactivePlansCount}</h3>
            </div>
            <div className="h-10 w-10 rounded-full bg-rose-50 flex items-center justify-center text-rose-500">
              <XCircle className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-slate-200 shadow-2xs">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Top Referral Bonus</p>
              <h3 className="text-2xl font-black text-[#003B6F] mt-0.5">₹{maxBonus.toLocaleString()}</h3>
            </div>
            <div className="h-10 w-10 rounded-full bg-blue-50 flex items-center justify-center text-[#003B6F]">
              <Sparkles className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* ── SEARCH & FILTER CONTROLS ─────────────────────────────────────── */}
      <Card className="border-slate-200 shadow-2xs">
        <CardContent className="p-3.5 flex flex-col md:flex-row items-center gap-3">
          <div className="relative flex-1 w-full">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Search plans by name, plan ID, or features..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 text-xs h-9"
            />
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto">
            <Select value={cycleFilter} onValueChange={setCycleFilter}>
              <SelectTrigger className="text-xs h-9 w-[140px]">
                <SelectValue placeholder="Billing Cycle" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Cycles</SelectItem>
                <SelectItem value="monthly">Monthly</SelectItem>
                <SelectItem value="yearly">Yearly</SelectItem>
                <SelectItem value="custom">Custom Duration</SelectItem>
              </SelectContent>
            </Select>

            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="text-xs h-9 w-[130px]">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="active">Active Only</SelectItem>
                <SelectItem value="inactive">Inactive Only</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* ── PLANS GRID / DIRECTORY ───────────────────────────────────────── */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {filteredPlans.length === 0 ? (
          <div className="col-span-full py-12 text-center text-slate-500 bg-slate-50/50 rounded-xl border border-dashed border-slate-200">
            <Tag className="h-10 w-10 mx-auto text-slate-400 mb-2 stroke-1" />
            <div className="text-sm font-semibold text-slate-700">No subscription plans match your filter</div>
            <p className="text-xs text-slate-400 mt-1">Adjust filters or create a new plan.</p>
          </div>
        ) : (
          filteredPlans.map((plan) => (
            <Card
              key={plan.id}
              className={`border transition-all flex flex-col justify-between ${plan.active ? "border-slate-200 hover:border-slate-300 shadow-xs" : "border-slate-200 bg-slate-50/60 opacity-80"
                }`}
            >
              <CardHeader className="pb-3 border-b border-slate-100">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h4 className="font-bold text-slate-900 text-sm">{plan.name}</h4>
                      {plan.active ? (
                        <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-300 text-[9px] font-semibold">
                          Active
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="bg-slate-100 text-slate-500 border-slate-300 text-[9px]">
                          Deactivated
                        </Badge>
                      )}
                    </div>
                    <div className="font-mono text-[10px] text-slate-400 mt-0.5">ID: {plan.id}</div>
                  </div>

                  <Badge className="bg-slate-100 text-slate-700 text-[9px] uppercase font-bold tracking-wider">
                    {plan.duration_text || plan.billing_cycle}
                  </Badge>
                </div>
              </CardHeader>

              <CardContent className="p-4 space-y-4 flex-1 flex flex-col justify-between">
                <div>
                  {/* Pricing Display */}
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-black text-[#003B6F]">₹{plan.price.toLocaleString()}</span>
                    {plan.original_price && plan.original_price > plan.price && (
                      <span className="text-xs text-slate-400 line-through">₹{plan.original_price.toLocaleString()}</span>
                    )}
                    {plan.discount_percent && plan.discount_percent > 0 ? (
                      <Badge className="bg-rose-50 text-rose-700 border border-rose-200 text-[9px] font-bold">
                        {plan.discount_percent}% OFF
                      </Badge>
                    ) : null}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Duration: <strong>{plan.duration_text || (plan.billing_cycle === "yearly" ? "365 Days" : "30 Days")}</strong>
                  </div>

                  {/* Description */}
                  {plan.description && (
                    <p className="text-xs text-slate-600 mt-2.5 bg-slate-50 p-2.5 rounded-md border border-slate-100">
                      {plan.description}
                    </p>
                  )}
                </div>

                {/* Partner Commission Highlight */}
                <div className="p-2.5 bg-emerald-50 rounded-lg border border-emerald-200/80 text-xs text-emerald-900 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] text-emerald-700 font-semibold block uppercase tracking-wider">Referral Partner Bonus</span>
                    <strong className="text-sm font-bold text-emerald-800">₹{plan.default_partner_bonus.toLocaleString()}</strong>{" "}
                    <span className="text-[10px] text-emerald-600 font-normal">per completed installation</span>
                  </div>
                  <Percent className="h-5 w-5 text-emerald-600" />
                </div>

                {/* Action Buttons */}
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleOpenEditModal(plan)}
                    className="text-xs h-8 flex-1 border-slate-200 hover:bg-slate-50 text-slate-700"
                  >
                    <Edit2 className="h-3.5 w-3.5 mr-1 text-slate-500" /> Edit Plan
                  </Button>

                  <Button
                    variant={plan.active ? "ghost" : "outline"}
                    size="sm"
                    onClick={() => handleToggleStatus(plan)}
                    className={`text-xs h-8 ${plan.active
                        ? "text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                        : "bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100"
                      }`}
                  >
                    {plan.active ? "Deactivate" : "Activate"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>

      {/* ── CREATE PLAN MODAL ────────────────────────────────────────────── */}
      <Dialog open={createModalOpen} onOpenChange={setCreateModalOpen}>
        <DialogContent className="max-w-md text-xs">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Plus className="h-4 w-4 text-[#00A86B]" /> Create New Subscription Plan
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Define a new billing plan with duration, pricing, and partner referral commission.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateSubmit} className="space-y-3.5 py-1">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Plan Tier Preset *</Label>
                <Select value={tier} onValueChange={(v) => applyTierPreset(v as SubscriptionTier)}>
                  <SelectTrigger className="text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="free">Free</SelectItem>
                    <SelectItem value="basic">Basic</SelectItem>
                    <SelectItem value="standard">Standard</SelectItem>
                    <SelectItem value="premium">Premium</SelectItem>
                    <SelectItem value="enterprise">Enterprise</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Compatible Software Edition</Label>
                <Select value={productEditionId} onValueChange={setProductEditionId}>
                  <SelectTrigger className="text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Active Editions</SelectItem>
                    <SelectItem value="rsp_medibill">RSP MediBill (Retailer)</SelectItem>
                    <SelectItem value="rsp_medibill_erp">RSP MediBill ERP (Supplier)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2">
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold">Max Users</Label>
                <Input type="number" min={1} value={maxUsers} onChange={(e) => setMaxUsers(e.target.value ? Number(e.target.value) : "")} className="text-xs" />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold">Max Branches</Label>
                <Input type="number" min={1} value={maxBranches} onChange={(e) => setMaxBranches(e.target.value ? Number(e.target.value) : "")} className="text-xs" />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold">Trial Days</Label>
                <Input type="number" min={0} value={trialDays} onChange={(e) => setTrialDays(e.target.value ? Number(e.target.value) : 0)} className="text-xs" />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold">Storage (MB)</Label>
                <Input type="number" min={0} value={storageLimitMb} onChange={(e) => setStorageLimitMb(e.target.value ? Number(e.target.value) : 0)} className="text-xs" />
              </div>
            </div>

            <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200 space-y-1.5">
              <div className="text-[11px] font-bold text-slate-700">Feature Access Controls</div>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                {([
                  ["multiBranch", "Multi-Branch Support"],
                  ["gstReports", "GST & HSN Reports"],
                  ["advancedReports", "Advanced Analytics"],
                  ["interBranchTransfer", "Inter-Branch Transfers"],
                  ["bulkExcelExport", "Excel / PDF Exports"],
                  ["auditLogs", "Audit Logs"],
                  ["customBranding", "Custom Branding"],
                ] as const).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(entitlements[key])}
                      onChange={(e) => setEntitlements((prev) => ({ ...prev, [key]: e.target.checked }))}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Plan Name *</Label>
                <Input
                  placeholder="e.g. Quarterly Pro"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (!planId) {
                      setPlanId(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "_"));
                    }
                  }}
                  className="text-xs"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Unique Plan ID *</Label>
                <Input
                  placeholder="e.g. quarterly_pro"
                  value={planId}
                  onChange={(e) => setPlanId(e.target.value.toLowerCase().replace(/[^a-z0-9_]+/g, ""))}
                  className="text-xs font-mono"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Duration Type</Label>
                <Select value={billingCycle} onValueChange={(val: any) => handleBillingCycleChange(val)}>
                  <SelectTrigger className="text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="monthly">Monthly</SelectItem>
                    <SelectItem value="yearly">Yearly</SelectItem>
                    <SelectItem value="custom">Custom</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Duration (Days) *</Label>
                <Input
                  type="number"
                  min="1"
                  value={durationDays}
                  onChange={(e) => setDurationDays(e.target.value ? Number(e.target.value) : "")}
                  className="text-xs"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Display Text</Label>
                <Input
                  placeholder="e.g. 90 Days"
                  value={durationText}
                  onChange={(e) => setDurationText(e.target.value)}
                  className="text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Selling Price (₹) *</Label>
                <Input
                  type="number"
                  min="0"
                  placeholder="e.g. 2499"
                  value={price}
                  onChange={(e) => handlePriceChange(e.target.value ? Number(e.target.value) : "")}
                  className="text-xs font-semibold text-[#003B6F]"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Original Price (₹)</Label>
                <Input
                  type="number"
                  min="0"
                  placeholder="e.g. 3499"
                  value={originalPrice}
                  onChange={(e) => handleOriginalPriceChange(e.target.value ? Number(e.target.value) : "")}
                  className="text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Discount %</Label>
                <Input
                  type="number"
                  min="0"
                  max="100"
                  placeholder="e.g. 28"
                  value={discountPercent}
                  onChange={(e) => handleDiscountPercentChange(e.target.value ? Number(e.target.value) : "")}
                  className="text-xs"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Partner Referral Bonus (₹) *</Label>
              <Input
                type="number"
                min="0"
                placeholder="e.g. 1000"
                value={defaultPartnerBonus}
                onChange={(e) => setDefaultPartnerBonus(e.target.value ? Number(e.target.value) : "")}
                className="text-xs font-semibold text-emerald-700"
                required
              />
              <p className="text-[10px] text-slate-400">Bonus credited to partner upon successful Stage 7 installation verification.</p>
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Description / Features Summary</Label>
              <Input
                placeholder="e.g. Multi-store sync, GST returns export, unlimited inventory batches"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="text-xs"
              />
            </div>

            <DialogFooter className="pt-2 border-t border-slate-100 flex items-center justify-between">
              <Button type="button" variant="outline" size="sm" onClick={() => setCreateModalOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={submitting}
                className="bg-[#00A86B] hover:bg-[#00925d] text-white text-xs font-semibold"
              >
                {submitting ? "Creating Plan..." : "Create Plan"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ── EDIT PLAN MODAL ──────────────────────────────────────────────── */}
      <Dialog open={editModalOpen} onOpenChange={setEditModalOpen}>
        <DialogContent className="max-w-md text-xs">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Edit2 className="h-4 w-4 text-[#003B6F]" /> Edit Subscription Plan
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Update pricing, discount, duration, or bonus. Existing active clients and historical commissions remain unchanged.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleEditSubmit} className="space-y-3.5 py-1">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Plan Tier Preset *</Label>
                <Select value={tier} onValueChange={(v) => applyTierPreset(v as SubscriptionTier)}>
                  <SelectTrigger className="text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="free">Free</SelectItem>
                    <SelectItem value="basic">Basic</SelectItem>
                    <SelectItem value="standard">Standard</SelectItem>
                    <SelectItem value="premium">Premium</SelectItem>
                    <SelectItem value="enterprise">Enterprise</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Compatible Software Edition</Label>
                <Select value={productEditionId} onValueChange={setProductEditionId}>
                  <SelectTrigger className="text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Active Editions</SelectItem>
                    <SelectItem value="rsp_medibill">RSP MediBill (Retailer)</SelectItem>
                    <SelectItem value="rsp_medibill_erp">RSP MediBill ERP (Supplier)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2">
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold">Max Users</Label>
                <Input type="number" min={1} value={maxUsers} onChange={(e) => setMaxUsers(e.target.value ? Number(e.target.value) : "")} className="text-xs" />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold">Max Branches</Label>
                <Input type="number" min={1} value={maxBranches} onChange={(e) => setMaxBranches(e.target.value ? Number(e.target.value) : "")} className="text-xs" />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold">Trial Days</Label>
                <Input type="number" min={0} value={trialDays} onChange={(e) => setTrialDays(e.target.value ? Number(e.target.value) : 0)} className="text-xs" />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold">Storage (MB)</Label>
                <Input type="number" min={0} value={storageLimitMb} onChange={(e) => setStorageLimitMb(e.target.value ? Number(e.target.value) : 0)} className="text-xs" />
              </div>
            </div>

            <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200 space-y-1.5">
              <div className="text-[11px] font-bold text-slate-700">Feature Access Controls</div>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                {([
                  ["multiBranch", "Multi-Branch Support"],
                  ["gstReports", "GST & HSN Reports"],
                  ["advancedReports", "Advanced Analytics"],
                  ["interBranchTransfer", "Inter-Branch Transfers"],
                  ["bulkExcelExport", "Excel / PDF Exports"],
                  ["auditLogs", "Audit Logs"],
                  ["customBranding", "Custom Branding"],
                ] as const).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(entitlements[key])}
                      onChange={(e) => setEntitlements((prev) => ({ ...prev, [key]: e.target.checked }))}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Plan Tier</Label>
                <Select value={tier} onValueChange={(v) => setTier(v as SubscriptionTier)}>
                  <SelectTrigger className="text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="free">Free</SelectItem>
                    <SelectItem value="basic">Basic</SelectItem>
                    <SelectItem value="standard">Standard</SelectItem>
                    <SelectItem value="premium">Premium</SelectItem>
                    <SelectItem value="enterprise">Enterprise</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Compatible Software Edition</Label>
                <Select value={productEditionId} onValueChange={setProductEditionId}>
                  <SelectTrigger className="text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Active Editions</SelectItem>
                    <SelectItem value="rsp_medibill">RSP MediBill (Retailer)</SelectItem>
                    <SelectItem value="rsp_medibill_erp">RSP MediBill ERP (Supplier)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2">
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold">Max Users</Label>
                <Input type="number" min={1} value={maxUsers} onChange={(e) => setMaxUsers(e.target.value ? Number(e.target.value) : "")} className="text-xs" />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold">Max Branches</Label>
                <Input type="number" min={1} value={maxBranches} onChange={(e) => setMaxBranches(e.target.value ? Number(e.target.value) : "")} className="text-xs" />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold">Trial Days</Label>
                <Input type="number" min={0} value={trialDays} onChange={(e) => setTrialDays(e.target.value ? Number(e.target.value) : 0)} className="text-xs" />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold">Storage (MB)</Label>
                <Input type="number" min={0} value={storageLimitMb} onChange={(e) => setStorageLimitMb(e.target.value ? Number(e.target.value) : 0)} className="text-xs" />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Plan Name *</Label>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="text-xs"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold text-slate-400">Plan ID (Locked)</Label>
                <Input
                  value={planId}
                  disabled
                  className="text-xs font-mono bg-slate-50 text-slate-500 cursor-not-allowed"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Duration Type</Label>
                <Select value={billingCycle} onValueChange={(val: any) => handleBillingCycleChange(val)}>
                  <SelectTrigger className="text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="monthly">Monthly</SelectItem>
                    <SelectItem value="yearly">Yearly</SelectItem>
                    <SelectItem value="custom">Custom</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Duration (Days) *</Label>
                <Input
                  type="number"
                  min="1"
                  value={durationDays}
                  onChange={(e) => setDurationDays(e.target.value ? Number(e.target.value) : "")}
                  className="text-xs"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Display Text</Label>
                <Input
                  value={durationText}
                  onChange={(e) => setDurationText(e.target.value)}
                  className="text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Selling Price (₹) *</Label>
                <Input
                  type="number"
                  min="0"
                  value={price}
                  onChange={(e) => handlePriceChange(e.target.value ? Number(e.target.value) : "")}
                  className="text-xs font-semibold text-[#003B6F]"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Original Price (₹)</Label>
                <Input
                  type="number"
                  min="0"
                  value={originalPrice}
                  onChange={(e) => handleOriginalPriceChange(e.target.value ? Number(e.target.value) : "")}
                  className="text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Discount %</Label>
                <Input
                  type="number"
                  min="0"
                  max="100"
                  value={discountPercent}
                  onChange={(e) => handleDiscountPercentChange(e.target.value ? Number(e.target.value) : "")}
                  className="text-xs"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Partner Referral Bonus (₹) *</Label>
              <Input
                type="number"
                min="0"
                value={defaultPartnerBonus}
                onChange={(e) => setDefaultPartnerBonus(e.target.value ? Number(e.target.value) : "")}
                className="text-xs font-semibold text-emerald-700"
                required
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Description / Features Summary</Label>
              <Input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="text-xs"
              />
            </div>

            <div className="p-2.5 bg-amber-50 rounded-lg border border-amber-200/80 text-[11px] text-amber-900 flex items-start gap-2">
              <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <strong>Non-Retroactive Safety:</strong> Price and bonus changes apply only to new client enrollments. All existing shop subscriptions and paid commissions remain permanently intact.
              </div>
            </div>

            <DialogFooter className="pt-2 border-t border-slate-100 flex items-center justify-between">
              <Button type="button" variant="outline" size="sm" onClick={() => setEditModalOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={submitting}
                className="bg-[#003B6F] hover:bg-[#002b52] text-white text-xs font-semibold"
              >
                {submitting ? "Saving Changes..." : "Save Changes"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

