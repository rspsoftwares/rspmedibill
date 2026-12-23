import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import {
  FlaskConical,
  Search,
  PlusCircle,
  Save,
  Printer,
  Edit,
  Power,
  CheckCircle2,
  UserCheck,
  Settings2,
} from "lucide-react";
import type { ReceptionPatient } from "@/lib/reception-supabase";
import {
  createReceptionService,
  updateReceptionService,
  toggleReceptionServiceActive,
  createAdditionalServicesInvoice,
  getIstDateString,
} from "@/lib/reception-supabase";
import {
  type ReceptionService,
  type ReceptionSelectedServiceItem,
  type ReceptionInvoice,
  type ReceptionInvoiceItem,
  type ReceptionPaymentMode,
  calculatePaymentBreakdown,
  roundMoney,
} from "@/lib/reception-billing";

interface AdditionalServicesTabProps {
  tenantId: string;
  userName: string;
  patients: ReceptionPatient[];
  services: ReceptionService[];
  onServicesChanged: (services: ReceptionService[]) => void;
  onInvoiceCreated: (
    invoice: ReceptionInvoice,
    items: ReceptionInvoiceItem[],
    patient: ReceptionPatient,
    shouldPrint: boolean
  ) => void;
  onPrintExistingInvoice: (invoice: ReceptionInvoice, patient: ReceptionPatient) => void;
}

export function AdditionalServicesTab({
  tenantId,
  userName,
  patients,
  services,
  onServicesChanged,
  onInvoiceCreated,
  onPrintExistingInvoice,
}: AdditionalServicesTabProps) {
  const [patientQuery, setPatientQuery] = useState("");
  const [selectedPatient, setSelectedPatient] = useState<ReceptionPatient | null>(null);

  const [selectedMap, setSelectedMap] = useState<Record<string, { amount: string; quantity: number }>>({});
  const [paymentMode, setPaymentMode] = useState<ReceptionPaymentMode>("Cash");
  const [cashInput, setCashInput] = useState("");
  const [onlineInput, setOnlineInput] = useState("");
  const [txRef, setTxRef] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [lastSavedInvoice, setLastSavedInvoice] = useState<ReceptionInvoice | null>(null);

  // Add New Service inline/modal state
  const [addSvcOpen, setAddSvcOpen] = useState(false);
  const [manageSvcOpen, setManageSvcOpen] = useState(false);
  const [editingSvc, setEditingSvc] = useState<ReceptionService | null>(null);
  const [svcNameInput, setSvcNameInput] = useState("");
  const [svcDescInput, setSvcDescInput] = useState("");
  const [svcAmountInput, setSvcAmountInput] = useState("");
  const [svcEditableInput, setSvcEditableInput] = useState(true);
  const [savingSvc, setSavingSvc] = useState(false);

  const activeServices = useMemo(() => services.filter((s) => s.active), [services]);

  const matchingPatients = useMemo(() => {
    const q = patientQuery.trim().toLowerCase();
    if (!q) return patients.slice(0, 8);
    return patients
      .filter(
        (p) =>
          p.patient_name.toLowerCase().includes(q) ||
          p.uhid.toLowerCase().includes(q) ||
          (p.mobile_number || "").toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [patients, patientQuery]);

  const selectedItems: ReceptionSelectedServiceItem[] = useMemo(() => {
    return activeServices
      .filter((s) => Boolean(selectedMap[s.id]))
      .map((s) => {
        const entry = selectedMap[s.id];
        return {
          service_id: s.id,
          service_name: s.service_name,
          service_category: s.service_category,
          amount: Math.max(0, Number(entry.amount) || 0),
          quantity: Math.max(1, entry.quantity || 1),
        };
      });
  }, [activeServices, selectedMap]);

  const totalAmount = useMemo(
    () => roundMoney(selectedItems.reduce((sum, item) => sum + item.amount * item.quantity, 0)),
    [selectedItems]
  );

  const paymentSummary = useMemo(() => {
    const cashVal =
      paymentMode === "Cash"
        ? cashInput === ""
          ? totalAmount
          : Number(cashInput)
        : paymentMode === "Split"
        ? Number(cashInput) || 0
        : 0;
    const onlineVal =
      paymentMode === "Online"
        ? onlineInput === ""
          ? totalAmount
          : Number(onlineInput)
        : paymentMode === "Split"
        ? Number(onlineInput) || 0
        : 0;

    return calculatePaymentBreakdown({
      totalAmount,
      paymentMode,
      cashAmount: cashVal,
      onlineAmount: onlineVal,
      transactionRef: txRef,
    });
  }, [totalAmount, paymentMode, cashInput, onlineInput, txRef]);

  const toggleService = (svc: ReceptionService) => {
    setLastSavedInvoice(null);
    setIdempotencyKey(crypto.randomUUID());
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[svc.id]) {
        delete next[svc.id];
      } else {
        next[svc.id] = { amount: String(svc.default_amount), quantity: 1 };
      }
      return next;
    });
  };

  const handleSaveServiceMaster = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSvc(true);
    try {
      if (editingSvc) {
        const updated = await updateReceptionService(editingSvc.id, tenantId, {
          serviceName: svcNameInput,
          description: svcDescInput,
          defaultAmount: Number(svcAmountInput) || 0,
          allowAmountEdit: svcEditableInput,
        });
        onServicesChanged(services.map((s) => (s.id === updated.id ? updated : s)));
        toast.success(`Updated service "${updated.service_name}".`);
      } else {
        const created = await createReceptionService({
          tenantId,
          serviceName: svcNameInput,
          description: svcDescInput,
          defaultAmount: Number(svcAmountInput) || 0,
          allowAmountEdit: svcEditableInput,
          createdBy: userName,
        });
        onServicesChanged([...services, created].sort((a, b) => a.service_name.localeCompare(b.service_name)));
        setSelectedMap((prev) => ({
          ...prev,
          [created.id]: { amount: String(created.default_amount), quantity: 1 },
        }));
        toast.success(`Added service "${created.service_name}".`);
      }
      setAddSvcOpen(false);
      setEditingSvc(null);
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSavingSvc(false);
    }
  };

  const handleToggleMasterActive = async (svc: ReceptionService) => {
    try {
      const updated = await toggleReceptionServiceActive(svc.id, tenantId, !svc.active);
      onServicesChanged(services.map((s) => (s.id === updated.id ? updated : s)));
      toast.success(`${updated.service_name} is now ${updated.active ? "Active" : "Inactive"}.`);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleSaveBill = async (shouldPrint: boolean) => {
    if (!selectedPatient) {
      toast.error("Please search and select an existing patient first.");
      return;
    }
    if (selectedItems.length === 0) {
      toast.error("Please select at least one additional service.");
      return;
    }
    if (!paymentSummary.valid) {
      toast.error(paymentSummary.error || "Invalid payment details.");
      return;
    }

    setSaving(true);
    try {
      const { invoice, duplicatePrevented } = await createAdditionalServicesInvoice({
        tenantId,
        patientId: selectedPatient.id,
        invoiceDate: getIstDateString(),
        services: selectedItems,
        paymentMode,
        cashAmount: paymentSummary.cashAmount,
        onlineAmount: paymentSummary.onlineAmount,
        transactionRef: txRef,
        idempotencyKey,
        notes,
        createdBy: userName,
      });

      const syntheticItems: ReceptionInvoiceItem[] = selectedItems.map((it, i) => ({
        id: `${invoice.id}-item-${i}`,
        tenant_id: tenantId,
        invoice_id: invoice.id,
        item_type: "additional_service",
        service_id: it.service_id,
        item_name: it.service_name,
        service_category: it.service_category,
        unit_amount: it.amount,
        quantity: it.quantity,
        line_total: roundMoney(it.amount * it.quantity),
        created_at: invoice.created_at,
      }));

      setLastSavedInvoice(invoice);
      if (duplicatePrevented) {
        toast.info(`Invoice ${invoice.invoice_number} was already saved.`);
      } else {
        toast.success(`Saved Additional Services Invoice ${invoice.invoice_number} (₹${invoice.total_amount.toFixed(2)})`);
        onInvoiceCreated(invoice, syntheticItems, selectedPatient, shouldPrint);
      }

      if (shouldPrint && duplicatePrevented) {
        onPrintExistingInvoice(invoice, selectedPatient);
      }
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleResetBill = () => {
    setSelectedMap({});
    setCashInput("");
    setOnlineInput("");
    setTxRef("");
    setNotes("");
    setLastSavedInvoice(null);
    setIdempotencyKey(crypto.randomUUID());
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 print:hidden">
      {/* Left: Patient Search & Selection */}
      <div className="lg:col-span-5 space-y-4">
        <Card className="border-slate-200 shadow-xs">
          <CardHeader className="py-3 px-4 border-b border-slate-100">
            <CardTitle className="text-sm font-bold text-[#0B2545] flex items-center gap-2">
              <Search className="h-4 w-4 text-blue-600" />
              1. Select Existing Patient (UHID / Mobile / Name)
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 space-y-3 text-xs">
            <Input
              value={patientQuery}
              onChange={(e) => setPatientQuery(e.target.value)}
              placeholder="Type UHID, 10-digit mobile, or patient name..."
              className="text-xs"
            />

            {selectedPatient && (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-emerald-900 flex items-center gap-1.5">
                    <UserCheck className="h-4 w-4 text-emerald-700" />
                    {selectedPatient.patient_name}
                  </span>
                  <Badge className="bg-emerald-700 text-white font-mono text-[10px]">
                    {selectedPatient.uhid}
                  </Badge>
                </div>
                <div className="text-[11px] text-emerald-800">
                  {selectedPatient.age} {selectedPatient.age_unit} / {selectedPatient.gender} • Ph:{" "}
                  {selectedPatient.mobile_number || "—"}
                </div>
                {selectedPatient.address && (
                  <div className="text-[11px] text-emerald-700">{selectedPatient.address}</div>
                )}
              </div>
            )}

            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {matchingPatients.length === 0 ? (
                <div className="p-4 text-center text-slate-400">No matching patients found.</div>
              ) : (
                matchingPatients.map((p) => {
                  const isSel = selectedPatient?.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setSelectedPatient(p);
                        handleResetBill();
                      }}
                      className={`w-full text-left p-2.5 flex items-center justify-between hover:bg-blue-50/70 transition cursor-pointer ${
                        isSel ? "bg-blue-50 border-l-4 border-l-blue-600" : ""
                      }`}
                    >
                      <div>
                        <div className="font-bold text-slate-900">{p.patient_name}</div>
                        <div className="text-[11px] text-slate-500">
                          {p.mobile_number || "No Mobile"} • {p.age} {p.age_unit?.[0]} / {p.gender}
                        </div>
                      </div>
                      <span className="font-mono text-[11px] font-semibold text-blue-700">{p.uhid}</span>
                    </button>
                  );
                })
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              Linked directly to the patient&apos;s existing UHID. Does not create a new OP visit or change daily token numbers.
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Right: Additional Services Selection & Billing */}
      <div className="lg:col-span-7 space-y-4">
        <Card className="border-slate-200 shadow-xs">
          <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-sm font-bold text-[#0B2545] flex items-center gap-2">
              <FlaskConical className="h-4 w-4 text-blue-600" />
              2. Select Additional Services &amp; Payment
            </CardTitle>
            <div className="flex gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-xs gap-1"
                onClick={() => setManageSvcOpen(true)}
              >
                <Settings2 className="h-3.5 w-3.5" />
                Manage
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-xs gap-1 border-blue-200 text-blue-700 bg-blue-50"
                onClick={() => {
                  setEditingSvc(null);
                  setSvcNameInput("");
                  setSvcDescInput("");
                  setSvcAmountInput("");
                  setSvcEditableInput(true);
                  setAddSvcOpen(true);
                }}
              >
                <PlusCircle className="h-3.5 w-3.5" />
                Add New Service
              </Button>
            </div>
          </CardHeader>
          <CardContent className="p-4 space-y-4 text-xs">
            {/* Service List */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {activeServices.map((svc) => {
                const entry = selectedMap[svc.id];
                const checked = Boolean(entry);
                return (
                  <div
                    key={svc.id}
                    className={`p-2.5 rounded-lg border transition ${
                      checked ? "border-blue-400 bg-blue-50/50" : "border-slate-200 bg-white"
                    }`}
                  >
                    <label className="flex items-center justify-between gap-2 cursor-pointer">
                      <span className="flex items-center gap-2 font-semibold text-slate-800">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleService(svc)}
                        />
                        {svc.service_name}
                      </span>
                      {!checked && (
                        <span className="font-bold text-slate-600">₹{Number(svc.default_amount).toFixed(2)}</span>
                      )}
                    </label>
                    {checked && (
                      <div className="mt-2 flex items-center gap-2">
                        <Label className="text-[10px] text-slate-500">Amount (₹)</Label>
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          value={entry.amount}
                          disabled={!svc.allow_amount_edit}
                          onChange={(e) =>
                            setSelectedMap((prev) => ({
                              ...prev,
                              [svc.id]: { ...prev[svc.id], amount: e.target.value },
                            }))
                          }
                          className="h-7 text-xs font-bold bg-white"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Payment Section */}
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="text-xs font-bold text-[#0B2545]">Payment Mode</Label>
                <div className="flex gap-1.5">
                  {(["Cash", "Online", "Split"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        setPaymentMode(mode);
                        setCashInput("");
                        setOnlineInput("");
                      }}
                      className={`px-3 py-1 rounded-md text-xs font-bold border cursor-pointer ${
                        paymentMode === mode
                          ? "bg-[#0B2545] text-white border-[#0B2545]"
                          : "bg-white text-slate-600 border-slate-200"
                      }`}
                    >
                      {mode === "Split" ? "Split Payment" : mode}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {(paymentMode === "Cash" || paymentMode === "Split") && (
                  <div>
                    <Label className="text-[11px] font-semibold">Cash Amount (₹)</Label>
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      value={cashInput}
                      placeholder={paymentMode === "Cash" ? String(totalAmount) : "0"}
                      onChange={(e) => setCashInput(e.target.value)}
                      className="h-8 text-xs mt-1 bg-white"
                    />
                  </div>
                )}
                {(paymentMode === "Online" || paymentMode === "Split") && (
                  <div>
                    <Label className="text-[11px] font-semibold">Online Amount (₹)</Label>
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      value={onlineInput}
                      placeholder={paymentMode === "Online" ? String(totalAmount) : "0"}
                      onChange={(e) => setOnlineInput(e.target.value)}
                      className="h-8 text-xs mt-1 bg-white"
                    />
                  </div>
                )}
                {(paymentMode === "Online" || paymentMode === "Split") && (
                  <div>
                    <Label className="text-[11px] font-semibold">Transaction Ref</Label>
                    <Input
                      value={txRef}
                      onChange={(e) => setTxRef(e.target.value)}
                      placeholder="UPI / Txn ID"
                      className="h-8 text-xs mt-1 bg-white"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                <div className="space-x-3">
                  <span>
                    Total: <strong className="text-sm text-[#0B2545]">₹{totalAmount.toFixed(2)}</strong>
                  </span>
                  <span>
                    Paid: <strong className="text-emerald-700">₹{paymentSummary.paidAmount.toFixed(2)}</strong>
                  </span>
                  <span>
                    Balance: <strong className="text-rose-600">₹{paymentSummary.balanceAmount.toFixed(2)}</strong>
                  </span>
                </div>
                <Badge
                  variant="outline"
                  className={
                    paymentSummary.paymentStatus === "Paid"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : paymentSummary.paymentStatus === "Partially Paid"
                      ? "bg-amber-50 text-amber-700 border-amber-200"
                      : "bg-rose-50 text-rose-700 border-rose-200"
                  }
                >
                  {paymentSummary.paymentStatus}
                </Badge>
              </div>
              {!paymentSummary.valid && paymentSummary.error && (
                <div className="text-rose-600 font-semibold text-[11px]">{paymentSummary.error}</div>
              )}
            </div>

            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional remarks / test notes..."
              className="text-xs"
            />

            {lastSavedInvoice && (
              <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-semibold">
                  <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                  Saved Invoice {lastSavedInvoice.invoice_number}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs bg-white"
                  onClick={handleResetBill}
                >
                  New Service Bill
                </Button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                type="button"
                size="sm"
                onClick={() => handleSaveBill(false)}
                disabled={saving}
                className="gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? "Saving..." : "Save Invoice"}
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => handleSaveBill(true)}
                disabled={saving}
                className="gap-1.5 bg-[#00A86B] hover:bg-[#00945E] text-white"
              >
                <Printer className="h-3.5 w-3.5" />
                Save &amp; Print
              </Button>
              {lastSavedInvoice && selectedPatient && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onPrintExistingInvoice(lastSavedInvoice, selectedPatient)}
                  className="gap-1.5"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Print Invoice
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Add / Edit Service Modal */}
      <Dialog open={addSvcOpen} onOpenChange={setAddSvcOpen}>
        <DialogContent className="sm:max-w-md print:hidden">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-[#0B2545]">
              {editingSvc ? "Edit Service" : "Add New Service"}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveServiceMaster} className="space-y-3 text-xs">
            <div>
              <Label className="text-xs font-semibold">Service Name *</Label>
              <Input
                value={svcNameInput}
                onChange={(e) => setSvcNameInput(e.target.value)}
                placeholder="e.g. Blood Pressure Check, Nebulization"
                className="mt-1 text-xs"
                required
              />
            </div>
            <div>
              <Label className="text-xs font-semibold">Default Amount (₹) *</Label>
              <Input
                type="number"
                min={0}
                step="0.01"
                value={svcAmountInput}
                onChange={(e) => setSvcAmountInput(e.target.value)}
                placeholder="e.g. 150"
                className="mt-1 text-xs"
                required
              />
            </div>
            <div>
              <Label className="text-xs font-semibold">Service Description (Optional)</Label>
              <Input
                value={svcDescInput}
                onChange={(e) => setSvcDescInput(e.target.value)}
                placeholder="Brief test or service notes..."
                className="mt-1 text-xs"
              />
            </div>
            <label className="flex items-center gap-2 cursor-pointer font-medium">
              <input
                type="checkbox"
                checked={svcEditableInput}
                onChange={(e) => setSvcEditableInput(e.target.checked)}
              />
              Allow editing amount during billing
            </label>
            <DialogFooter className="gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setAddSvcOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" className="bg-blue-600 text-white" disabled={savingSvc}>
                {savingSvc ? "Saving..." : "Save Service"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Manage Services Modal */}
      <Dialog open={manageSvcOpen} onOpenChange={setManageSvcOpen}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto print:hidden">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-[#0B2545]">
              Manage Additional Services
            </DialogTitle>
          </DialogHeader>
          <div className="divide-y divide-slate-100 text-xs">
            {services.map((svc) => (
              <div key={svc.id} className="py-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-slate-900">{svc.service_name}</div>
                  <div className="text-[11px] text-slate-500">
                    ₹{Number(svc.default_amount).toFixed(2)} •{" "}
                    {svc.allow_amount_edit ? "Editable" : "Fixed"} •{" "}
                    <span className={svc.active ? "text-emerald-700 font-semibold" : "text-slate-400"}>
                      {svc.active ? "Active" : "Inactive"}
                    </span>
                  </div>
                </div>
                <div className="flex gap-1">
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                    onClick={() => {
                      setEditingSvc(svc);
                      setSvcNameInput(svc.service_name);
                      setSvcDescInput(svc.description || "");
                      setSvcAmountInput(String(svc.default_amount));
                      setSvcEditableInput(svc.allow_amount_edit);
                      setManageSvcOpen(false);
                      setAddSvcOpen(true);
                    }}
                  >
                    <Edit className="h-3.5 w-3.5 text-blue-600" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                    onClick={() => handleToggleMasterActive(svc)}
                  >
                    <Power className={`h-3.5 w-3.5 ${svc.active ? "text-amber-600" : "text-emerald-600"}`} />
                  </Button>
                </div>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setManageSvcOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
