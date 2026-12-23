import React, { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Building2,
  Plus,
  Search,
  Filter,
  Wrench,
  Clock,
  CheckCircle2,
  AlertCircle,
  Calendar,
  Phone,
  Mail,
  MapPin,
  Tag,
  ArrowRight,
  ShieldAlert,
  KeyRound,
  ShieldCheck,
  Copy,
  Check,
  MoreVertical,
  Eye,
  Edit,
  RotateCcw,
  CreditCard,
  Receipt,
  History,
  UserX,
  UserCheck,
  ChevronLeft,
  ChevronRight,
  XCircle,
  Trash2,
  Download,
  Archive,
  Loader2,
} from "lucide-react";
import {
  INSTALLATION_STAGES,
  TERMINAL_CANCELLED_STAGE,
  APPROVED_PROVISION_TENANT_IDS,
  EXCLUDED_PROVISION_TENANT_IDS,
  resolveApprovedTenantId,
  type Client,
  type ReferralPartner,
  type SubscriptionPayment,
  type SubscriptionPlan,
  type SubscriptionCoupon,
  type SubscriptionCouponRedemption,
  type InstallationStageKey,
  updateClientInstallationStage,
  extendClientDemo,
  convertClientToPaid,
  rejectSubscriptionPayment,
  updateClientDetails,
  toggleClientStatus,
} from "@/lib/admin-partner-supabase";
import {
  type ClientDependencyReport,
  type ClientStatusFilter,
  type PaginatedClientsResult,
  archiveClientShop,
  fetchClientsPaginated,
  inspectClientDependencies,
  isClientExpired,
  isClientPaid,
  isClientUpcomingRenewal,
  permanentlyDeleteClientShop,
  reactivateClientShop,
} from "@/lib/superadmin-dashboard";
import {
  sb_provisionShopAdmin,
  sb_adminResetShopAdminPassword,
  type ProvisionShopAdminResult,
} from "@/lib/shop-auth-supabase";
import { toast } from "sonner";
import { PaymentDetailsModal } from "@/components/admin/PaymentDetailsModal";
import { resolveClientSubscriptionStatus } from "@/lib/subscription-workflow";

interface ClientsTabProps {
  clients: Client[];
  partners: ReferralPartner[];
  plans?: SubscriptionPlan[];
  subscriptionPayments?: SubscriptionPayment[];
  coupons?: SubscriptionCoupon[];
  couponRedemptions?: SubscriptionCouponRedemption[];
  onRefresh: () => void;
  onOpenAddClient: () => void;
}

export function ClientsTab({
  clients,
  partners,
  plans = [],
  subscriptionPayments = [],
  coupons = [],
  couponRedemptions = [],
  onRefresh,
  onOpenAddClient,
}: ClientsTabProps) {
  const initialQuery =
    typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const initialStatusParam = initialQuery?.get("status") as ClientStatusFilter | null;
  const initialStageParam = initialQuery?.get("stage");

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<ClientStatusFilter>(
    initialStatusParam || "active"
  );
  const [businessTypeFilter, setBusinessTypeFilter] = useState<string>("all");
  const [editionFilter, setEditionFilter] = useState<string>("all");
  const [stageFilterIdx, setStageFilterIdx] = useState<number | null>(
    initialStageParam && /^\d+$/.test(initialStageParam) ? Number(initialStageParam) : null
  );

  // Database Pagination
  const [currentPage, setCurrentPage] = useState<number>(1);
  const pageSize = 10;
  const [paginatedResult, setPaginatedResult] = useState<PaginatedClientsResult | null>(null);
  const [loadingPage, setLoadingPage] = useState<boolean>(false);

  // Dialog states
  const [selectedClient, setSelectedClient] = useState<Client | null>(null);
  const [stageModalOpen, setStageModalOpen] = useState(false);
  const [selectedStage, setSelectedStage] = useState<InstallationStageKey>("new_registration");
  const [stageNote, setStageNote] = useState("");
  const [technicianName, setTechnicianName] = useState("");
  const [savingStage, setSavingStage] = useState(false);

  const [extendModalOpen, setExtendModalOpen] = useState(false);
  const [extendDays, setExtendDays] = useState("5");
  const [savingExtend, setSavingExtend] = useState(false);

  const [convertModalOpen, setConvertModalOpen] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState("standard_monthly");
  const [convertAmount, setConvertAmount] = useState("999");
  const [convertPaymentMode, setConvertPaymentMode] = useState<SubscriptionPayment["payment_mode"]>("upi");
  const [convertTxRef, setConvertTxRef] = useState("");
  const [convertPaymentNotes, setConvertPaymentNotes] = useState("");
  const [savingConvert, setSavingConvert] = useState(false);

  // Shop Admin Provisioning Dialog States
  const [provisionConfirmOpen, setProvisionConfirmOpen] = useState(false);
  const [clientToProvision, setClientToProvision] = useState<{
    tenantId: string;
    shopName: string;
    phone: string;
    adminName?: string;
  } | null>(null);
  const [provisioning, setProvisioning] = useState(false);

  // View Details Modal
  const [viewDetailsOpen, setViewDetailsOpen] = useState(false);

  // Edit Details Modal
  const [editDetailsOpen, setEditDetailsOpen] = useState(false);
  const [editShopName, setEditShopName] = useState("");
  const [editOwnerName, setEditOwnerName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editCity, setEditCity] = useState("");
  const [editState, setEditState] = useState("");
  const [editAddress, setEditAddress] = useState("");
  const [editGstNo, setEditGstNo] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  // Password Reset Modal
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);

  // Deactivate Confirmation Modal
  const [deactivateConfirmOpen, setDeactivateConfirmOpen] = useState(false);
  const [togglingStatus, setTogglingStatus] = useState(false);

  // Payment / Subscription History Modal
  const [paymentHistoryOpen, setPaymentHistoryOpen] = useState(false);

  // Audit History Modal
  const [auditHistoryOpen, setAuditHistoryOpen] = useState(false);

  // One-time Credentials Display Modal
  const [credentialsModalOpen, setCredentialsModalOpen] = useState(false);
  const [provisionedCredentials, setProvisionedCredentials] = useState<
    ProvisionShopAdminResult["credentials"] | null
  >(null);
  const [credentialsCopied, setCredentialsCopied] = useState(false);

  // Delete Shop (Deactivate/Archive & Legal-Guarded Permanent Delete)
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteMode, setDeleteMode] = useState<"archive" | "permanent">("archive");
  const [archiveReason, setArchiveReason] = useState("");
  const [confirmClientIdInput, setConfirmClientIdInput] = useState("");
  const [permanentConfirmedCheck, setPermanentConfirmedCheck] = useState(false);
  const [dependencyReport, setDependencyReport] = useState<ClientDependencyReport | null>(null);
  const [loadingDependencies, setLoadingDependencies] = useState(false);
  const [executingDelete, setExecutingDelete] = useState(false);

  // Fetch DB-paginated clients when filters/page/search/clients change
  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setLoadingPage(true);
      try {
        const res = await fetchClientsPaginated({
          page: currentPage,
          pageSize,
          statusFilter,
          businessTypeId: businessTypeFilter,
          productEditionId: editionFilter,
          search,
          stageFilterIdx,
        });
        if (active) setPaginatedResult(res);
      } catch {
        // Fallback computed below uses clients prop
      } finally {
        if (active) setLoadingPage(false);
      }
    }, 150);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    currentPage,
    pageSize,
    statusFilter,
    businessTypeFilter,
    editionFilter,
    search,
    stageFilterIdx,
    clients,
  ]);

  // Immediate local filter fallback matching exact server criteria
  const fallbackFilteredClients = clients.filter((c) => {
    const now = new Date();
    if (statusFilter === "active" && (c.archived_at || c.account_status !== "active")) return false;
    if (statusFilter === "all" && c.archived_at) return false;
    if (statusFilter === "suspended" && c.account_status !== "suspended" && !c.archived_at) return false;
    if (statusFilter === "expired" && !isClientExpired(c, now)) return false;
    if (statusFilter === "paid" && !isClientPaid(c)) return false;
    if (statusFilter === "payment_pending" && (isClientPaid(c) || c.account_status === "cancelled")) return false;
    if (statusFilter === "renewal_due" && !isClientUpcomingRenewal(c, now, 30)) return false;
    if (statusFilter === "demo" && c.account_status !== "demo") return false;

    const bt = (c.business_type_id || (c.product_edition_id === "rsp_medibill_erp" ? "supplier_distributor" : "retailer")).toLowerCase();
    const ed = (c.product_edition_id || "rsp_medibill").toLowerCase();
    if (businessTypeFilter !== "all" && bt !== businessTypeFilter) return false;
    if (editionFilter !== "all" && ed !== editionFilter) return false;

    const q = search.trim().toLowerCase();
    if (q) {
      const hay = `${c.id} ${c.tenant_id || ""} ${c.shop_name} ${c.owner_name} ${c.phone} ${c.gst_no || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const effectiveTotalCount = paginatedResult ? paginatedResult.totalCount : fallbackFilteredClients.length;
  const totalPages = Math.max(1, Math.ceil(effectiveTotalCount / pageSize));
  const paginatedClients = paginatedResult
    ? paginatedResult.items
    : fallbackFilteredClients.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  // Handlers
  const handleOpenStageModal = (client: Client) => {
    setSelectedClient(client);
    setSelectedStage(client.installation_status);
    setStageNote("");
    setTechnicianName("");
    setStageModalOpen(true);
  };

  const handleSaveStage = async () => {
    if (!selectedClient) return;
    setSavingStage(true);
    try {
      const res = await updateClientInstallationStage(
        selectedClient.id,
        selectedStage,
        stageNote,
        "Admin",
        technicianName
      );
      if (res) {
        toast.success(`Updated installation stage for ${selectedClient.shop_name}`);
        setStageModalOpen(false);
        onRefresh();
      }
    } catch (e: any) {
      toast.error(`Failed to update stage: ${e.message}`);
    } finally {
      setSavingStage(false);
    }
  };

  // View Details Handler
  const handleOpenViewDetails = (client: Client) => {
    setSelectedClient(client);
    setViewDetailsOpen(true);
  };

  // Edit Details Handlers
  const handleOpenEditDetails = (client: Client) => {
    setSelectedClient(client);
    setEditShopName(client.shop_name);
    setEditOwnerName(client.owner_name);
    setEditPhone(client.phone);
    setEditEmail(client.email || "");
    setEditCity(client.city || "");
    setEditState(client.state || "Andhra Pradesh");
    setEditAddress(client.address || "");
    setEditGstNo(client.gst_no || "");
    setEditNotes(client.admin_notes || "");
    setEditDetailsOpen(true);
  };

  const handleSaveEditDetails = async () => {
    if (!selectedClient) return;
    if (!editShopName.trim()) return toast.error("Shop name is required");
    if (!editOwnerName.trim()) return toast.error("Owner name is required");
    if (!/^\d{10}$/.test(editPhone.trim())) return toast.error("Enter a valid 10-digit mobile number");

    setSavingEdit(true);
    try {
      await updateClientDetails(selectedClient.id, {
        shop_name: editShopName.trim(),
        owner_name: editOwnerName.trim(),
        phone: editPhone.trim(),
        email: editEmail.trim() || undefined,
        city: editCity.trim(),
        state: editState.trim(),
        address: editAddress.trim() || undefined,
        gst_no: editGstNo.trim() || undefined,
        admin_notes: editNotes.trim() || undefined,
      });
      toast.success(`Updated details for ${editShopName}`);
      setEditDetailsOpen(false);
      onRefresh();
    } catch (e: any) {
      toast.error(`Failed to update details: ${e.message}`);
    } finally {
      setSavingEdit(false);
    }
  };

  // Password Reset Handlers
  const handleOpenResetPassword = (client: Client) => {
    setSelectedClient(client);
    setResetModalOpen(true);
  };

  const handleExecuteResetPassword = async () => {
    if (!selectedClient) return;
    setResettingPassword(true);
    try {
      const tenantId =
        resolveApprovedTenantId(selectedClient) ||
        (selectedClient.tenant_id && !selectedClient.tenant_id.startsWith("T_PROBE")
          ? selectedClient.tenant_id.trim()
          : null);
      if (!tenantId) {
        toast.error(`Shop ${selectedClient.shop_name} does not have a valid tenant ID.`);
        return;
      }
      // Generate a cryptographically secure high-entropy temporary password (14 chars)
      const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%&*";
      const randomBytes = new Uint32Array(14);
      crypto.getRandomValues(randomBytes);
      let generatedTempPass = "";
      for (let i = 0; i < 14; i++) {
        generatedTempPass += chars.charAt(randomBytes[i] % chars.length);
      }

      const res = await sb_adminResetShopAdminPassword(tenantId, generatedTempPass);
      if (!res.success) {
        toast.error(res.error || "Failed to reset password.");
        return;
      }

      setResetModalOpen(false);
      setProvisionedCredentials({
        tenant_id: tenantId,
        shop_name: selectedClient.shop_name,
        admin_name: selectedClient.owner_name,
        phone: selectedClient.phone,
        internal_email: res.credentials?.internal_email || `shop.${tenantId.toLowerCase()}@internal.rspmedibill.com`,
        temp_password: res.credentials?.temp_password || generatedTempPass,
        must_change_password: true,
      });
      setCredentialsModalOpen(true);
      toast.success(`Password reset for ${selectedClient.shop_name}`);
    } catch (e: any) {
      toast.error(`Reset error: ${e.message}`);
    } finally {
      setResettingPassword(false);
    }
  };

  // Deactivate Shop Handlers
  const handleOpenDeactivateConfirm = (client: Client) => {
    setSelectedClient(client);
    setDeactivateConfirmOpen(true);
  };

  const handleExecuteToggleDeactivate = async () => {
    if (!selectedClient) return;
    setTogglingStatus(true);
    try {
      const nextStatus = selectedClient.account_status === "suspended" ? "active" : "suspended";
      await toggleClientStatus(selectedClient.id, nextStatus);
      toast.success(
        nextStatus === "suspended"
          ? `${selectedClient.shop_name} has been deactivated.`
          : `${selectedClient.shop_name} has been reactivated.`
      );
      setDeactivateConfirmOpen(false);
      onRefresh();
    } catch (e: any) {
      toast.error(`Status change error: ${e.message}`);
    } finally {
      setTogglingStatus(false);
    }
  };

  // Payment History Handler
  const handleOpenPaymentHistory = (client: Client) => {
    setSelectedClient(client);
    setPaymentHistoryOpen(true);
  };

  // Audit History Handler
  const handleOpenAuditHistory = (client: Client) => {
    setSelectedClient(client);
    setAuditHistoryOpen(true);
  };

  const handleOpenExtendModal = (client: Client) => {
    setSelectedClient(client);
    setExtendDays("5");
    setExtendModalOpen(true);
  };

  const handleSaveExtend = async () => {
    if (!selectedClient) return;
    setSavingExtend(true);
    try {
      const res = await extendClientDemo(selectedClient.id, parseInt(extendDays, 10), "Admin");
      if (res) {
        toast.success(`Demo extended by ${extendDays} days for ${selectedClient.shop_name}`);
        setExtendModalOpen(false);
        onRefresh();
      }
    } catch (e: any) {
      toast.error(`Failed to extend demo: ${e.message}`);
    } finally {
      setSavingExtend(false);
    }
  };

  const [paymentModalMode, setPaymentModalMode] = useState<"initial" | "renewal">("initial");
  const [pendingPaymentToVerify, setPendingPaymentToVerify] = useState<SubscriptionPayment | null>(null);

  const handleOpenConvertModal = (client: Client) => {
    setSelectedClient(client);
    setPaymentModalMode("initial");
    setPendingPaymentToVerify(null);
    setConvertModalOpen(true);
  };

  const handleOpenRenewalModal = (client: Client) => {
    setSelectedClient(client);
    setPaymentModalMode("renewal");
    setPendingPaymentToVerify(null);
    setConvertModalOpen(true);
  };

  const handleVerifyPendingPayment = (client: Client, payment: SubscriptionPayment) => {
    setSelectedClient(client);
    setPaymentModalMode(payment.is_renewal ? "renewal" : "initial");
    setPendingPaymentToVerify(payment);
    setConvertModalOpen(true);
  };

  const handleRejectPendingPayment = async (payment: SubscriptionPayment) => {
    const reason = window.prompt("Enter rejection reason (optional):") ?? "";
    try {
      await rejectSubscriptionPayment(payment.id, reason, "Super Admin");
      toast.success("Pending payment marked as rejected.");
      onRefresh();
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleOpenProvisionConfirm = (target: {
    tenantId: string;
    shopName: string;
    phone: string;
    adminName?: string;
  }) => {
    if (
      EXCLUDED_PROVISION_TENANT_IDS.has(target.tenantId) ||
      target.tenantId.startsWith("T_PROBE") ||
      (!APPROVED_PROVISION_TENANT_IDS.has(target.tenantId) && !/^T[A-Z0-9]{5,10}$/i.test(target.tenantId))
    ) {
      toast.error(`Tenant ${target.tenantId} is excluded or invalid for provisioning.`);
      return;
    }
    setClientToProvision(target);
    setProvisionConfirmOpen(true);
  };

  const handleExecuteProvision = async () => {
    if (!clientToProvision) return;
    const { tenantId, shopName } = clientToProvision;
    setProvisioning(true);

    try {
      const res = await sb_provisionShopAdmin(tenantId);

      if (!res.success) {
        if (res.error?.includes("already provisioned") || res.error?.includes("already registered")) {
          toast.error(`Shop Admin for ${shopName} (${tenantId}) is already provisioned.`);
        } else if (res.error?.includes("already in progress") || res.error?.includes("409")) {
          toast.error(`Provisioning is already in progress for tenant ${tenantId}. Please wait a moment and retry.`);
        } else if (res.error?.includes("unavailable") || res.error?.includes("503")) {
          toast.error("Provisioning lock service is temporarily unavailable (503). Please retry in a few moments.");
        } else if (res.error?.includes("Super Admin access required") || res.error?.includes("401") || res.error?.includes("403")) {
          toast.error(res.error || "Super Admin authorization failed.");
        } else {
          toast.error(res.error || "Failed to provision Shop Admin account.");
        }
        return;
      }

      toast.success(`Shop Admin provisioned successfully for ${shopName}!`);
      setProvisionConfirmOpen(false);
      setProvisionedCredentials(res.credentials || null);
      setCredentialsModalOpen(true);
      onRefresh();
    } catch (err: any) {
      toast.error(err.message || "An unexpected error occurred during provisioning.");
    } finally {
      setProvisioning(false);
    }
  };

  const handleCopyCredentials = () => {
    if (!provisionedCredentials) return;
    const text = [
      `RSP MediBill — Shop Admin Credentials`,
      `=====================================`,
      `Tenant ID: ${provisionedCredentials.tenant_id}`,
      `Shop Name: ${provisionedCredentials.shop_name}`,
      `Admin Name: ${provisionedCredentials.admin_name}`,
      `Phone (Login ID): ${provisionedCredentials.phone}`,
      `Internal Email: ${provisionedCredentials.internal_email}`,
      `Temporary Password: ${provisionedCredentials.temp_password}`,
      `=====================================`,
      `Notice: Mandatory password change is required upon first login at /login.`,
    ].join("\n");

    navigator.clipboard.writeText(text);
    setCredentialsCopied(true);
    toast.success("Credentials copied to clipboard!");
    setTimeout(() => setCredentialsCopied(false), 2500);
  };

  const handleCloseCredentialsModal = () => {
    // Zero persistent storage of temporary password
    setProvisionedCredentials(null);
    setCredentialsModalOpen(false);
    setClientToProvision(null);
    setCredentialsCopied(false);
  };

  // Delete Shop (Archive vs Permanent Delete with legal retention guards)
  const handleOpenDeleteShop = async (client: Client) => {
    setSelectedClient(client);
    setDeleteMode(client.archived_at || client.account_status === "suspended" ? "archive" : "archive");
    setArchiveReason("");
    setConfirmClientIdInput("");
    setPermanentConfirmedCheck(false);
    setDependencyReport(null);
    setDeleteModalOpen(true);
    setLoadingDependencies(true);
    try {
      const report = await inspectClientDependencies(client);
      setDependencyReport(report);
    } catch {
      setDependencyReport(null);
    } finally {
      setLoadingDependencies(false);
    }
  };

  const handleDownloadClientBackup = () => {
    if (!selectedClient) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      client: selectedClient,
      dependencies: dependencyReport?.counts || {},
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `client-backup-${selectedClient.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported backup for ${selectedClient.id}`);
  };

  const handleExecuteArchiveShop = async () => {
    if (!selectedClient) return;
    setExecutingDelete(true);
    try {
      await archiveClientShop(selectedClient, archiveReason.trim() || "Archived by Super Admin");
      toast.success(`${selectedClient.shop_name} has been deactivated & archived.`);
      setDeleteModalOpen(false);
      onRefresh();
    } catch (e: any) {
      toast.error(`Archive failed: ${e.message}`);
    } finally {
      setExecutingDelete(false);
    }
  };

  const handleExecuteReactivateShop = async () => {
    if (!selectedClient) return;
    setExecutingDelete(true);
    try {
      await reactivateClientShop(selectedClient);
      toast.success(`${selectedClient.shop_name} has been reactivated.`);
      setDeleteModalOpen(false);
      onRefresh();
    } catch (e: any) {
      toast.error(`Reactivation failed: ${e.message}`);
    } finally {
      setExecutingDelete(false);
    }
  };

  const handleExecutePermanentDelete = async () => {
    if (!selectedClient) return;
    if (confirmClientIdInput.trim() !== selectedClient.id) {
      toast.error(`Please type exact Client ID (${selectedClient.id}) to confirm.`);
      return;
    }
    if (!permanentConfirmedCheck) {
      toast.error("Please check final confirmation before deleting.");
      return;
    }
    setExecutingDelete(true);
    try {
      const res = await permanentlyDeleteClientShop(selectedClient.id, confirmClientIdInput.trim());
      if (!res.success) {
        toast.error(res.error || "Permanent deletion was blocked.");
        return;
      }
      toast.success(`Client ${selectedClient.shop_name} (${selectedClient.id}) permanently deleted.`);
      setDeleteModalOpen(false);
      onRefresh();
    } catch (e: any) {
      toast.error(`Delete error: ${e.message}`);
    } finally {
      setExecutingDelete(false);
    }
  };

  return (
    <div className="space-y-6 min-w-0 w-full">
      {/* Top Header & Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <Building2 className="h-5 w-5 text-[#003B6F]" />
            Medical Shop Client Directory
          </h2>
          <p className="text-xs text-slate-500">
            Manage onboarding, demo trial periods, technician installations, and active billing accounts.
          </p>
        </div>

        <Button
          onClick={onOpenAddClient}
          className="bg-[#00A86B] hover:bg-[#00925d] text-white text-xs font-semibold shadow-xs"
        >
          <Plus className="h-4 w-4 mr-1.5" /> Add New Client
        </Button>
      </div>

      {/* Filter & Search Bar */}
      <Card className="border-slate-200 shadow-2xs min-w-0">
        <CardContent className="p-3.5 flex flex-col lg:flex-row items-stretch lg:items-center gap-2.5 flex-wrap">
          <div className="relative flex-1 min-w-0 sm:min-w-[220px] w-full">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Search by Client ID, shop name, owner, phone, or GSTIN..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setCurrentPage(1);
              }}
              className="pl-9 text-xs h-9 w-full"
            />
          </div>

          <div className="flex items-center gap-2 w-full lg:w-auto flex-wrap">
            <Select
              value={statusFilter}
              onValueChange={(v) => {
                setStatusFilter(v as ClientStatusFilter);
                setCurrentPage(1);
              }}
            >
              <SelectTrigger className="text-xs h-9 w-full sm:w-[155px]">
                <SelectValue placeholder="Filter Clients" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="active">Active Clients</SelectItem>
                <SelectItem value="all">All Clients</SelectItem>
                <SelectItem value="suspended">Suspended</SelectItem>
                <SelectItem value="expired">Expired</SelectItem>
                <SelectItem value="paid">Paid</SelectItem>
                <SelectItem value="payment_pending">Payment Pending</SelectItem>
                <SelectItem value="renewal_due">Renewal Due</SelectItem>
                <SelectItem value="demo">Demo / Trial</SelectItem>
              </SelectContent>
            </Select>

            <Select
              value={businessTypeFilter}
              onValueChange={(v) => {
                setBusinessTypeFilter(v);
                setCurrentPage(1);
              }}
            >
              <SelectTrigger className="text-xs h-9 w-full sm:w-[155px]">
                <SelectValue placeholder="Business Type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Business Types</SelectItem>
                <SelectItem value="retailer">Retailer</SelectItem>
                <SelectItem value="supplier_distributor">Supplier / Distributor</SelectItem>
              </SelectContent>
            </Select>

            <Select
              value={editionFilter}
              onValueChange={(v) => {
                setEditionFilter(v);
                setCurrentPage(1);
              }}
            >
              <SelectTrigger className="text-xs h-9 w-full sm:w-[160px]">
                <SelectValue placeholder="Product Edition" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Editions</SelectItem>
                <SelectItem value="rsp_medibill">RSP MediBill</SelectItem>
                <SelectItem value="rsp_medibill_erp">RSP MediBill ERP</SelectItem>
              </SelectContent>
            </Select>

            {stageFilterIdx !== null && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setStageFilterIdx(null);
                  setCurrentPage(1);
                }}
                className="h-9 text-xs text-[#003B6F] border-blue-200 bg-blue-50"
              >
                Stage {stageFilterIdx} ×
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Clients Table */}
      <Card className="border-slate-200 shadow-xs min-w-0 overflow-hidden">
        <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <CardTitle className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-2">
            <span>Showing {effectiveTotalCount} Matching Clients</span>
            {loadingPage && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#00A86B]" />}
          </CardTitle>
          <div className="text-[11px] text-slate-500">
            {paginatedResult?.usedServerPagination ? "DB Paginated" : "Synced Directory"} &bull; Use Actions menu for Shop management
          </div>
        </CardHeader>
        <CardContent className="p-0 min-w-0">
          <div className="w-full overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                <tr>
                  <th className="p-3 pl-4">Client ID</th>
                  <th className="p-3">Business / Shop Name</th>
                  <th className="p-3">Owner Contact</th>
                  <th className="p-3">Location</th>
                  <th className="p-3">Business Type</th>
                  <th className="p-3">Product Edition</th>
                  <th className="p-3">Subscription Plan</th>
                  <th className="p-3">Payment Status</th>
                  <th className="p-3">Renewal Date</th>
                  <th className="p-3">Account Status</th>
                  <th className="p-3 pr-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedClients.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="p-8 text-center text-slate-400">
                      No clients matching current filters.
                    </td>
                  </tr>
                ) : (
                  paginatedClients.map((client) => {
                    const isAuthReady =
                      (client.tenant_id && APPROVED_PROVISION_TENANT_IDS.has(client.tenant_id)) ||
                      client.account_status === "active";
                    const isSupplier =
                      client.product_edition_id === "rsp_medibill_erp" ||
                      client.business_type_id === "supplier_distributor";
                    const paid = isClientPaid(client, subscriptionPayments, plans);
                    const expired = isClientExpired(client);
                    const renewalIso = client.subscription_expires_at || client.demo_expiry_date;

                    return (
                      <tr key={client.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="p-3 pl-4">
                          <div className="font-mono font-bold text-slate-900">{client.id}</div>
                          {client.tenant_id && (
                            <Badge
                              variant="outline"
                              className="mt-0.5 text-[10px] font-mono bg-blue-50 text-blue-700 border-blue-200 px-1.5 py-0 h-4 font-bold"
                            >
                              {client.tenant_id}
                            </Badge>
                          )}
                        </td>
                        <td className="p-3">
                          <div className="font-bold text-slate-900 text-xs sm:text-sm">
                            {client.shop_name}
                          </div>
                          {client.gst_no && (
                            <div className="text-[10px] text-slate-400 font-mono">
                              GSTIN: {client.gst_no}
                            </div>
                          )}
                        </td>
                        <td className="p-3">
                          <div className="font-semibold text-slate-800">{client.owner_name}</div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-1">
                            <Phone className="h-3 w-3 text-slate-400" />
                            {client.phone}
                          </div>
                        </td>
                        <td className="p-3 text-slate-600">
                          <div className="font-medium text-slate-800">{client.city || "—"}</div>
                          <div className="text-[10px] text-slate-400">{client.state || ""}</div>
                        </td>
                        <td className="p-3">
                          <Badge
                            variant="outline"
                            className="text-[10px] bg-slate-50 text-slate-700 border-slate-200"
                          >
                            {isSupplier ? "Supplier / Distributor" : "Retailer"}
                          </Badge>
                        </td>
                        <td className="p-3">
                          <Badge
                            variant="outline"
                            className={`text-[10px] font-semibold ${isSupplier
                              ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                              : "bg-emerald-50 text-emerald-700 border-emerald-200"
                              }`}
                          >
                            {isSupplier ? "RSP MediBill ERP" : "RSP MediBill"}
                          </Badge>
                        </td>
                        <td className="p-3">
                          <span className="font-medium text-slate-800 capitalize">
                            {(client.plan_id || "standard_monthly").replace(/_/g, " ")}
                          </span>
                        </td>
                        <td className="p-3">
                          {paid ? (
                            <Badge className="bg-emerald-100 text-emerald-800 border-0 text-[10px] font-bold">
                              Paid
                            </Badge>
                          ) : client.account_status === "demo" ? (
                            <Badge className="bg-purple-100 text-purple-800 border-0 text-[10px] font-bold">
                              Trial / Unpaid
                            </Badge>
                          ) : (
                            <Badge className="bg-amber-100 text-amber-800 border-0 text-[10px] font-bold">
                              Payment Pending
                            </Badge>
                          )}
                        </td>
                        <td className="p-3 text-slate-600 tabular-nums">
                          {renewalIso ? (
                            <span className={expired ? "text-rose-600 font-semibold" : ""}>
                              {new Date(renewalIso).toLocaleDateString("en-IN")}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="p-3">
                          <div className="flex flex-col gap-0.5">
                            <Badge
                              variant="secondary"
                              className={`w-fit text-[10px] font-bold ${client.archived_at
                                ? "bg-slate-200 text-slate-700"
                                : client.account_status === "active"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : client.account_status === "demo"
                                    ? "bg-indigo-100 text-indigo-800"
                                    : client.account_status === "suspended"
                                      ? "bg-amber-100 text-amber-800"
                                      : "bg-rose-100 text-rose-800"
                                }`}
                            >
                              {client.archived_at ? "ARCHIVED" : client.account_status.toUpperCase()}
                            </Badge>
                          </div>
                        </td>
                        <td className="p-3 pr-4 text-right">
                          <div className="flex items-center justify-end">
                            {/* Three-Dot Action Menu */}
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 w-7 p-0 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-md"
                                  title="Actions Menu"
                                >
                                  <MoreVertical className="h-4 w-4" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-56 text-xs">
                                <DropdownMenuLabel className="text-[10px] uppercase text-slate-400 font-bold tracking-wider">
                                  Shop Actions
                                </DropdownMenuLabel>
                                <DropdownMenuItem onClick={() => handleOpenViewDetails(client)} className="gap-2 cursor-pointer">
                                  <Eye className="h-3.5 w-3.5 text-slate-500" />
                                  <span>1. View Shop Details</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => handleOpenEditDetails(client)} className="gap-2 cursor-pointer">
                                  <Edit className="h-3.5 w-3.5 text-blue-600" />
                                  <span>2. Edit Shop Details</span>
                                </DropdownMenuItem>

                                <DropdownMenuSeparator />

                                {!isAuthReady ? (
                                  <DropdownMenuItem
                                    onClick={() => {
                                      const resolvedTenantId = resolveApprovedTenantId(client);
                                      if (!resolvedTenantId) {
                                        toast.error(`Shop ${client.shop_name} is not in the approved provisioning scope.`);
                                        return;
                                      }
                                      handleOpenProvisionConfirm({
                                        tenantId: resolvedTenantId,
                                        shopName: client.shop_name,
                                        phone: client.phone,
                                        adminName: client.owner_name,
                                      });
                                    }}
                                    className="gap-2 cursor-pointer text-indigo-600 font-semibold"
                                  >
                                    <KeyRound className="h-3.5 w-3.5" />
                                    <span>3. Provision Shop Admin</span>
                                  </DropdownMenuItem>
                                ) : (
                                  <DropdownMenuItem
                                    onClick={() => handleOpenResetPassword(client)}
                                    className="gap-2 cursor-pointer text-amber-700 font-medium"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5 text-amber-600" />
                                    <span>4. Reset Shop Admin Password</span>
                                  </DropdownMenuItem>
                                )}

                                <DropdownMenuSeparator />

                                <DropdownMenuItem onClick={() => handleOpenStageModal(client)} className="gap-2 cursor-pointer">
                                  <Wrench className="h-3.5 w-3.5 text-slate-600" />
                                  <span>5. View Installation Progress</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => handleOpenConvertModal(client)} className="gap-2 cursor-pointer">
                                  <CreditCard className="h-3.5 w-3.5 text-emerald-600" />
                                  <span>6. Verify Payment &amp; Activate</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => handleOpenRenewalModal(client)} className="gap-2 cursor-pointer">
                                  <RotateCcw className="h-3.5 w-3.5 text-blue-600" />
                                  <span>Renew Subscription</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => handleOpenPaymentHistory(client)} className="gap-2 cursor-pointer">
                                  <Receipt className="h-3.5 w-3.5 text-purple-600" />
                                  <span>7. View Payment History</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => handleOpenAuditHistory(client)} className="gap-2 cursor-pointer">
                                  <History className="h-3.5 w-3.5 text-slate-600" />
                                  <span>8. View Audit History</span>
                                </DropdownMenuItem>

                                <DropdownMenuSeparator />

                                <DropdownMenuItem
                                  onClick={() => handleOpenDeactivateConfirm(client)}
                                  className={`gap-2 cursor-pointer ${client.account_status === "suspended"
                                    ? "text-emerald-600 font-semibold"
                                    : "text-amber-700 font-semibold"
                                    }`}
                                >
                                  {client.account_status === "suspended" ? (
                                    <>
                                      <UserCheck className="h-3.5 w-3.5 text-emerald-600" />
                                      <span>9. Reactivate Shop</span>
                                    </>
                                  ) : (
                                    <>
                                      <UserX className="h-3.5 w-3.5 text-amber-600" />
                                      <span>9. Deactivate Shop</span>
                                    </>
                                  )}
                                </DropdownMenuItem>

                                <DropdownMenuItem
                                  onClick={() => handleOpenDeleteShop(client)}
                                  className="gap-2 cursor-pointer text-rose-600 font-semibold"
                                >
                                  <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                                  <span>10. Delete Shop</span>
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Controls */}
          {effectiveTotalCount > pageSize && (
            <div className="p-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <div>
                Showing {effectiveTotalCount === 0 ? 0 : (currentPage - 1) * pageSize + 1} to{" "}
                {Math.min(currentPage * pageSize, effectiveTotalCount)} of {effectiveTotalCount} shops
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={currentPage <= 1}
                  className="h-7 text-xs px-2.5 gap-1"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Previous
                </Button>
                <span className="text-xs font-semibold text-slate-700">
                  Page {currentPage} of {totalPages}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  disabled={currentPage >= totalPages}
                  className="h-7 text-xs px-2.5 gap-1"
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── STAGE UPDATE MODAL ────────────────────────────────────────────── */}
      <Dialog open={stageModalOpen} onOpenChange={setStageModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Wrench className="h-4 w-4 text-[#00A86B]" />
              Update Installation Workflow Stage
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Client: <strong className="text-slate-800">{selectedClient?.shop_name}</strong> ({selectedClient?.id})
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2 text-xs">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Select 1-5 Stage *</Label>
              <Select
                value={selectedStage}
                onValueChange={(v) => setSelectedStage(v as InstallationStageKey)}
              >
                <SelectTrigger className="text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-60">
                  {INSTALLATION_STAGES.map((s) => (
                    <SelectItem key={s.key} value={s.key} className="text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-bold">Stage {s.idx}:</span>
                        <span>{s.label}</span>
                        {s.idx === 5 && (
                          <Badge className="bg-emerald-100 text-emerald-800 text-[9px] font-bold border-0">
                            ★ Triggers ₹1,000 Bonus
                          </Badge>
                        )}
                      </div>
                    </SelectItem>
                  ))}
                  <SelectItem value={TERMINAL_CANCELLED_STAGE.key} className="text-xs text-rose-600">
                    <div className="flex items-center gap-2">
                      <span className="font-bold">Stage {TERMINAL_CANCELLED_STAGE.idx}:</span>
                      <span>{TERMINAL_CANCELLED_STAGE.label}</span>
                    </div>
                  </SelectItem>
                </SelectContent>
              </Select>
              {selectedStage === "active_customer" && (
                <p className="text-[11px] text-emerald-700 bg-emerald-50 p-2 rounded-md font-medium">
                  ✓ Advancing to Stage 5 will automatically credit the ₹1,000 referral wallet bonus to partner{" "}
                  <strong>{selectedClient?.partner_id || "Direct"}</strong> (idempotent, credited once).
                </p>
              )}
              {selectedStage === "cancelled_or_rejected" && (
                <p className="text-[11px] text-rose-700 bg-rose-50 p-2 rounded-md font-medium">
                  ⚠ Marking as Cancelled / Rejected terminates the workflow. No referral bonus will be credited.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Technician Name (Optional)</Label>
              <Input
                placeholder="e.g. Ramesh Kumar"
                value={technicianName}
                onChange={(e) => setTechnicianName(e.target.value)}
                className="text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Stage Update Notes / Technician Log</Label>
              <Input
                placeholder="e.g. Installed RSP MediBill desktop app on counter PC, printer tested."
                value={stageNote}
                onChange={(e) => setStageNote(e.target.value)}
                className="text-xs"
              />
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" size="sm" onClick={() => setStageModalOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleSaveStage}
              disabled={savingStage}
              className="bg-[#003B6F] hover:bg-[#002b52] text-white"
            >
              {savingStage ? "Updating..." : "Save Stage Progress"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── EXTEND DEMO MODAL ─────────────────────────────────────────────── */}
      <Dialog open={extendModalOpen} onOpenChange={setExtendModalOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Clock className="h-4 w-4 text-amber-600" />
              Extend Free Demo Trial
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Grant additional evaluation days to <strong>{selectedClient?.shop_name}</strong>.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Additional Days</Label>
              <Select value={extendDays} onValueChange={setExtendDays}>
                <SelectTrigger className="text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="3">+3 Days</SelectItem>
                  <SelectItem value="5">+5 Days (Standard)</SelectItem>
                  <SelectItem value="7">+7 Days (1 Week)</SelectItem>
                  <SelectItem value="14">+14 Days (2 Weeks)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" size="sm" onClick={() => setExtendModalOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleSaveExtend}
              disabled={savingExtend}
              className="bg-amber-600 hover:bg-amber-700 text-white"
            >
              {savingExtend ? "Extending..." : "Confirm Extension"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── PAYMENT DETAILS / RENEWAL MODAL (PHONEPE UPI OR CASH) ────────── */}
      <PaymentDetailsModal
        open={convertModalOpen}
        onOpenChange={(open) => {
          setConvertModalOpen(open);
          if (!open) setPendingPaymentToVerify(null);
        }}
        client={selectedClient}
        mode={paymentModalMode}
        plans={plans}
        partners={partners}
        subscriptionPayments={subscriptionPayments}
        coupons={coupons}
        couponRedemptions={couponRedemptions}
        pendingPaymentToVerify={pendingPaymentToVerify}
        onSuccess={onRefresh}
      />

      {/* ── PROVISION SHOP ADMIN CONFIRMATION DIALOG ────────────────────────── */}
      <Dialog open={provisionConfirmOpen} onOpenChange={setProvisionConfirmOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-indigo-600" />
              Provision Shop Admin Authentication
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Provision Supabase Auth credentials for approved medical shop owner.
            </DialogDescription>
          </DialogHeader>

          {clientToProvision && (
            <div className="space-y-3 py-2 text-xs">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                <div className="flex justify-between items-center border-b border-slate-200/60 pb-1.5">
                  <span className="text-slate-500">Shop / Business:</span>
                  <span className="font-bold text-slate-900">{clientToProvision.shopName}</span>
                </div>
                <div className="flex justify-between items-center border-b border-slate-200/60 pb-1.5">
                  <span className="text-slate-500">Tenant ID:</span>
                  <Badge variant="outline" className="font-mono bg-blue-50 text-blue-700 border-blue-200 text-[11px] font-bold">
                    {clientToProvision.tenantId}
                  </Badge>
                </div>
                <div className="flex justify-between items-center border-b border-slate-200/60 pb-1.5">
                  <span className="text-slate-500">Owner Name:</span>
                  <span className="font-semibold text-slate-800">{clientToProvision.adminName || "Shop Owner"}</span>
                </div>
                <div className="flex justify-between items-center border-b border-slate-200/60 pb-1.5">
                  <span className="text-slate-500">Phone (Login ID):</span>
                  <span className="font-mono font-semibold text-slate-800">{clientToProvision.phone}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-slate-500">Deterministic Email:</span>
                  <span className="font-mono text-[11px] text-slate-600">
                    shop.{clientToProvision.tenantId.toLowerCase()}@internal.rspmedibill.com
                  </span>
                </div>
              </div>

              <div className="bg-amber-50 border border-amber-200 text-amber-900 p-2.5 rounded-lg text-[11px] leading-relaxed">
                <strong>Security Notice:</strong> An internal Supabase Auth user and an active Admin profile will be created under distributed concurrency lock. A high-entropy temporary password will be generated and shown exactly once. Mandatory password reset will be enforced on first login.
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" size="sm" onClick={() => setProvisionConfirmOpen(false)} disabled={provisioning}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleExecuteProvision}
              disabled={provisioning}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-semibold cursor-pointer"
            >
              {provisioning ? (
                <>
                  <Clock className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  Acquiring Lease &amp; Provisioning...
                </>
              ) : (
                <>
                  <KeyRound className="h-3.5 w-3.5 mr-1.5" />
                  Confirm &amp; Provision
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── ONE-TIME TEMPORARY CREDENTIALS MODAL ───────────────────────────── */}
      <Dialog open={credentialsModalOpen} onOpenChange={(open) => !open && handleCloseCredentialsModal()}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-emerald-600" />
              Shop Admin Credentials Provisioned
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Account created successfully for {provisionedCredentials?.shop_name} ({provisionedCredentials?.tenant_id}).
            </DialogDescription>
          </DialogHeader>

          {provisionedCredentials && (
            <div className="space-y-3.5 py-1 text-xs">
              <div className="bg-rose-50 border border-rose-200 text-rose-900 p-3 rounded-lg text-[11px] leading-relaxed flex items-start gap-2">
                <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <strong className="block font-bold">One-Time Display Warning:</strong>
                  This temporary password will <strong>never</strong> be shown again and is <strong>never saved in browser storage</strong>. Copy and share these credentials securely with the shop owner now.
                </div>
              </div>

              <div className="bg-slate-900 text-white rounded-lg p-4 font-mono text-xs space-y-2.5">
                <div className="flex justify-between items-center text-slate-400 border-b border-slate-800 pb-1.5 text-[11px]">
                  <span>SHOP / COMPANY NAME</span>
                  <span className="text-white font-bold">{provisionedCredentials.shop_name}</span>
                </div>
                <div className="flex justify-between items-center text-slate-400 border-b border-slate-800 pb-1.5 text-[11px]">
                  <span>TENANT ID</span>
                  <span className="text-emerald-400 font-bold">{provisionedCredentials.tenant_id}</span>
                </div>
                <div className="flex justify-between items-center text-slate-400 border-b border-slate-800 pb-1.5 text-[11px]">
                  <span>PHONE (LOGIN USER ID)</span>
                  <span className="text-white font-bold">{provisionedCredentials.phone}</span>
                </div>
                <div className="flex justify-between items-center text-slate-400 border-b border-slate-800 pb-1.5 text-[11px]">
                  <span>INTERNAL EMAIL</span>
                  <span className="text-slate-300">{provisionedCredentials.internal_email}</span>
                </div>
                <div className="pt-1">
                  <div className="text-[10px] text-amber-400 uppercase tracking-wider font-sans font-bold mb-1">
                    Temporary Password (High Entropy):
                  </div>
                  <div className="bg-black/60 border border-slate-700 rounded-md p-2.5 text-emerald-400 font-mono text-sm tracking-wide select-all break-all">
                    {provisionedCredentials.temp_password}
                  </div>
                </div>
              </div>

              <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 p-2.5 rounded-lg text-[11px] flex items-center gap-2 font-medium">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                Mandatory first-login password change is active (server-side enforced).
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              size="sm"
              onClick={handleCloseCredentialsModal}
              className="text-xs"
            >
              Done / Close
            </Button>
            <Button
              size="sm"
              onClick={handleCopyCredentials}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs cursor-pointer"
            >
              {credentialsCopied ? (
                <>
                  <Check className="h-3.5 w-3.5 mr-1.5" />
                  Copied to Clipboard!
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 mr-1.5" />
                  Copy All Credentials
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── 1. VIEW SHOP DETAILS MODAL ────────────────────────────────────── */}
      <Dialog open={viewDetailsOpen} onOpenChange={setViewDetailsOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Eye className="h-5 w-5 text-[#003B6F]" />
              Shop &amp; Account Details
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Complete profile records for <strong className="text-slate-800">{selectedClient?.shop_name}</strong>
            </DialogDescription>
          </DialogHeader>

          {selectedClient && (
            <div className="space-y-4 py-2 text-xs">
              {/* Primary Identity */}
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2.5">
                <div className="font-semibold text-slate-800 border-b border-slate-200 pb-1 text-xs">
                  Business &amp; Owner Profile
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-slate-500 block text-[11px]">Shop / Business Name</span>
                    <span className="font-bold text-slate-900">{selectedClient.shop_name}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Tenant ID</span>
                    <Badge variant="outline" className="font-mono bg-blue-50 text-blue-700 border-blue-200 text-xs font-bold">
                      {resolveApprovedTenantId(selectedClient) || selectedClient.tenant_id || "Unlinked"}
                    </Badge>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Owner / Pharmacist Name</span>
                    <span className="font-medium text-slate-800">{selectedClient.owner_name}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Primary Contact Phone</span>
                    <span className="font-mono font-semibold text-slate-800">{selectedClient.phone}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Email Address</span>
                    <span className="text-slate-700">{selectedClient.email || "—"}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Internal Auth Deterministic Email</span>
                    <span className="font-mono text-slate-600 text-[11px]">
                      shop.{(resolveApprovedTenantId(selectedClient) || selectedClient.tenant_id || selectedClient.id).toLowerCase()}@internal.rspmedibill.com
                    </span>
                  </div>
                </div>
              </div>

              {/* Location & Tax Info */}
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2.5">
                <div className="font-semibold text-slate-800 border-b border-slate-200 pb-1 text-xs">
                  Address &amp; Compliance Details
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-slate-500 block text-[11px]">City</span>
                    <span className="text-slate-800 font-medium">{selectedClient.city || "—"}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">State</span>
                    <span className="text-slate-800 font-medium">{selectedClient.state || "Andhra Pradesh"}</span>
                  </div>
                  <div className="sm:col-span-2">
                    <span className="text-slate-500 block text-[11px]">Full Street Address</span>
                    <span className="text-slate-800">{selectedClient.address || "—"}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">GSTIN Number</span>
                    <span className="font-mono text-slate-800">{selectedClient.gst_no || "—"}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Drug License Number</span>
                    <span className="font-mono text-slate-800">{selectedClient.drug_license_no || "—"}</span>
                  </div>
                </div>
              </div>

              {/* Lifecycle & Status */}
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2.5">
                <div className="font-semibold text-slate-800 border-b border-slate-200 pb-1 text-xs">
                  Workflow &amp; License State
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-slate-500 block text-[11px]">Installation Stage</span>
                    <Badge variant="outline" className="font-semibold text-xs mt-0.5">
                      Stage {selectedClient.installation_stage_idx || 1}: {selectedClient.installation_status.replace(/_/g, " ")}
                    </Badge>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Account Status</span>
                    <Badge
                      className={
                        selectedClient.account_status === "active"
                          ? "bg-emerald-100 text-emerald-800"
                          : selectedClient.account_status === "suspended"
                            ? "bg-rose-100 text-rose-800"
                            : "bg-blue-100 text-blue-800"
                      }
                    >
                      {selectedClient.account_status.toUpperCase()}
                    </Badge>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Assigned Partner</span>
                    <span className="font-medium text-slate-800">
                      {selectedClient.partner_id ? partners.find((p) => p.id === selectedClient.partner_id)?.name || selectedClient.partner_id : "Direct (No Partner)"}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Subscription Plan</span>
                    <span className="font-medium text-slate-800">{selectedClient.plan_id || "Standard"}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Demo Trial Expiry</span>
                    <span className="text-slate-800">{selectedClient.demo_expiry_date ? new Date(selectedClient.demo_expiry_date).toLocaleDateString() : "—"}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Created Date</span>
                    <span className="text-slate-800">{new Date(selectedClient.created_at).toLocaleDateString()}</span>
                  </div>
                  {selectedClient.admin_notes && (
                    <div className="sm:col-span-2">
                      <span className="text-slate-500 block text-[11px]">Internal Admin Notes</span>
                      <p className="text-slate-700 bg-white p-2 rounded border border-slate-200 mt-1 italic">
                        "{selectedClient.admin_notes}"
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* Subscription Lifecycle & Renewal Action */}
              {(() => {
                const subSummary = resolveClientSubscriptionStatus(selectedClient, subscriptionPayments);
                const clientHistory = subscriptionPayments
                  .filter((p) => p.client_id === selectedClient.id)
                  .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                const activePlanObj = plans.find((pl) => pl.id === selectedClient.plan_id);
                return (
                  <div className="space-y-3">
                    <div className="bg-emerald-50/60 p-3.5 rounded-lg border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-slate-900">
                            Plan: {activePlanObj?.name || selectedClient.plan_id}
                          </span>
                          <Badge variant="outline" className="text-[10px] bg-white">
                            {subSummary.status}
                          </Badge>
                        </div>
                        <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
                          <span>
                            Start:{" "}
                            <strong>
                              {subSummary.startDate ? new Date(subSummary.startDate).toLocaleDateString("en-IN") : "—"}
                            </strong>
                          </span>
                          <span>
                            Expiry:{" "}
                            <strong>
                              {subSummary.expiryDate ? new Date(subSummary.expiryDate).toLocaleDateString("en-IN") : "—"}
                            </strong>
                          </span>
                          <span>
                            Remaining:{" "}
                            <strong>
                              {subSummary.remainingDays !== null ? `${subSummary.remainingDays} days` : "—"}
                            </strong>
                          </span>
                        </div>
                      </div>
                      <Button
                        size="sm"
                        className="bg-[#00A86B] hover:bg-[#00945E] text-xs h-8 shrink-0"
                        onClick={() => {
                          setViewDetailsOpen(false);
                          if (subSummary.latestVerifiedPayment) {
                            handleOpenRenewalModal(selectedClient);
                          } else {
                            handleOpenConvertModal(selectedClient);
                          }
                        }}
                      >
                        {subSummary.latestVerifiedPayment ? "Renew Subscription" : "Verify Payment & Activate"}
                      </Button>
                    </div>

                    {/* Subscription & Payment History */}
                    <div className="rounded-lg border border-slate-200 overflow-hidden">
                      <div className="bg-slate-100 px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-slate-600 flex items-center justify-between">
                        <span>Subscription &amp; Payment History ({clientHistory.length})</span>
                      </div>
                      {clientHistory.length === 0 ? (
                        <div className="p-4 text-center text-xs text-slate-400">
                          No subscription payments recorded yet.
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-[11px] text-left">
                            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                              <tr>
                                <th className="p-2">Pay Ref</th>
                                <th className="p-2">Date</th>
                                <th className="p-2">Plan</th>
                                <th className="p-2">Base / Disc / Paid</th>
                                <th className="p-2">Method / UTR</th>
                                <th className="p-2">Status</th>
                                <th className="p-2">Period</th>
                                <th className="p-2">Action</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {clientHistory.map((pay) => (
                                <tr key={pay.id}>
                                  <td className="p-2 font-mono">{pay.payment_reference || pay.id.slice(0, 8)}</td>
                                  <td className="p-2">
                                    {new Date(pay.payment_date || pay.created_at).toLocaleDateString("en-IN")}
                                  </td>
                                  <td className="p-2">
                                    <div>{pay.plan_name || pay.plan_id}</div>
                                    <div className="text-[10px] text-slate-400 capitalize">
                                      {pay.billing_cycle || "—"} {pay.is_renewal ? `• Renewal #${pay.renewal_number ?? 1}` : "• Initial"}
                                    </div>
                                  </td>
                                  <td className="p-2">
                                    <div>₹{Number(pay.paid_amount ?? pay.amount).toLocaleString("en-IN")}</div>
                                    {Number(pay.discount_amount ?? 0) > 0 && (
                                      <div className="text-[10px] text-emerald-700">
                                        {pay.coupon_code} (-₹{Number(pay.discount_amount).toLocaleString("en-IN")})
                                      </div>
                                    )}
                                  </td>
                                  <td className="p-2">
                                    <div className="capitalize">{pay.payment_method || pay.payment_mode}</div>
                                    <div className="font-mono text-[10px] text-slate-500">
                                      {pay.transaction_reference || "—"}
                                    </div>
                                  </td>
                                  <td className="p-2">
                                    <Badge
                                      variant="outline"
                                      className={`text-[10px] ${
                                        pay.payment_status === "verified"
                                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                          : pay.payment_status === "pending"
                                          ? "bg-amber-50 text-amber-700 border-amber-200"
                                          : "bg-rose-50 text-rose-700 border-rose-200"
                                      }`}
                                    >
                                      {pay.payment_status}
                                    </Badge>
                                    {pay.verified_by && (
                                      <div className="text-[10px] text-slate-400 mt-0.5">
                                        by {pay.verified_by}
                                      </div>
                                    )}
                                  </td>
                                  <td className="p-2 text-[10px] text-slate-600">
                                    {pay.subscription_start && pay.subscription_end
                                      ? `${new Date(pay.subscription_start).toLocaleDateString("en-IN")} → ${new Date(
                                          pay.subscription_end
                                        ).toLocaleDateString("en-IN")}`
                                      : "—"}
                                  </td>
                                  <td className="p-2">
                                    {pay.payment_status === "pending" ? (
                                      <div className="flex gap-1">
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          className="h-6 px-2 text-[10px] text-emerald-700"
                                          onClick={() => {
                                            setViewDetailsOpen(false);
                                            handleVerifyPendingPayment(selectedClient, pay);
                                          }}
                                        >
                                          Verify
                                        </Button>
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          className="h-6 px-2 text-[10px] text-rose-700"
                                          onClick={() => handleRejectPendingPayment(pay)}
                                        >
                                          Reject
                                        </Button>
                                      </div>
                                    ) : (
                                      <span className="text-slate-400">Locked</span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setViewDetailsOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── 2. EDIT SHOP DETAILS MODAL ────────────────────────────────────── */}
      <Dialog open={editDetailsOpen} onOpenChange={setEditDetailsOpen}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Edit className="h-5 w-5 text-[#003B6F]" />
              Edit Medical Shop Information
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Update details for {selectedClient?.shop_name} ({selectedClient?.id})
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Shop / Business Name *</Label>
                <Input
                  value={editShopName}
                  onChange={(e) => setEditShopName(e.target.value)}
                  className="text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Owner / Pharmacist Name *</Label>
                <Input
                  value={editOwnerName}
                  onChange={(e) => setEditOwnerName(e.target.value)}
                  className="text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Mobile Number *</Label>
                <Input
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  maxLength={10}
                  className="text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Email Address</Label>
                <Input
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">City</Label>
                <Input
                  value={editCity}
                  onChange={(e) => setEditCity(e.target.value)}
                  className="text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">State</Label>
                <Input
                  value={editState}
                  onChange={(e) => setEditState(e.target.value)}
                  className="text-xs"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Full Address</Label>
              <Input
                value={editAddress}
                onChange={(e) => setEditAddress(e.target.value)}
                className="text-xs"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">GSTIN Number (Optional)</Label>
              <Input
                value={editGstNo}
                onChange={(e) => setEditGstNo(e.target.value)}
                className="text-xs font-mono uppercase"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Admin Notes</Label>
              <Input
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                placeholder="Internal notes regarding shop or account"
                className="text-xs"
              />
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" size="sm" onClick={() => setEditDetailsOpen(false)} disabled={savingEdit}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleSaveEditDetails}
              disabled={savingEdit}
              className="bg-[#003B6F] hover:bg-[#002b52] text-white"
            >
              {savingEdit ? "Saving..." : "Save Changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── 3. RESET SHOP ADMIN PASSWORD MODAL ────────────────────────────── */}
      <Dialog open={resetModalOpen} onOpenChange={setResetModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <RotateCcw className="h-5 w-5 text-amber-600" />
              Reset Shop Admin Password
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Generate a secure new temporary password for {selectedClient?.shop_name}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            <div className="bg-amber-50 border border-amber-200 text-amber-900 p-3 rounded-lg text-xs leading-relaxed">
              <strong>Administrative Action:</strong> This will generate a new 14-character high-entropy temporary password, update the Shop Admin's Supabase Auth credentials, set <code>must_change_password = true</code>, and display the password once.
            </div>

            {selectedClient && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Shop:</span>
                  <span className="font-semibold text-slate-800">{selectedClient.shop_name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Tenant ID:</span>
                  <span className="font-mono text-slate-800">{resolveApprovedTenantId(selectedClient) || selectedClient.tenant_id || "Unlinked"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Phone (Login ID):</span>
                  <span className="font-mono text-slate-800">{selectedClient.phone}</span>
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" size="sm" onClick={() => setResetModalOpen(false)} disabled={resettingPassword}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleExecuteResetPassword}
              disabled={resettingPassword}
              className="bg-amber-600 hover:bg-amber-700 text-white"
            >
              {resettingPassword ? "Generating & Resetting..." : "Confirm Password Reset"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── 4. DEACTIVATE / REACTIVATE CONFIRMATION MODAL ──────────────────── */}
      <Dialog open={deactivateConfirmOpen} onOpenChange={setDeactivateConfirmOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              {selectedClient?.account_status === "suspended" ? (
                <>
                  <UserCheck className="h-5 w-5 text-emerald-600" />
                  Reactivate Medical Shop Account
                </>
              ) : (
                <>
                  <UserX className="h-5 w-5 text-rose-600" />
                  Deactivate Medical Shop Account
                </>
              )}
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              {selectedClient?.shop_name} ({resolveApprovedTenantId(selectedClient) || selectedClient?.tenant_id || selectedClient?.id})
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            {selectedClient?.account_status === "suspended" ? (
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 p-3 rounded-lg leading-relaxed">
                Reactivating this account will restore full billing access and Shop Admin portal login capabilities.
              </div>
            ) : (
              <div className="bg-rose-50 border border-rose-200 text-rose-900 p-3 rounded-lg leading-relaxed">
                <strong>Warning:</strong> Deactivating will suspend this medical shop's billing access and prevent Shop Admin login until reactivated. Existing shop billing records, inventory, and customer data will remain completely intact.
              </div>
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" size="sm" onClick={() => setDeactivateConfirmOpen(false)} disabled={togglingStatus}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleExecuteToggleDeactivate}
              disabled={togglingStatus}
              className={
                selectedClient?.account_status === "suspended"
                  ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                  : "bg-rose-600 hover:bg-rose-700 text-white"
              }
            >
              {togglingStatus
                ? "Updating Status..."
                : selectedClient?.account_status === "suspended"
                  ? "Confirm Reactivation"
                  : "Confirm Deactivation"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── 5. PAYMENT & SUBSCRIPTION HISTORY MODAL ───────────────────────── */}
      <Dialog open={paymentHistoryOpen} onOpenChange={setPaymentHistoryOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Receipt className="h-5 w-5 text-indigo-600" />
              Subscription &amp; Payment History
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Billing transactions and active license for {selectedClient?.shop_name}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
              <div className="flex justify-between items-center text-xs">
                <span className="text-slate-500">Current Plan:</span>
                <span className="font-bold text-slate-900">{selectedClient?.plan_id || "Standard Monthly"}</span>
              </div>
              <div className="flex justify-between items-center text-xs">
                <span className="text-slate-500">License Status:</span>
                <Badge
                  className={
                    selectedClient?.account_status === "active"
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-blue-100 text-blue-800"
                  }
                >
                  {selectedClient?.account_status?.toUpperCase() || "TRIAL"}
                </Badge>
              </div>
              <div className="flex justify-between items-center text-xs">
                <span className="text-slate-500">Trial / Expiry Date:</span>
                <span className="font-medium text-slate-800">
                  {selectedClient?.demo_expiry_date
                    ? new Date(selectedClient.demo_expiry_date).toLocaleDateString()
                    : "No expiration"}
                </span>
              </div>
            </div>

            <div className="border border-slate-200 rounded-lg p-3">
              <div className="font-semibold text-slate-800 mb-2">Ledger &amp; Invoices</div>
              <div className="space-y-2 text-slate-600 text-xs">
                <div className="flex justify-between items-center py-1.5 border-b border-slate-100">
                  <div>
                    <div className="font-medium text-slate-800">Initial Registration &amp; Setup</div>
                    <div className="text-[11px] text-slate-400">
                      {selectedClient?.created_at ? new Date(selectedClient.created_at).toLocaleDateString() : "—"}
                    </div>
                  </div>
                  <Badge variant="outline" className="text-emerald-700 bg-emerald-50 border-emerald-200">
                    Complimentary Trial
                  </Badge>
                </div>
                {selectedClient?.account_status === "active" && (
                  <div className="flex justify-between items-center py-1.5 border-b border-slate-100">
                    <div>
                      <div className="font-medium text-slate-800">Subscription License Renewal</div>
                      <div className="text-[11px] text-slate-400">Recurring Annual Pro</div>
                    </div>
                    <span className="font-bold text-slate-900">₹9,999</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setPaymentHistoryOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── 6. AUDIT & LIFECYCLE HISTORY MODAL ────────────────────────────── */}
      <Dialog open={auditHistoryOpen} onOpenChange={setAuditHistoryOpen}>
        <DialogContent className="max-w-lg max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <History className="h-5 w-5 text-slate-700" />
              Client Audit &amp; Activity History
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Installation stages and administrative lifecycle for {selectedClient?.shop_name}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            <div className="relative pl-6 border-l-2 border-slate-200 space-y-4 my-2">
              <div className="relative">
                <div className="absolute -left-[31px] top-0.5 w-3.5 h-3.5 rounded-full bg-emerald-500 border-2 border-white" />
                <div className="font-bold text-slate-900">Current Stage</div>
                <div className="text-xs text-slate-600">
                  Stage {selectedClient?.installation_stage_idx || 1}: {selectedClient?.installation_status.replace(/_/g, " ")}
                </div>
                {selectedClient?.updated_at && (
                  <div className="text-[10px] text-slate-400">
                    Updated: {new Date(selectedClient.updated_at).toLocaleString()}
                  </div>
                )}
              </div>

              <div className="relative">
                <div className="absolute -left-[31px] top-0.5 w-3.5 h-3.5 rounded-full bg-blue-500 border-2 border-white" />
                <div className="font-bold text-slate-900">Registration Recorded</div>
                <div className="text-xs text-slate-600">
                  {selectedClient?.partner_id ? `Referred by Partner ID: ${selectedClient.partner_id}` : "Direct Onboarding"}
                </div>
                {selectedClient?.created_at && (
                  <div className="text-[10px] text-slate-400">
                    Created: {new Date(selectedClient.created_at).toLocaleString()}
                  </div>
                )}
              </div>

              {selectedClient?.admin_notes && (
                <div className="relative">
                  <div className="absolute -left-[31px] top-0.5 w-3.5 h-3.5 rounded-full bg-slate-400 border-2 border-white" />
                  <div className="font-bold text-slate-900">Technician / Admin Log</div>
                  <div className="text-xs text-slate-600 bg-slate-50 p-2 rounded border border-slate-200 mt-1">
                    "{selectedClient.admin_notes}"
                  </div>
                </div>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setAuditHistoryOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── 7. DELETE SHOP (DEACTIVATE/ARCHIVE VS PERMANENT DELETE) MODAL ────── */}
      <Dialog open={deleteModalOpen} onOpenChange={setDeleteModalOpen}>
        <DialogContent className="max-w-[calc(100vw-1.5rem)] sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Trash2 className="h-4.5 w-4.5 text-rose-600" />
              Delete / Archive Shop Account
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              {selectedClient?.shop_name} &bull; Client ID:{" "}
              <strong className="font-mono text-slate-800">{selectedClient?.id}</strong>
              {selectedClient?.tenant_id ? ` (Tenant ${selectedClient.tenant_id})` : ""}
            </DialogDescription>
          </DialogHeader>

          <div className="flex gap-1 bg-slate-100 p-1 rounded-lg text-xs">
            <button
              type="button"
              onClick={() => setDeleteMode("archive")}
              className={`flex-1 py-1.5 px-3 rounded-md font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${deleteMode === "archive"
                ? "bg-white text-[#003B6F] shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
                }`}
            >
              <Archive className="h-3.5 w-3.5" />
              A. Deactivate / Archive
            </button>
            <button
              type="button"
              onClick={() => setDeleteMode("permanent")}
              className={`flex-1 py-1.5 px-3 rounded-md font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${deleteMode === "permanent"
                ? "bg-rose-600 text-white shadow-2xs"
                : "text-slate-600 hover:text-rose-700"
                }`}
            >
              <Trash2 className="h-3.5 w-3.5" />
              B. Permanent Delete
            </button>
          </div>

          {deleteMode === "archive" ? (
            <div className="space-y-3 py-1 text-xs">
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-amber-900 leading-relaxed">
                <strong>Safe Archival:</strong> Disables shop login and suspends subscription access
                while retaining all sales, purchase, GST, medicine stock, and audit history.
                Authorized Super Admins can reactivate this account later.
              </div>

              {!selectedClient?.archived_at && selectedClient?.account_status !== "suspended" && (
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Archive Reason (Optional)</Label>
                  <Input
                    value={archiveReason}
                    onChange={(e) => setArchiveReason(e.target.value)}
                    placeholder="e.g. Store closed or non-renewal"
                    className="text-xs h-9"
                  />
                </div>
              )}

              <DialogFooter className="gap-2 sm:gap-0 pt-2">
                <Button variant="outline" size="sm" onClick={() => setDeleteModalOpen(false)}>
                  Cancel
                </Button>
                {selectedClient?.archived_at || selectedClient?.account_status === "suspended" ? (
                  <Button
                    size="sm"
                    onClick={handleExecuteReactivateShop}
                    disabled={executingDelete}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    {executingDelete ? "Reactivating..." : "Reactivate Shop"}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    onClick={handleExecuteArchiveShop}
                    disabled={executingDelete}
                    className="bg-amber-600 hover:bg-amber-700 text-white"
                  >
                    {executingDelete ? "Archiving..." : "Deactivate & Archive"}
                  </Button>
                )}
              </DialogFooter>
            </div>
          ) : (
            <div className="space-y-3 py-1 text-xs">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800">Linked Database Dependency Inspection</span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleDownloadClientBackup}
                    className="h-7 text-[11px] px-2.5 gap-1 bg-white"
                  >
                    <Download className="h-3 w-3" />
                    Export Backup JSON
                  </Button>
                </div>

                {loadingDependencies ? (
                  <div className="flex items-center gap-2 text-slate-500 py-2">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Checking invoices, purchases, stock &amp; ledgers...
                  </div>
                ) : dependencyReport ? (
                  <div className="grid grid-cols-3 gap-2 pt-1">
                    {Object.entries(dependencyReport.counts).map(([key, val]) => (
                      <div key={key} className="bg-white border border-slate-200 rounded px-2 py-1.5">
                        <div className="text-[10px] text-slate-400 uppercase">{key.replace(/_/g, " ")}</div>
                        <div className="text-sm font-bold text-slate-900 tabular-nums">{val}</div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-slate-500">Dependency inspection complete.</p>
                )}
              </div>

              {dependencyReport?.protected_system_account ? (
                <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-rose-900">
                  <strong>Protected System Account:</strong> Core system tenants or logged-in Super
                  Admin accounts cannot be permanently deleted.
                </div>
              ) : dependencyReport?.legal_retention_blocked ? (
                <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-rose-900 space-y-2">
                  <p>
                    <strong>Permanent Deletion Blocked (Legal / Accounting Retention):</strong>{" "}
                    Financial invoices, purchases, or payment records exist for this shop and must
                    not be cascade-deleted.
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setDeleteMode("archive")}
                    className="h-7 text-xs bg-white border-rose-300 text-rose-700"
                  >
                    Switch to Deactivate / Archive Instead
                  </Button>
                </div>
              ) : (
                <>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-rose-700">
                      Type exact Client ID ({selectedClient?.id}) to confirm permanent deletion
                    </Label>
                    <Input
                      value={confirmClientIdInput}
                      onChange={(e) => setConfirmClientIdInput(e.target.value)}
                      placeholder={selectedClient?.id || "CL-1001"}
                      className="font-mono text-xs h-9"
                    />
                  </div>
                  <label className="flex items-start gap-2 text-[11px] text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={permanentConfirmedCheck}
                      onChange={(e) => setPermanentConfirmedCheck(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      I confirm this permanent deletion is authorized and an irreversible audit event
                      will be recorded.
                    </span>
                  </label>
                </>
              )}

              <DialogFooter className="gap-2 sm:gap-0 pt-1">
                <Button variant="outline" size="sm" onClick={() => setDeleteModalOpen(false)}>
                  Cancel
                </Button>
                {!dependencyReport?.protected_system_account &&
                  !dependencyReport?.legal_retention_blocked && (
                    <Button
                      size="sm"
                      onClick={handleExecutePermanentDelete}
                      disabled={
                        executingDelete ||
                        confirmClientIdInput.trim() !== selectedClient?.id ||
                        !permanentConfirmedCheck
                      }
                      className="bg-rose-600 hover:bg-rose-700 text-white"
                    >
                      {executingDelete ? "Deleting..." : "Permanently Delete Shop"}
                    </Button>
                  )}
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

