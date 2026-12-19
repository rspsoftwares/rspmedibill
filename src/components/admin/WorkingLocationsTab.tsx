import React, { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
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
  MapPin,
  Plus,
  Search,
  Edit3,
  Power,
  Users2,
  Building2,
  CheckCircle2,
  XCircle,
  RefreshCw,
} from "lucide-react";
import {
  type WorkingLocation,
  type ReferralPartner,
  type Client,
  addWorkingLocation,
  updateWorkingLocation,
  toggleWorkingLocationStatus,
} from "@/lib/admin-partner-supabase";
import { computeWorkingLocationMetrics } from "@/lib/superadmin-dashboard";
import { toast } from "sonner";

interface WorkingLocationsTabProps {
  locations: WorkingLocation[];
  partners: ReferralPartner[];
  clients: Client[];
  onRefresh: () => void;
}

export function WorkingLocationsTab({
  locations,
  partners,
  clients,
  onRefresh,
}: WorkingLocationsTabProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [actionError, setActionError] = useState<string | null>(null);

  // Add Location modal/form state
  const [addOpen, setAddOpen] = useState(false);
  const [city, setCity] = useState("");
  const [stateName, setStateName] = useState("Andhra Pradesh");
  const [adding, setAdding] = useState(false);

  // Edit Location modal state
  const [editingLoc, setEditingLoc] = useState<WorkingLocation | null>(null);
  const [editCity, setEditCity] = useState("");
  const [editState, setEditState] = useState("");
  const [editActive, setEditActive] = useState(true);
  const [savingEdit, setSavingEdit] = useState(false);

  // Confirm status toggle modal
  const [togglingLoc, setTogglingLoc] = useState<WorkingLocation | null>(null);
  const [togglingLoading, setTogglingLoading] = useState(false);

  const locationStats = useMemo(
    () => computeWorkingLocationMetrics(locations, partners, clients),
    [locations, partners, clients]
  );

  const summary = useMemo(() => {
    const activeCount = locations.filter((l) => l.active).length;
    const inactiveCount = locations.length - activeCount;
    const totalReferredShops = locationStats.reduce((sum, s) => sum + s.referredShopsCount, 0);
    return {
      total: locations.length,
      active: activeCount,
      inactive: inactiveCount,
      totalReferredShops,
    };
  }, [locations, locationStats]);

  const filteredStats = useMemo(() => {
    const q = search.trim().toLowerCase();
    return locationStats.filter((item) => {
      if (statusFilter === "active" && !item.location.active) return false;
      if (statusFilter === "inactive" && item.location.active) return false;
      if (!q) return true;
      return (
        item.location.city.toLowerCase().includes(q) ||
        item.location.state.toLowerCase().includes(q) ||
        item.location.id.toLowerCase().includes(q) ||
        item.assignedPartners.some(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            p.id.toLowerCase().includes(q)
        )
      );
    });
  }, [locationStats, search, statusFilter]);

  const handleAddLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCity = city.trim();
    const cleanState = stateName.trim();
    if (!cleanCity || !cleanState) {
      toast.error("City and State are required.");
      return;
    }

    const duplicate = locations.some(
      (l) =>
        l.city.trim().toLowerCase() === cleanCity.toLowerCase() &&
        l.state.trim().toLowerCase() === cleanState.toLowerCase()
    );
    if (duplicate) {
      toast.error(`${cleanCity}, ${cleanState} is already in Working Locations.`);
      return;
    }

    setAdding(true);
    setActionError(null);
    try {
      await addWorkingLocation(cleanCity, cleanState, "Main Admin");
      toast.success(`Added ${cleanCity}, ${cleanState} to Working Locations.`);
      setCity("");
      setAddOpen(false);
      onRefresh();
    } catch (err: any) {
      const msg = err?.message || "Failed to add working location.";
      setActionError(msg);
      toast.error(msg);
    } finally {
      setAdding(false);
    }
  };

  const openEditModal = (loc: WorkingLocation) => {
    setEditingLoc(loc);
    setEditCity(loc.city);
    setEditState(loc.state);
    setEditActive(loc.active);
    setActionError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLoc) return;
    setSavingEdit(true);
    setActionError(null);
    try {
      await updateWorkingLocation(
        editingLoc.id,
        { city: editCity, state: editState, active: editActive },
        "Main Admin"
      );
      toast.success(`Updated working location ${editCity}, ${editState}.`);
      setEditingLoc(null);
      onRefresh();
    } catch (err: any) {
      const msg = err?.message || "Failed to update working location.";
      setActionError(msg);
      toast.error(msg);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmToggle = async () => {
    if (!togglingLoc) return;
    const nextActive = !togglingLoc.active;
    setTogglingLoading(true);
    setActionError(null);
    try {
      await toggleWorkingLocationStatus(togglingLoc.id, nextActive, "Main Admin");
      toast.success(
        `${togglingLoc.city} is now ${nextActive ? "Active" : "Inactive"}.`
      );
      setTogglingLoc(null);
      onRefresh();
    } catch (err: any) {
      const msg = err?.message || "Failed to toggle working location status.";
      setActionError(msg);
      toast.error(msg);
    } finally {
      setTogglingLoading(false);
    }
  };

  return (
    <div className="space-y-5 min-w-0">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <MapPin className="h-5 w-5 text-[#003B6F]" />
            Working Locations &amp; Service Regions
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage pharmacy service territories, referral partner coverage (`working_locations`), and regional shop counts.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={onRefresh}
            className="text-xs border-slate-200 hover:bg-slate-50 text-slate-700 h-9 gap-1.5"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
          <Button
            size="sm"
            onClick={() => setAddOpen(true)}
            className="bg-[#003B6F] hover:bg-[#002a50] text-white text-xs font-semibold h-9 gap-1.5 shadow-xs"
          >
            <Plus className="h-4 w-4" /> Add Working Location
          </Button>
        </div>
      </div>

      {actionError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          {actionError}
        </div>
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="border-slate-200 shadow-2xs bg-white">
          <CardContent className="p-3.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Total Locations
            </span>
            <div className="text-2xl font-extrabold text-slate-900 mt-0.5 tabular-nums">
              {summary.total}
            </div>
          </CardContent>
        </Card>
        <Card className="border-slate-200 shadow-2xs bg-white">
          <CardContent className="p-3.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600">
              Active Territories
            </span>
            <div className="text-2xl font-extrabold text-emerald-700 mt-0.5 tabular-nums">
              {summary.active}
            </div>
          </CardContent>
        </Card>
        <Card className="border-slate-200 shadow-2xs bg-white">
          <CardContent className="p-3.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Inactive Territories
            </span>
            <div className="text-2xl font-extrabold text-slate-600 mt-0.5 tabular-nums">
              {summary.inactive}
            </div>
          </CardContent>
        </Card>
        <Card className="border-slate-200 shadow-2xs bg-white">
          <CardContent className="p-3.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-blue-600">
              Partner-Referred Shops
            </span>
            <div className="text-2xl font-extrabold text-[#003B6F] mt-0.5 tabular-nums">
              {summary.totalReferredShops}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Search & Status Filter */}
      <Card className="border-slate-200 shadow-2xs bg-white">
        <CardContent className="p-3.5 flex flex-col sm:flex-row items-center gap-3">
          <div className="relative flex-1 w-full">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Search by city, state, location ID, or assigned partner..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 text-xs h-9"
            />
          </div>
          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as any)}>
            <SelectTrigger className="text-xs h-9 w-full sm:w-44">
              <SelectValue placeholder="Status Filter" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              <SelectItem value="active">Active Only</SelectItem>
              <SelectItem value="inactive">Inactive Only</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      {/* Locations Table */}
      <Card className="border-slate-200 shadow-xs bg-white overflow-hidden min-w-0">
        <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-row items-center justify-between">
          <CardTitle className="text-xs font-bold text-slate-700 uppercase tracking-wider">
            Service Locations ({filteredStats.length} of {locations.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto max-w-full">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 font-bold uppercase tracking-wider text-[10px] border-b border-slate-200">
                <tr>
                  <th className="p-3.5 pl-5">Location</th>
                  <th className="p-3.5">Assigned Referral Partners</th>
                  <th className="p-3.5">Referred Shops</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 pr-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStats.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-10 text-center text-slate-400">
                      <MapPin className="h-8 w-8 mx-auto mb-2 text-slate-300" />
                      <p className="font-semibold text-slate-600">
                        {search || statusFilter !== "all"
                          ? "No working locations match the current filter."
                          : "No working locations configured yet."}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Click &ldquo;Add Working Location&rdquo; to register cities for referral partner onboarding.
                      </p>
                    </td>
                  </tr>
                ) : (
                  filteredStats.map(({ location: loc, assignedPartners, referredShopsCount, totalCityShopsCount }) => (
                    <tr key={loc.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="p-3.5 pl-5">
                        <div className="font-bold text-slate-900 text-sm flex items-center gap-1.5">
                          <MapPin className="h-3.5 w-3.5 text-[#00A86B] shrink-0" />
                          <span>{loc.city}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {loc.state} · <span className="font-mono text-[10px] text-slate-400">{loc.id}</span>
                        </div>
                      </td>

                      <td className="p-3.5">
                        {assignedPartners.length === 0 ? (
                          <span className="text-[11px] text-slate-400 italic">No partner assigned</span>
                        ) : (
                          <div className="flex flex-wrap gap-1.5 max-w-xs">
                            {assignedPartners.map((p) => (
                              <Badge
                                key={p.id}
                                variant="outline"
                                className="bg-blue-50/70 text-[#003B6F] border-blue-200 text-[10px] font-semibold gap-1"
                              >
                                <Users2 className="h-2.5 w-2.5" />
                                {p.name} ({p.id})
                              </Badge>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="p-3.5">
                        <div className="flex items-center gap-1.5 font-bold text-slate-900">
                          <Building2 className="h-3.5 w-3.5 text-slate-400" />
                          <span>{referredShopsCount} referred</span>
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          {totalCityShopsCount} total registered shops
                        </div>
                      </td>

                      <td className="p-3.5">
                        {loc.active ? (
                          <Badge className="bg-emerald-100 text-emerald-800 border-0 text-[10px] font-bold gap-1">
                            <CheckCircle2 className="h-3 w-3" /> Active
                          </Badge>
                        ) : (
                          <Badge className="bg-slate-200 text-slate-700 border-0 text-[10px] font-bold gap-1">
                            <XCircle className="h-3 w-3" /> Inactive
                          </Badge>
                        )}
                      </td>

                      <td className="p-3.5 pr-5 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openEditModal(loc)}
                            className="h-7 px-2.5 text-xs border-slate-200 hover:bg-slate-50 gap-1"
                          >
                            <Edit3 className="h-3 w-3" /> Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setTogglingLoc(loc)}
                            className={`h-7 px-2.5 text-xs gap-1 ${
                              loc.active
                                ? "text-rose-700 border-rose-200 hover:bg-rose-50"
                                : "text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                            }`}
                          >
                            <Power className="h-3 w-3" />
                            {loc.active ? "Deactivate" : "Activate"}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Add Working Location Dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-w-md w-[95vw] bg-white rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <MapPin className="h-4 w-4 text-[#003B6F]" />
              Add Working Location
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Register a new city/district territory for RSP MediBill field operations.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAddLocation} className="space-y-3 text-xs py-1">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">City Name *</Label>
              <Input
                placeholder="e.g. Anantapur, Hindupur, Bengaluru"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                required
                className="text-xs h-9"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">State *</Label>
              <Input
                placeholder="e.g. Andhra Pradesh or Karnataka"
                value={stateName}
                onChange={(e) => setStateName(e.target.value)}
                required
                className="text-xs h-9"
              />
            </div>
            <DialogFooter className="pt-2 gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAddOpen(false)}
                className="text-xs h-8"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={adding}
                className="bg-[#003B6F] hover:bg-[#002a50] text-white text-xs h-8 font-semibold"
              >
                {adding ? "Adding..." : "Save Location"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit Working Location Dialog */}
      <Dialog open={!!editingLoc} onOpenChange={(open) => !open && setEditingLoc(null)}>
        <DialogContent className="max-w-md w-[95vw] bg-white rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Edit3 className="h-4 w-4 text-[#003B6F]" />
              Edit Working Location
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Location ID: {editingLoc?.id}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveEdit} className="space-y-3 text-xs py-1">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">City Name *</Label>
              <Input
                value={editCity}
                onChange={(e) => setEditCity(e.target.value)}
                required
                className="text-xs h-9"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">State *</Label>
              <Input
                value={editState}
                onChange={(e) => setEditState(e.target.value)}
                required
                className="text-xs h-9"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Status</Label>
              <Select
                value={editActive ? "active" : "inactive"}
                onValueChange={(val) => setEditActive(val === "active")}
              >
                <SelectTrigger className="text-xs h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="inactive">Inactive</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <DialogFooter className="pt-2 gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setEditingLoc(null)}
                className="text-xs h-8"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={savingEdit}
                className="bg-[#00A86B] hover:bg-[#008f5a] text-white text-xs h-8 font-bold"
              >
                {savingEdit ? "Saving..." : "Update Location"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Confirm Activate/Deactivate Dialog */}
      <Dialog open={!!togglingLoc} onOpenChange={(open) => !open && setTogglingLoc(null)}>
        <DialogContent className="max-w-sm w-[95vw] bg-white rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900">
              {togglingLoc?.active ? "Deactivate Working Location?" : "Activate Working Location?"}
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-600 pt-1">
              {togglingLoc?.active
                ? `Deactivating "${togglingLoc.city}, ${togglingLoc.state}" hides it from new territory assignments while preserving existing partner and shop records.`
                : `Activating "${togglingLoc?.city}, ${togglingLoc?.state}" enables it for field operations and referral assignments.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 pt-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setTogglingLoc(null)}
              disabled={togglingLoading}
              className="text-xs h-8"
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleConfirmToggle}
              disabled={togglingLoading}
              className={`text-white text-xs h-8 font-bold ${
                togglingLoc?.active
                  ? "bg-rose-600 hover:bg-rose-700"
                  : "bg-[#00A86B] hover:bg-[#008f5a]"
              }`}
            >
              {togglingLoading
                ? "Updating..."
                : togglingLoc?.active
                ? "Confirm Deactivate"
                : "Confirm Activate"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
