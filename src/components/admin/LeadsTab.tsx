import React, { useState, useMemo } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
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
import {
  Building2,
  Search,
  ExternalLink,
  Phone,
  Mail,
  MapPin,
  Sparkles,
  UserCheck,
  CheckCircle2,
  Clock,
  XCircle,
  User,
  Eye,
  RefreshCw,
} from "lucide-react";
import {
  type PartnerLead,
  type Client,
  type ReferralPartner,
  type DbLeadStatus,
  toDbLeadStatus,
  toDisplayLeadStatus,
  LEAD_STATUS_CONFIG,
  updateLeadFollowUp,
} from "@/lib/admin-partner-supabase";
import {
  INSTALLATION_PIPELINE_5_STAGES,
  resolveClientFiveStageIdx,
} from "@/lib/superadmin-dashboard";
import { toast } from "sonner";

export interface UnifiedLeadItem {
  id: string;
  leadId?: string;
  clientId?: string;
  shop_name: string;
  owner_name: string;
  phone: string;
  email?: string;
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  partner_id: string;
  partner_name?: string;
  business_type?: string;
  isClient: boolean;
  leadStatus?: DbLeadStatus;
  adminNotes?: string;
  installationStatus?: string;
  installationStageIdx?: number;
  accountStatus?: string;
  googleMapsLink?: string;
  createdAt: string;
  originalLead?: PartnerLead;
  originalClient?: Client;
}

interface LeadsTabProps {
  leads: PartnerLead[];
  clients?: Client[];
  partners?: ReferralPartner[];
  onRefresh: () => void;
  onConvertLead: (lead: PartnerLead) => void;
}

type FilterTab = "all" | "new_leads" | "demo" | "successful" | "rejected_cancelled";

export function LeadsTab({ leads, clients = [], partners = [], onRefresh, onConvertLead }: LeadsTabProps) {
  const [searchTerm, setSearchTerm] = useState("");
  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [exactStatusFilter, setExactStatusFilter] = useState<string>("all");
  const [viewingItem, setViewingItem] = useState<UnifiedLeadItem | null>(null);

  // Status update modal state
  const [selectedLead, setSelectedLead] = useState<PartnerLead | null>(null);
  const [newStatus, setNewStatus] = useState<DbLeadStatus>("new");
  const [adminNotes, setAdminNotes] = useState("");
  const [updating, setUpdating] = useState(false);

  const partnerById = useMemo(() => {
    const map = new Map<string, ReferralPartner>();
    partners.forEach((p) => map.set(p.id, p));
    return map;
  }, [partners]);

  // Unified and deduplicated leads + clients list
  const unifiedItems = useMemo<UnifiedLeadItem[]>(() => {
    const clientById = new Map<string, Client>();
    const clientByPhone = new Map<string, Client>();
    clients.forEach((c) => {
      clientById.set(c.id, c);
      const cleanP = (c.phone || "").replace(/\D/g, "").slice(-10);
      if (cleanP) clientByPhone.set(cleanP, c);
    });

    const processedClientIds = new Set<string>();
    const items: UnifiedLeadItem[] = [];

    // Process all partner leads
    leads.forEach((lead) => {
      const cleanP = (lead.phone || "").replace(/\D/g, "").slice(-10);
      const matchedClient: Client | undefined =
        (lead.converted_client_id ? clientById.get(lead.converted_client_id) : undefined) ??
        (cleanP ? clientByPhone.get(cleanP) : undefined);

      if (matchedClient) {
        processedClientIds.add(matchedClient.id);
      }

      const resolvedPartnerId = lead.partner_id || matchedClient?.partner_id || "";
      const resolvedPartnerName =
        lead.partner_name || partnerById.get(resolvedPartnerId)?.name;

      items.push({
        id: lead.id,
        leadId: lead.id,
        clientId: matchedClient?.id,
        shop_name: lead.shop_name,
        owner_name: lead.owner_name || matchedClient?.owner_name || "",
        phone: lead.phone,
        email: lead.email || matchedClient?.email,
        address: lead.address || lead.shop_address || matchedClient?.address,
        city: lead.city || matchedClient?.city,
        state: lead.state || matchedClient?.state,
        pincode: lead.pincode || matchedClient?.pincode,
        partner_id: resolvedPartnerId,
        partner_name: resolvedPartnerName,
        business_type: lead.business_type || matchedClient?.business_type,
        isClient: Boolean(matchedClient),
        leadStatus: toDbLeadStatus(lead.status || lead.follow_up_status),
        adminNotes: lead.admin_notes || matchedClient?.admin_notes,
        installationStatus: matchedClient?.installation_status,
        installationStageIdx: matchedClient ? resolveClientFiveStageIdx(matchedClient) : undefined,
        accountStatus: matchedClient?.account_status,
        googleMapsLink: lead.google_maps_link || undefined,
        createdAt: lead.created_at,
        originalLead: lead,
        originalClient: matchedClient,
      });
    });

    // Also include partner-referred clients that don't have an unlinked lead
    clients
      .filter((c) => c.partner_id && !processedClientIds.has(c.id))
      .forEach((c) => {
        const resolvedPartnerId = c.partner_id || "";
        items.push({
          id: c.id,
          clientId: c.id,
          shop_name: c.shop_name,
          owner_name: c.owner_name,
          phone: c.phone,
          email: c.email,
          address: c.address,
          city: c.city,
          state: c.state,
          pincode: c.pincode,
          partner_id: resolvedPartnerId,
          partner_name: partnerById.get(resolvedPartnerId)?.name,
          business_type: c.business_type || "Medical",
          isClient: true,
          leadStatus: "approved",
          adminNotes: c.admin_notes,
          installationStatus: c.installation_status,
          installationStageIdx: resolveClientFiveStageIdx(c),
          accountStatus: c.account_status,
          createdAt: c.created_at,
          originalClient: c,
        });
      });

    return items;
  }, [leads, clients, partnerById]);

  // Filter items based on current tab and search query
  const filteredItems = useMemo(() => {
    return unifiedItems.filter((item) => {
      const term = searchTerm.toLowerCase();
      const matchesSearch =
        item.shop_name.toLowerCase().includes(term) ||
        (item.owner_name && item.owner_name.toLowerCase().includes(term)) ||
        item.phone.includes(term) ||
        (item.email && item.email.toLowerCase().includes(term)) ||
        item.partner_id.toLowerCase().includes(term) ||
        (item.partner_name && item.partner_name.toLowerCase().includes(term)) ||
        (item.city && item.city.toLowerCase().includes(term)) ||
        (item.clientId && item.clientId.toLowerCase().includes(term)) ||
        (item.leadId && item.leadId.toLowerCase().includes(term));

      if (!matchesSearch) return false;

      if (exactStatusFilter !== "all" && item.leadStatus !== exactStatusFilter) {
        return false;
      }

      switch (filterTab) {
        case "new_leads":
          return !item.isClient && item.leadStatus === "new";
        case "demo":
          return (
            item.accountStatus === "demo" ||
            item.leadStatus === "demo_scheduled" ||
            item.leadStatus === "demo_completed"
          );
        case "successful":
          return (
            item.accountStatus === "active" ||
            (item.installationStageIdx !== undefined && item.installationStageIdx >= 4)
          );
        case "rejected_cancelled":
          return item.leadStatus === "rejected" || item.accountStatus === "cancelled";
        case "all":
        default:
          return true;
      }
    });
  }, [unifiedItems, searchTerm, filterTab, exactStatusFilter]);

  const openStatusModal = (item: UnifiedLeadItem) => {
    if (item.originalLead) {
      setSelectedLead(item.originalLead);
      setNewStatus(toDbLeadStatus(item.originalLead.status || item.originalLead.follow_up_status));
      setAdminNotes(item.originalLead.admin_notes || "");
    }
  };

  const handleSaveStatus = async () => {
    if (!selectedLead) return;
    setUpdating(true);
    try {
      await updateLeadFollowUp(selectedLead.id, newStatus, adminNotes);
      toast.success(`Updated status to "${toDisplayLeadStatus(newStatus)}" for ${selectedLead.shop_name}`);
      setSelectedLead(null);
      onRefresh();
    } catch (e: any) {
      toast.error(`Failed to update lead: ${e.message}`);
    } finally {
      setUpdating(false);
    }
  };

  const getLeadStatusBadge = (rawStatus?: string) => {
    const dbVal = toDbLeadStatus(rawStatus);
    const config = LEAD_STATUS_CONFIG[dbVal] || LEAD_STATUS_CONFIG.new;
    return <Badge className={config.badgeClass}>{config.label}</Badge>;
  };

  // Counts for each of the 5 filter tabs
  const tabCounts = useMemo(() => {
    return {
      all: unifiedItems.length,
      new_leads: unifiedItems.filter((i) => !i.isClient && i.leadStatus === "new").length,
      demo: unifiedItems.filter(
        (i) =>
          i.accountStatus === "demo" ||
          i.leadStatus === "demo_scheduled" ||
          i.leadStatus === "demo_completed"
      ).length,
      successful: unifiedItems.filter(
        (i) =>
          i.accountStatus === "active" ||
          (i.installationStageIdx !== undefined && i.installationStageIdx >= 4)
      ).length,
      rejected_cancelled: unifiedItems.filter(
        (i) => i.leadStatus === "rejected" || i.accountStatus === "cancelled"
      ).length,
    };
  }, [unifiedItems]);

  return (
    <div className="space-y-5 min-w-0">
      {/* Header & Description */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-[#08A66A]" />
            Partner Leads &amp; Referrals Management
          </h2>
          <p className="text-xs text-slate-500">
            Unified directory of partner-submitted prospective shop leads and converted client accounts.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={onRefresh}
          className="text-xs border-slate-200 hover:bg-slate-50 text-slate-700 h-9 gap-1.5 self-start sm:self-auto"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh Leads
        </Button>
      </div>

      {/* 5 Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200">
        <button
          onClick={() => setFilterTab("all")}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
            filterTab === "all"
              ? "bg-white text-slate-900 shadow-2xs font-bold"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          All ({tabCounts.all})
        </button>
        <button
          onClick={() => setFilterTab("new_leads")}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
            filterTab === "new_leads"
              ? "bg-white text-blue-700 shadow-2xs font-bold"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          New Leads ({tabCounts.new_leads})
        </button>
        <button
          onClick={() => setFilterTab("demo")}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
            filterTab === "demo"
              ? "bg-white text-purple-700 shadow-2xs font-bold"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          Demo ({tabCounts.demo})
        </button>
        <button
          onClick={() => setFilterTab("successful")}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
            filterTab === "successful"
              ? "bg-white text-emerald-700 shadow-2xs font-bold"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          Successful Customers ({tabCounts.successful})
        </button>
        <button
          onClick={() => setFilterTab("rejected_cancelled")}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
            filterTab === "rejected_cancelled"
              ? "bg-white text-rose-700 shadow-2xs font-bold"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          Rejected / Cancelled ({tabCounts.rejected_cancelled})
        </button>
      </div>

      {/* Search + Exact Status Filter */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1 min-w-0">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            placeholder="Search by lead name, interested shop, phone, email, city, partner, Lead ID..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-9 text-xs h-9"
          />
        </div>
        <Select value={exactStatusFilter} onValueChange={setExactStatusFilter}>
          <SelectTrigger className="w-full sm:w-48 h-9 text-xs bg-white">
            <SelectValue placeholder="Lead Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Lead Statuses</SelectItem>
            <SelectItem value="new">New</SelectItem>
            <SelectItem value="contacted">Contacted</SelectItem>
            <SelectItem value="demo_scheduled">Demo Scheduled</SelectItem>
            <SelectItem value="demo_completed">Demo Completed</SelectItem>
            <SelectItem value="approved">Approved / Converted</SelectItem>
            <SelectItem value="rejected">Rejected</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Unified List */}
      <div className="space-y-3">
        {filteredItems.length === 0 ? (
          <Card className="p-12 text-center border-dashed border-slate-200 bg-white">
            <Building2 className="h-8 w-8 text-slate-300 mx-auto mb-2" />
            <h3 className="text-sm font-semibold text-slate-700">No Records Found</h3>
            <p className="text-xs text-slate-400 mt-1">
              {searchTerm
                ? "Try adjusting search keywords or clearing the filter."
                : "Referral partners will submit prospective shop leads from their dashboard."}
            </p>
          </Card>
        ) : (
          filteredItems.map((item) => {
            const fullLocation = [item.city, item.state, item.pincode].filter(Boolean).join(", ");

            return (
              <Card
                key={item.id}
                className="border-slate-200/90 shadow-2xs hover:shadow-xs transition-shadow bg-white p-4"
              >
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                  {/* Left: Details */}
                  <div className="space-y-2 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {/* Distinction Badge: Client vs Lead */}
                      {item.isClient ? (
                        <Badge className="bg-emerald-100 text-emerald-800 border-0 text-[10px] font-bold">
                          ✓ Client: {item.clientId}
                        </Badge>
                      ) : (
                        <Badge className="bg-blue-100 text-blue-800 border-0 text-[10px] font-bold">
                          Lead: {item.leadId}
                        </Badge>
                      )}

                      <h3 className="text-sm font-bold text-slate-900">{item.shop_name}</h3>

                      {/* Status Badges */}
                      {item.isClient ? (
                        <>
                          {item.accountStatus && (
                            <Badge
                              className={`text-[10px] font-bold border-0 ${
                                item.accountStatus === "active"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : item.accountStatus === "demo"
                                  ? "bg-purple-100 text-purple-800"
                                  : "bg-rose-100 text-rose-800"
                              }`}
                            >
                              {item.accountStatus.toUpperCase()}
                            </Badge>
                          )}
                          {item.installationStageIdx !== undefined && (
                            <Badge variant="outline" className="text-[10px] bg-slate-50 text-slate-700 border-slate-300">
                              {item.installationStageIdx === 0
                                ? "Stage 0: Cancelled"
                                : `Stage ${item.installationStageIdx}/5 · ${
                                    INSTALLATION_PIPELINE_5_STAGES.find(
                                      (s) => s.idx === item.installationStageIdx
                                    )?.name || ""
                                  }`}
                            </Badge>
                          )}
                        </>
                      ) : (
                        getLeadStatusBadge(item.leadStatus)
                      )}

                      {item.business_type && (
                        <Badge variant="outline" className="text-[10px] text-slate-600 bg-slate-50 border-slate-200">
                          {item.business_type}
                        </Badge>
                      )}
                    </div>

                    {/* Contact & Location info */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 text-xs text-slate-600 pt-1">
                      <div className="flex items-center gap-1.5 font-medium">
                        <User className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span>{item.owner_name || "—"}</span>
                      </div>

                      <div className="flex items-center gap-1.5 font-medium">
                        <Phone className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <a href={`tel:${item.phone}`} className="hover:text-blue-600 font-mono">
                          {item.phone}
                        </a>
                      </div>

                      {item.email && (
                        <div className="flex items-center gap-1.5 font-medium truncate">
                          <Mail className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                          <span className="truncate">{item.email}</span>
                        </div>
                      )}

                      {fullLocation && (
                        <div className="flex items-center gap-1.5 text-slate-500 sm:col-span-2">
                          <MapPin className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                          <span>{fullLocation}</span>
                        </div>
                      )}
                    </div>

                    {/* Partner Attribution & Submitted Date */}
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 pt-1 border-t border-slate-100">
                      <span>
                        Partner:{" "}
                        <strong className="text-purple-700 font-mono font-semibold">
                          {item.partner_id || "Direct"}
                        </strong>
                        {item.partner_name && ` (${item.partner_name})`}
                      </span>

                      <span>•</span>
                      <span>Date: {new Date(item.createdAt).toLocaleDateString("en-IN")}</span>

                      {item.googleMapsLink && (
                        <>
                          <span>•</span>
                          <a
                            href={item.googleMapsLink}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[#1677D2] hover:underline flex items-center gap-1 font-semibold"
                          >
                            Google Maps <ExternalLink className="h-3 w-3" />
                          </a>
                        </>
                      )}
                    </div>

                    {/* Admin Notes */}
                    {item.adminNotes && (
                      <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-100 text-xs">
                        <p className="text-slate-600 text-[11px]">
                          <strong>Notes:</strong> {item.adminNotes}
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Right: Actions */}
                  <div className="flex flex-wrap sm:flex-col gap-2 shrink-0 md:min-w-[160px] justify-end">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setViewingItem(item)}
                      className="text-xs h-8 border-slate-200 hover:bg-slate-50 font-medium gap-1.5"
                    >
                      <Eye className="h-3.5 w-3.5 text-slate-500" />
                      View Details
                    </Button>

                    {item.originalLead && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openStatusModal(item)}
                        className="text-xs h-8 border-slate-300 font-medium"
                      >
                        Update Status &amp; Notes
                      </Button>
                    )}

                    {!item.isClient && item.originalLead && !item.originalLead.converted_client_id && (
                      <Button
                        size="sm"
                        onClick={() => onConvertLead(item.originalLead!)}
                        className="bg-[#08A66A] hover:bg-[#078d59] text-white text-xs h-8 font-semibold shadow-2xs"
                      >
                        <UserCheck className="h-3.5 w-3.5 mr-1" />
                        Convert to Client
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })
        )}
      </div>

      {/* Lead Details Modal */}
      {viewingItem && (
        <Dialog open={!!viewingItem} onOpenChange={(open) => !open && setViewingItem(null)}>
          <DialogContent className="max-w-lg w-[95vw] bg-white rounded-2xl">
            <DialogHeader>
              <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#08A66A]" />
                {viewingItem.shop_name}
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                {viewingItem.isClient
                  ? `Converted Shop Account (${viewingItem.clientId})`
                  : `Partner Lead (${viewingItem.leadId})`}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3 text-xs py-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Lead / Owner Name</div>
                  <div className="font-semibold text-slate-900 mt-0.5">{viewingItem.owner_name || "—"}</div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Interested Shop</div>
                  <div className="font-semibold text-slate-900 mt-0.5">{viewingItem.shop_name}</div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Mobile Number</div>
                  <div className="font-mono text-slate-800 mt-0.5">{viewingItem.phone}</div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Email Address</div>
                  <div className="text-slate-800 mt-0.5 break-all">{viewingItem.email || "—"}</div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">City &amp; Location</div>
                  <div className="text-slate-800 mt-0.5">
                    {[viewingItem.city, viewingItem.state, viewingItem.pincode].filter(Boolean).join(", ") || "—"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Assigned Partner</div>
                  <div className="font-semibold text-purple-700 mt-0.5">
                    {viewingItem.partner_id || "Direct"}
                    {viewingItem.partner_name ? ` (${viewingItem.partner_name})` : ""}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Status</div>
                  <div className="mt-0.5">{getLeadStatusBadge(viewingItem.leadStatus)}</div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Submitted Date</div>
                  <div className="text-slate-700 mt-0.5">
                    {new Date(viewingItem.createdAt).toLocaleString("en-IN")}
                  </div>
                </div>
              </div>

              {viewingItem.address && (
                <div className="p-3 rounded-xl border border-slate-200 bg-white">
                  <div className="text-[10px] font-bold uppercase text-slate-400">Shop Address</div>
                  <div className="text-slate-700 mt-0.5">{viewingItem.address}</div>
                </div>
              )}

              {viewingItem.adminNotes && (
                <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="text-[10px] font-bold uppercase text-slate-400">Admin Follow-Up Notes</div>
                  <div className="text-slate-700 mt-0.5 whitespace-pre-wrap">{viewingItem.adminNotes}</div>
                </div>
              )}
            </div>

            <DialogFooter className="gap-2 flex-wrap">
              {viewingItem.originalLead && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const orig = viewingItem;
                    setViewingItem(null);
                    openStatusModal(orig);
                  }}
                  className="text-xs h-8"
                >
                  Update Status
                </Button>
              )}
              {!viewingItem.isClient && viewingItem.originalLead && !viewingItem.originalLead.converted_client_id && (
                <Button
                  size="sm"
                  onClick={() => {
                    const lead = viewingItem.originalLead!;
                    setViewingItem(null);
                    onConvertLead(lead);
                  }}
                  className="bg-[#08A66A] hover:bg-[#078d59] text-white text-xs h-8 font-semibold"
                >
                  Convert to Client
                </Button>
              )}
              <Button size="sm" onClick={() => setViewingItem(null)} className="text-xs h-8">
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Status Update Modal */}
      {selectedLead && (
        <Dialog open={!!selectedLead} onOpenChange={(open) => !open && setSelectedLead(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="text-sm font-bold text-slate-900">
                Update Lead Status: {selectedLead.shop_name}
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                Admin controls for tracking partner leads and follow-up notes.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-2 text-xs">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Lead Status *</Label>
                <Select value={newStatus} onValueChange={(val: any) => setNewStatus(val as DbLeadStatus)}>
                  <SelectTrigger className="text-xs h-9">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="new">New (Awaiting Contact)</SelectItem>
                    <SelectItem value="contacted">Contacted (In Discussion)</SelectItem>
                    <SelectItem value="demo_scheduled">Demo Scheduled</SelectItem>
                    <SelectItem value="demo_completed">Demo Completed</SelectItem>
                    <SelectItem value="approved">Approved (Ready for Client Creation)</SelectItem>
                    <SelectItem value="rejected">Rejected (Not Interested / Ineligible)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Admin Follow-up Notes</Label>
                <Textarea
                  rows={4}
                  placeholder="Record summary of conversation, client interest, or follow-up details..."
                  value={adminNotes}
                  onChange={(e) => setAdminNotes(e.target.value)}
                  className="text-xs"
                />
              </div>
            </div>

            <DialogFooter className="gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSelectedLead(null)}
                className="text-xs h-8"
              >
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={handleSaveStatus}
                disabled={updating}
                className="bg-[#003B6F] hover:bg-[#002b52] text-white text-xs h-8 font-semibold"
              >
                {updating ? "Saving..." : "Save Status"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
