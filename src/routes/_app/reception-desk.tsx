import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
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
  ClipboardList,
  Search,
  Bell,
  Settings,
  UserPlus,
  Users,
  CalendarClock,
  FileBarChart2,
  Stethoscope,
  RefreshCw,
  Printer,
  Eye,
  RotateCcw,
  PlusCircle,
  Save,
  Download,
  ChevronLeft,
  ChevronRight,
  Edit,
  Trash2,
  Power,
  FlaskConical,
  IndianRupee,
  Receipt,
  UserCheck,
} from "lucide-react";
import { useTenant } from "@/lib/tenant";
import { getUser } from "@/lib/auth";
import { useStore } from "@/lib/store";
import { printReceipt } from "@/lib/print";
import {
  type ReceptionHospitalSettings,
  type ReceptionPatient,
  type ReceptionVisit,
  type ReceptionDoctor,
  type ReceptionGender,
  type ReceptionAgeUnit,
  type ReceptionOpType,
  createDefaultHospitalSettings,
  fetchReceptionHospitalSettings,
  fetchReceptionPatients,
  fetchReceptionVisits,
  fetchReceptionDoctors,
  fetchReceptionServices,
  seedDefaultReceptionServices,
  createReceptionService,
  fetchReceptionInvoices,
  fetchReceptionInvoiceItems,
  createReceptionDoctor,
  updateReceptionDoctor,
  toggleReceptionDoctorActive,
  deleteReceptionDoctor,
  fetchNextUhidFromServer,
  getReceptionAssetSignedUrl,
  getIstDateString,
  getIstTimeString,
  formatSuggestedUhid,
  validateReceptionRegistrationInput,
  registerPatientAndVisitWithBilling,
  createFollowUpOpVisit,
} from "@/lib/reception-supabase";
import {
  type ReceptionService,
  type ReceptionSelectedServiceItem,
  type ReceptionInvoice,
  type ReceptionInvoiceItem,
  type ReceptionPaymentMode,
  calculatePaymentBreakdown,
  computeNextDailyTokenPreview,
  buildReceptionSaleAdapter,
  roundMoney,
} from "@/lib/reception-billing";
import { printReceptionOPForm } from "@/components/reception/ReceptionOPPrintTemplate";
import { HospitalSettingsModal } from "@/components/reception/HospitalSettingsModal";
import { AdditionalServicesTab } from "@/components/reception/AdditionalServicesTab";
import { ReceptionReportsTab } from "@/components/reception/ReceptionReportsTab";
import { ReceptionVisitsSummaryCard } from "@/components/reception/ReceptionVisitsSummaryCard";

export const Route = createFileRoute("/_app/reception-desk")({
  head: () => ({
    meta: [
      { title: "Reception Desk · RSP MediBill" },
      { name: "description", content: "Patient registration, OP token queue, doctors, and direct A4 OP printing." },
    ],
  }),
  component: ReceptionDeskPage,
});

type DeskTab = "registration" | "services" | "patients" | "visits" | "doctors" | "reports";

function ReceptionDeskPage() {
  const tenant = useTenant();
  const user = getUser();
  const printer = useStore((s) => s.printer);
  const tenantId = tenant?.id || user?.tenantId || "T001";
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [activeTab, setActiveTab] = useState<DeskTab>("registration");
  const [globalSearch, setGlobalSearch] = useState("");
  const [loading, setLoading] = useState(true);

  const [settings, setSettings] = useState<ReceptionHospitalSettings>(() =>
    createDefaultHospitalSettings(tenantId, tenant?.name || "RSP MediBill Clinic")
  );
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [patients, setPatients] = useState<ReceptionPatient[]>([]);
  const [visits, setVisits] = useState<ReceptionVisit[]>([]);
  const [doctors, setDoctors] = useState<ReceptionDoctor[]>([]);
  const [services, setServices] = useState<ReceptionService[]>([]);
  const [invoices, setInvoices] = useState<ReceptionInvoice[]>([]);
  const [invoiceItems, setInvoiceItems] = useState<ReceptionInvoiceItem[]>([]);

  // Registration Form State
  const [repeatPatientId, setRepeatPatientId] = useState<string | null>(null);
  const [patientName, setPatientName] = useState("");
  const [uhid, setUhid] = useState("");
  const [gender, setGender] = useState<ReceptionGender>("Male");
  const [age, setAge] = useState("");
  const [ageUnit, setAgeUnit] = useState<ReceptionAgeUnit>("Years");
  const [mobileLookupInput, setMobileLookupInput] = useState("");
  const [mobileSearchMatches, setMobileSearchMatches] = useState<ReceptionPatient[]>([]);
  const [mobileSearchStatus, setMobileSearchStatus] = useState<"idle" | "found" | "not_found">("idle");
  const [mobileNumber, setMobileNumber] = useState("");
  const [opType, setOpType] = useState<ReceptionOpType>("Registered");
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>("");
  const [visitDate, setVisitDate] = useState(() => getIstDateString());
  const [visitTime, setVisitTime] = useState(() => getIstTimeString());
  const [includeOpConsultation, setIncludeOpConsultation] = useState(true);
  const [opFeeInput, setOpFeeInput] = useState("300");
  const [selectedRegServices, setSelectedRegServices] = useState<Record<string, { amount: string; quantity: number }>>({});
  const [regPaymentMode, setRegPaymentMode] = useState<ReceptionPaymentMode>("Cash");
  const [regCashInput, setRegCashInput] = useState("");
  const [regOnlineInput, setRegOnlineInput] = useState("");
  const [regTxRef, setRegTxRef] = useState("");
  const [regIdempKey, setRegIdempKey] = useState(() => crypto.randomUUID());
  const [lastRegInvoice, setLastRegInvoice] = useState<{
    invoice: ReceptionInvoice;
    items: ReceptionInvoiceItem[];
    patient: ReceptionPatient;
  } | null>(null);

  // Quick Add Service Modal inside Registration
  const [quickSvcOpen, setQuickSvcOpen] = useState(false);
  const [quickSvcName, setQuickSvcName] = useState("");
  const [quickSvcDesc, setQuickSvcDesc] = useState("");
  const [quickSvcAmount, setQuickSvcAmount] = useState("");
  const [savingQuickSvc, setSavingQuickSvc] = useState(false);

  const [address, setAddress] = useState("");
  const [clinicalNotes, setClinicalNotes] = useState("");
  const [bp, setBp] = useState("");
  const [spo2, setSpo2] = useState("");
  const [pulse, setPulse] = useState("");
  const [nextVisitDate, setNextVisitDate] = useState("");
  const [showVitalsFields, setShowVitalsFields] = useState(false);
  const [saving, setSaving] = useState(false);

  // Recent Patients Table State
  const [recentDateFilter, setRecentDateFilter] = useState(() => getIstDateString());
  const [recentSearch, setRecentSearch] = useState("");
  const [recentPage, setRecentPage] = useState(1);
  const recentPageSize = 8;

  // Visits & Reports Date Filters
  const [visitsDateFilter, setVisitsDateFilter] = useState(() => getIstDateString());
  const [reportFrom, setReportFrom] = useState(() => getIstDateString());
  const [reportTo, setReportTo] = useState(() => getIstDateString());

  const [viewingInvoice, setViewingInvoice] = useState<{
    patient: ReceptionPatient;
    invoice: ReceptionInvoice;
    items: ReceptionInvoiceItem[];
  } | null>(null);

  // Patient History / Follow-up Dialog
  const [historyPatient, setHistoryPatient] = useState<ReceptionPatient | null>(null);
  const [followUpDoctorId, setFollowUpDoctorId] = useState<string>("");
  const [followUpOpType, setFollowUpOpType] = useState<ReceptionOpType>("Registered");
  const [followUpNotes, setFollowUpNotes] = useState("");
  const [savingFollowUp, setSavingFollowUp] = useState(false);

  // Doctors Management State
  const [doctorModalOpen, setDoctorModalOpen] = useState(false);
  const [editingDoctor, setEditingDoctor] = useState<ReceptionDoctor | null>(null);
  const [docNameInput, setDocNameInput] = useState("");
  const [docQualInput, setDocQualInput] = useState("");
  const [docSpecInput, setDocSpecInput] = useState("");
  const [docMobileInput, setDocMobileInput] = useState("");
  const [docConsultInput, setDocConsultInput] = useState("");
  const [savingDoctor, setSavingDoctor] = useState(false);

  const activeDoctors = useMemo(() => doctors.filter((d) => d.active), [doctors]);

  // Keyboard Ctrl+K for patient search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const triggerDirectA4Print = (patient: Partial<ReceptionPatient>, visit: Partial<ReceptionVisit>) => {
    try {
      const matchedDoctor =
        doctors.find(
          (d) =>
            (visit.doctor_id && d.id === visit.doctor_id) ||
            (visit.doctor_name && d.doctor_name === visit.doctor_name)
        ) || null;
      printReceptionOPForm({
        settings,
        logoUrl,
        qrUrl,
        patient,
        visit,
        doctor: matchedDoctor,
      });
    } catch (err: any) {
      toast.error(err?.message || "Failed to open OP form print view.");
    }
  };

  const triggerDirectInvoicePrint = (
    patient: Partial<ReceptionPatient>,
    invoice: ReceptionInvoice,
    items: ReceptionInvoiceItem[]
  ) => {
    try {
      const adaptedSale = buildReceptionSaleAdapter({ invoice, items, patient });
      const receptionPrinter = {
        ...printer,
        storeName: settings.hospital_name || printer.storeName,
        storeAddress: settings.address || printer.storeAddress,
        storePhone: settings.phone_1 || printer.storePhone,
      };
      printReceipt(adaptedSale as any, receptionPrinter, [], { autoPrint: true });
    } catch (err: any) {
      toast.error(err?.message || "Failed to open invoice print view.");
    }
  };

  const loadAll = async () => {
    setLoading(true);
    try {
      await seedDefaultReceptionServices(tenantId).catch(() => { });
      const [s, pList, vList, dList, svcList, invList, itemList] = await Promise.all([
        fetchReceptionHospitalSettings(tenantId, tenant?.name),
        fetchReceptionPatients(tenantId),
        fetchReceptionVisits(tenantId),
        fetchReceptionDoctors(tenantId, false),
        fetchReceptionServices(tenantId, false),
        fetchReceptionInvoices(tenantId),
        fetchReceptionInvoiceItems(tenantId),
      ]);
      setSettings(s);
      setPatients(pList);
      setVisits(vList);
      setDoctors(dList);
      setServices(svcList);
      setInvoices(invList);
      setInvoiceItems(itemList);

      const firstActiveDoc = dList.find((d) => d.active);
      if (firstActiveDoc) {
        setSelectedDoctorId((prev) =>
          prev && dList.some((d) => d.id === prev && d.active) ? prev : firstActiveDoc.id
        );
        setFollowUpDoctorId((prev) =>
          prev && dList.some((d) => d.id === prev && d.active) ? prev : firstActiveDoc.id
        );
      } else {
        setSelectedDoctorId("");
        setFollowUpDoctorId("");
      }

      const [lUrl, qUrl] = await Promise.all([
        getReceptionAssetSignedUrl(s.logo_path),
        getReceptionAssetSignedUrl(s.qr_code_path),
      ]);
      setLogoUrl(lUrl);
      setQrUrl(qUrl);

      if (!uhid) {
        const nextUhid =
          (await fetchNextUhidFromServer(tenantId).catch(() => null)) ||
          formatSuggestedUhid(s.hospital_name, pList.length + 1);
        setUhid(nextUhid);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  const patientMap = useMemo(() => {
    const m = new Map<string, ReceptionPatient>();
    patients.forEach((p) => m.set(p.id, p));
    return m;
  }, [patients]);

  const activeServices = useMemo(() => services.filter((s) => s.active), [services]);

  const invoiceByVisitId = useMemo(() => {
    const m = new Map<string, ReceptionInvoice>();
    invoices.forEach((inv) => {
      if (inv.visit_id) m.set(inv.visit_id, inv);
    });
    return m;
  }, [invoices]);

  const itemsByInvoiceId = useMemo(() => {
    const m = new Map<string, ReceptionInvoiceItem[]>();
    invoiceItems.forEach((it) => {
      const list = m.get(it.invoice_id) || [];
      list.push(it);
      m.set(it.invoice_id, list);
    });
    return m;
  }, [invoiceItems]);

  const regSelectedItems: ReceptionSelectedServiceItem[] = useMemo(() => {
    return activeServices
      .filter((s) => Boolean(selectedRegServices[s.id]))
      .map((s) => {
        const entry = selectedRegServices[s.id];
        return {
          service_id: s.id,
          service_name: s.service_name,
          service_category: s.service_category,
          amount: Math.max(0, Number(entry.amount) || 0),
          quantity: Math.max(1, entry.quantity || 1),
        };
      });
  }, [activeServices, selectedRegServices]);

  const regOpFee = includeOpConsultation ? roundMoney(Math.max(0, Number(opFeeInput) || 0)) : 0;
  const regServicesTotal = roundMoney(
    regSelectedItems.reduce((sum, item) => sum + item.amount * item.quantity, 0)
  );
  const regTotalBill = roundMoney(regOpFee + regServicesTotal);

  const regPaymentSummary = useMemo(() => {
    const cashVal =
      regPaymentMode === "Cash"
        ? regCashInput === ""
          ? regTotalBill
          : Number(regCashInput)
        : regPaymentMode === "Split"
          ? Number(regCashInput) || 0
          : 0;
    const onlineVal =
      regPaymentMode === "Online"
        ? regOnlineInput === ""
          ? regTotalBill
          : Number(regOnlineInput)
        : regPaymentMode === "Split"
          ? Number(regOnlineInput) || 0
          : 0;

    return calculatePaymentBreakdown({
      totalAmount: regTotalBill,
      paymentMode: regPaymentMode,
      cashAmount: cashVal,
      onlineAmount: onlineVal,
      transactionRef: regTxRef,
    });
  }, [regTotalBill, regPaymentMode, regCashInput, regOnlineInput, regTxRef]);

  const nextTokenPreview = useMemo(
    () => computeNextDailyTokenPreview(visits, visitDate),
    [visits, visitDate]
  );

  const handleRefreshUhid = async () => {
    const serverUhid = await fetchNextUhidFromServer(tenantId).catch(() => null);
    setUhid(serverUhid || formatSuggestedUhid(settings.hospital_name, patients.length + 1));
  };

  const handleSelectRepeatPatient = (p: ReceptionPatient) => {
    setRepeatPatientId(p.id);
    setPatientName(p.patient_name);
    setUhid(p.uhid);
    setGender(p.gender);
    setAge(String(p.age));
    setAgeUnit(p.age_unit);
    setMobileNumber(p.mobile_number || "");
    setMobileLookupInput(p.mobile_number || "");
    setAddress(p.address || "");
    setOpType("Registered");
    setMobileSearchStatus("found");
    setLastRegInvoice(null);
    setRegIdempKey(crypto.randomUUID());
  };

  const handleMobileSearch = () => {
    const clean = mobileLookupInput.replace(/\D/g, "");
    if (clean.length < 4) {
      toast.error("Enter at least 4 digits or a 10-digit mobile number to search.");
      return;
    }
    const matches = patients.filter((p) => (p.mobile_number || "").includes(clean));
    setMobileSearchMatches(matches);
    if (matches.length === 0) {
      setRepeatPatientId(null);
      setMobileSearchStatus("not_found");
      setMobileNumber(clean.slice(0, 10));
      setPatientName("");
      setAge("");
      setAddress("");
      handleRefreshUhid();
      toast.info("No existing patient found. Ready to register as New Patient.");
    } else if (matches.length === 1) {
      handleSelectRepeatPatient(matches[0]);
      toast.success(`Patient Found: ${matches[0].patient_name} (${matches[0].uhid})`);
    } else {
      setMobileSearchStatus("found");
      handleSelectRepeatPatient(matches[0]);
      toast.info(`Found ${matches.length} patients for ${clean}. Select the patient below if needed.`);
    }
  };

  const handleClearForm = async () => {
    setRepeatPatientId(null);
    setMobileLookupInput("");
    setMobileSearchMatches([]);
    setMobileSearchStatus("idle");
    setPatientName("");
    setGender("Male");
    setAge("");
    setAgeUnit("Years");
    setMobileNumber("");
    setOpType("Registered");
    setAddress("");
    setIncludeOpConsultation(true);
    setOpFeeInput("300");
    setSelectedRegServices({});
    setRegPaymentMode("Cash");
    setRegCashInput("");
    setRegOnlineInput("");
    setRegTxRef("");
    setLastRegInvoice(null);
    setRegIdempKey(crypto.randomUUID());
    setClinicalNotes("");
    setBp("");
    setSpo2("");
    setPulse("");
    setNextVisitDate("");
    setVisitDate(getIstDateString());
    setVisitTime(getIstTimeString());
    await handleRefreshUhid();
  };

  const handleSaveQuickService = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingQuickSvc(true);
    try {
      const created = await createReceptionService({
        tenantId,
        serviceName: quickSvcName,
        description: quickSvcDesc,
        defaultAmount: Number(quickSvcAmount) || 0,
        allowAmountEdit: true,
        createdBy: user?.name || "Reception",
      });
      setServices((prev) => [...prev, created].sort((a, b) => a.service_name.localeCompare(b.service_name)));
      setSelectedRegServices((prev) => ({
        ...prev,
        [created.id]: { amount: String(created.default_amount), quantity: 1 },
      }));
      setQuickSvcName("");
      setQuickSvcDesc("");
      setQuickSvcAmount("");
      setQuickSvcOpen(false);
      toast.success(`Added "${created.service_name}" to services.`);
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSavingQuickSvc(false);
    }
  };

  const handleSaveRegistration = async (
    afterAction: "stay" | "new" | "print_op" | "print_invoice"
  ) => {
    if (!repeatPatientId) {
      const validation = validateReceptionRegistrationInput({
        patientName,
        uhid,
        gender,
        age,
        mobileNumber,
        existingPatients: patients,
        existingVisits: visits,
        visitDate,
      });
      if (!validation.valid) {
        toast.error(validation.error || "Please check required fields.");
        return;
      }
    }

    if (!regPaymentSummary.valid) {
      toast.error(regPaymentSummary.error || "Please verify payment amounts.");
      return;
    }

    const selectedDoc = activeDoctors.find((d) => d.id === selectedDoctorId) || null;
    const currentDate = getIstDateString();
    const currentTime = getIstTimeString();

    setSaving(true);
    try {
      const { patient, visit, invoice, duplicatePrevented } =
        await registerPatientAndVisitWithBilling({
          tenantId,
          patientId: repeatPatientId,
          patientName,
          gender,
          age: Number(age) || 0,
          ageUnit,
          mobileNumber,
          address,
          uhid,
          opType,
          doctorId: selectedDoc?.id || null,
          doctorName: selectedDoc?.doctor_name || undefined,
          visitDate: currentDate,
          visitTime: currentTime,
          opFee: regOpFee,
          services: regSelectedItems,
          paymentMode: regPaymentMode,
          cashAmount: regPaymentSummary.cashAmount,
          onlineAmount: regPaymentSummary.onlineAmount,
          transactionRef: regTxRef,
          idempotencyKey: regIdempKey,
          clinicalNotes,
          bp,
          spo2,
          pulse,
          nextVisitDate: nextVisitDate || undefined,
          createdBy: user?.name || "Reception",
        });

      const syntheticItems: ReceptionInvoiceItem[] = [
        ...(regOpFee > 0
          ? [
            {
              id: `${invoice.id}-op`,
              tenant_id: tenantId,
              invoice_id: invoice.id,
              item_type: "op_consultation" as const,
              service_id: null,
              item_name: "OP Consultation",
              service_category: "op_consultation" as const,
              unit_amount: regOpFee,
              quantity: 1,
              line_total: regOpFee,
              created_at: invoice.created_at,
            },
          ]
          : []),
        ...regSelectedItems.map((it, idx) => ({
          id: `${invoice.id}-svc-${idx}`,
          tenant_id: tenantId,
          invoice_id: invoice.id,
          item_type: "additional_service" as const,
          service_id: it.service_id,
          item_name: it.service_name,
          service_category: it.service_category,
          unit_amount: it.amount,
          quantity: it.quantity,
          line_total: roundMoney(it.amount * it.quantity),
          created_at: invoice.created_at,
        })),
      ];

      if (!duplicatePrevented) {
        setPatients((prev) => (prev.some((p) => p.id === patient.id) ? prev : [patient, ...prev]));
        setVisits((prev) => (prev.some((v) => v.id === visit.id) ? prev : [visit, ...prev]));
        setInvoices((prev) => (prev.some((inv) => inv.id === invoice.id) ? prev : [invoice, ...prev]));
        setInvoiceItems((prev) => [...prev, ...syntheticItems]);
        toast.success(
          `Saved ${patient.patient_name} • Token #${visit.token_number} • Invoice ${invoice.invoice_number}`
        );
      } else {
        toast.info(`Invoice ${invoice.invoice_number} was already saved.`);
      }

      setLastRegInvoice({ invoice, items: syntheticItems, patient });

      if (afterAction === "print_op") {
        triggerDirectA4Print(patient, visit);
      } else if (afterAction === "print_invoice") {
        triggerDirectInvoicePrint(patient, invoice, syntheticItems);
      }

      if (afterAction === "new") {
        await handleClearForm();
      }
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateFollowUp = async () => {
    if (!historyPatient) return;
    const selectedDoc = activeDoctors.find((d) => d.id === followUpDoctorId) || null;
    setSavingFollowUp(true);
    try {
      const newVisit = await createFollowUpOpVisit({
        tenantId,
        patientId: historyPatient.id,
        opType: followUpOpType,
        doctorId: selectedDoc?.id || null,
        doctorName: selectedDoc?.doctor_name || undefined,
        visitDate: getIstDateString(),
        visitTime: getIstTimeString(),
        clinicalNotes: followUpNotes,
        createdBy: user?.name || "Reception",
      });
      setVisits((prev) => [newVisit, ...prev]);
      setFollowUpNotes("");
      toast.success(`Created OP Visit Token #${newVisit.token_number} for ${historyPatient.patient_name}`);
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSavingFollowUp(false);
    }
  };

  // Doctors CRUD Handlers
  const openAddDoctorModal = () => {
    setEditingDoctor(null);
    setDocNameInput("");
    setDocQualInput("");
    setDocSpecInput("");
    setDocMobileInput("");
    setDocConsultInput("");
    setDoctorModalOpen(true);
  };

  const openEditDoctorModal = (doc: ReceptionDoctor) => {
    setEditingDoctor(doc);
    setDocNameInput(doc.doctor_name);
    setDocQualInput(doc.qualification || "");
    setDocSpecInput(doc.specialization || "");
    setDocMobileInput(doc.mobile_number || "");
    setDocConsultInput(doc.consultation_details || "");
    setDoctorModalOpen(true);
  };

  const handleSaveDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingDoctor(true);
    try {
      if (editingDoctor) {
        const updated = await updateReceptionDoctor(editingDoctor.id, tenantId, {
          doctorName: docNameInput,
          qualification: docQualInput,
          specialization: docSpecInput,
          mobileNumber: docMobileInput,
          consultationDetails: docConsultInput,
        });
        setDoctors((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
        toast.success(`Updated ${updated.doctor_name}.`);
      } else {
        const created = await createReceptionDoctor({
          tenantId,
          doctorName: docNameInput,
          qualification: docQualInput,
          specialization: docSpecInput,
          mobileNumber: docMobileInput,
          consultationDetails: docConsultInput,
          createdBy: user?.name || "Admin",
        });
        setDoctors((prev) => [...prev, created].sort((a, b) => a.doctor_name.localeCompare(b.doctor_name)));
        if (!selectedDoctorId) setSelectedDoctorId(created.id);
        toast.success(`Added ${created.doctor_name}.`);
      }
      setDoctorModalOpen(false);
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSavingDoctor(false);
    }
  };

  const handleToggleDoctor = async (doc: ReceptionDoctor) => {
    try {
      const updated = await toggleReceptionDoctorActive(doc.id, tenantId, !doc.active);
      setDoctors((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      if (!updated.active && selectedDoctorId === updated.id) {
        const nextActive = doctors.find((d) => d.id !== updated.id && d.active);
        setSelectedDoctorId(nextActive?.id || "");
      }
      toast.success(`${updated.doctor_name} is now ${updated.active ? "Active" : "Inactive"}.`);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleDeleteDoctor = async (doc: ReceptionDoctor) => {
    if (!window.confirm(`Delete ${doc.doctor_name}? Historical OP visits will still preserve the doctor's name.`)) {
      return;
    }
    try {
      await deleteReceptionDoctor(doc.id, tenantId);
      setDoctors((prev) => prev.filter((d) => d.id !== doc.id));
      if (selectedDoctorId === doc.id) {
        const nextActive = doctors.find((d) => d.id !== doc.id && d.active);
        setSelectedDoctorId(nextActive?.id || "");
      }
      toast.success(`Deleted ${doc.doctor_name}.`);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  // Filtered Recent Visits
  const filteredRecentVisits = useMemo(() => {
    const q = (recentSearch || globalSearch).trim().toLowerCase();
    return visits.filter((v) => {
      if (recentDateFilter && v.visit_date !== recentDateFilter) return false;
      const p = patientMap.get(v.patient_id);
      if (!p) return false;
      if (!q) return true;
      return (
        p.patient_name.toLowerCase().includes(q) ||
        p.uhid.toLowerCase().includes(q) ||
        (p.mobile_number || "").toLowerCase().includes(q) ||
        String(v.token_number).includes(q)
      );
    });
  }, [visits, recentDateFilter, recentSearch, globalSearch, patientMap]);

  const recentTotalPages = Math.max(1, Math.ceil(filteredRecentVisits.length / recentPageSize));
  const paginatedRecent = filteredRecentVisits.slice(
    (recentPage - 1) * recentPageSize,
    recentPage * recentPageSize
  );

  const filteredPatients = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    return patients.filter((p) => {
      if (!q) return true;
      return (
        p.patient_name.toLowerCase().includes(q) ||
        p.uhid.toLowerCase().includes(q) ||
        (p.mobile_number || "").toLowerCase().includes(q)
      );
    });
  }, [patients, globalSearch]);

  const filteredVisitsTab = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    return visits.filter((v) => {
      if (visitsDateFilter && v.visit_date !== visitsDateFilter) return false;
      const p = patientMap.get(v.patient_id);
      if (!q) return true;
      return (
        (p?.patient_name || "").toLowerCase().includes(q) ||
        (p?.uhid || "").toLowerCase().includes(q) ||
        (p?.mobile_number || "").toLowerCase().includes(q) ||
        (v.doctor_name || "").toLowerCase().includes(q)
      );
    });
  }, [visits, visitsDateFilter, globalSearch, patientMap]);

  const reportVisits = useMemo(() => {
    return visits.filter((v) => {
      if (reportFrom && v.visit_date < reportFrom) return false;
      if (reportTo && v.visit_date > reportTo) return false;
      return true;
    });
  }, [visits, reportFrom, reportTo]);

  const handleExportReportCsv = () => {
    const headers = ["Visit Date", "Time", "Token", "UHID", "Patient Name", "Age", "Gender", "Mobile", "OP Type", "Doctor", "Notes"];
    const rows = reportVisits.map((v) => {
      const p = patientMap.get(v.patient_id);
      return [
        v.visit_date,
        v.visit_time,
        v.token_number,
        p?.uhid || "",
        p?.patient_name || "",
        p ? `${p.age} ${p.age_unit}` : "",
        p?.gender || "",
        p?.mobile_number || "",
        v.op_type,
        v.doctor_name || "",
        v.clinical_notes || "",
      ]
        .map((val) => `"${String(val).replace(/"/g, '""')}"`)
        .join(",");
    });
    const blob = new Blob([[headers.join(","), ...rows].join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `reception-op-report-${reportFrom}-to-${reportTo}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4 pb-8 min-w-0">
      {/* Top Header Bar */}
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-2xs print:hidden">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700">
            <ClipboardList className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-[#0B2545] leading-tight">Reception Desk</h1>
            <p className="text-[11px] text-slate-500">
              {settings.hospital_name || tenant?.name || "RSP MediBill Clinic"}
            </p>
          </div>
        </div>

        <div className="relative flex-1 max-w-md min-w-[220px]">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            ref={searchInputRef}
            value={globalSearch}
            onChange={(e) => setGlobalSearch(e.target.value)}
            placeholder="Search patient by Name, UHID, Mobile... (Ctrl + K)"
            className="pl-9 text-xs h-9 bg-slate-50 border-slate-200"
          />
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            className="h-9 w-9 relative"
            onClick={() => toast.info(`${filteredRecentVisits.length} OP visits recorded for ${recentDateFilter}.`)}
            title="Today's OP Queue Notifications"
          >
            <Bell className="h-4 w-4 text-slate-600" />
            {filteredRecentVisits.length > 0 && (
              <span className="absolute -top-1 -right-1 bg-rose-500 text-white text-[9px] font-bold rounded-full px-1">
                {filteredRecentVisits.length}
              </span>
            )}
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="h-9 w-9 bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100"
            onClick={() => setSettingsOpen(true)}
            title="Hospital Settings"
          >
            <Settings className="h-4 w-4" />
          </Button>
          <div className="hidden sm:flex items-center gap-2 pl-2 border-l border-slate-200">
            <div className="w-8 h-8 rounded-full bg-[#0B2545] text-white flex items-center justify-center text-xs font-bold">
              {(user?.name || "A").slice(0, 1).toUpperCase()}
            </div>
            <div className="text-xs leading-tight">
              <div className="font-bold text-slate-800">{user?.name || "Reception"}</div>
              <div className="text-[10px] text-slate-500 uppercase">{user?.role || "Staff"}</div>
            </div>
          </div>
        </div>
      </div>

      {/* Navigation Tabs (Exact Screenshot Order & Active Blue Pill) */}
      <div className="bg-white border border-slate-200 rounded-xl p-1.5 flex flex-wrap items-center gap-1.5 shadow-2xs print:hidden">
        {(
          [
            ["registration", "Patient Registration", UserPlus],
            ["patients", `Patients (${patients.length})`, Users],
            ["visits", `Visits / OP (${visits.length})`, CalendarClock],
            ["doctors", `Doctors (${activeDoctors.length})`, Stethoscope],
            ["services", "Additional Services", FlaskConical],
            ["reports", "Reports", FileBarChart2],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveTab(key)}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-2 transition-all cursor-pointer ${activeTab === key
              ? "bg-[#0066FF] text-white shadow-xs"
              : "text-slate-600 hover:bg-slate-100"
              }`}
          >
            <Icon className="h-4 w-4" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: PATIENT REGISTRATION (Exact 3-Column Desktop Layout + Bottom Summary Row) */}
      {activeTab === "registration" && (() => {
        const selectedPatientObj = repeatPatientId ? patientMap.get(repeatPatientId) || null : null;
        const selectedPatientVisits = selectedPatientObj
          ? visits.filter((v) => v.patient_id === selectedPatientObj.id)
          : [];
        const previewHistoryVisits = selectedPatientObj
          ? selectedPatientVisits.slice(0, 4)
          : visits.slice(0, 4);

        return (
          <div className="space-y-4 print:hidden">
            {/* TOP 3-COLUMN GRID */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* LEFT COLUMN (5 cols): Patient Registration / OP Bill */}
              <Card className="lg:col-span-5 border-slate-200 shadow-xs bg-white">
                <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-row items-center justify-between gap-2">
                  <CardTitle className="text-sm font-bold text-[#0B2545] flex items-center gap-2">
                    <UserPlus className="h-4 w-4 text-blue-600" />
                    Patient Registration / OP Bill
                  </CardTitle>
                  {mobileSearchStatus === "found" && selectedPatientObj ? (
                    <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-bold">
                      Patient Found (Registered)
                    </Badge>
                  ) : mobileSearchStatus === "not_found" ? (
                    <Badge className="bg-blue-100 text-blue-800 border border-blue-200 text-[11px] font-bold">
                      New Patient
                    </Badge>
                  ) : null}
                </CardHeader>

                <CardContent className="p-4 space-y-3 text-xs">
                  {/* Step 1: Mobile Number Search */}
                  <div>
                    <Label className="text-xs font-semibold text-slate-700">Enter Mobile Number *</Label>
                    <div className="flex gap-1.5 mt-1">
                      <Input
                        value={mobileLookupInput}
                        onChange={(e) => setMobileLookupInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleMobileSearch();
                          }
                        }}
                        placeholder="Enter 10-digit mobile number..."
                        maxLength={10}
                        className="text-xs h-9 font-mono"
                      />
                      <Button
                        type="button"
                        onClick={handleMobileSearch}
                        className="h-9 px-3 bg-[#0066FF] hover:bg-blue-700 text-white shrink-0"
                        title="Search Existing Patient"
                      >
                        <Search className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>

                  {/* Multi-patient selector if multiple share same mobile */}
                  {mobileSearchMatches.length > 1 && (
                    <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 space-y-1">
                      <div className="text-[11px] font-bold text-amber-900">
                        Multiple patients found for this mobile ({mobileSearchMatches.length}):
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {mobileSearchMatches.map((mp) => (
                          <button
                            key={mp.id}
                            type="button"
                            onClick={() => handleSelectRepeatPatient(mp)}
                            className={`px-2 py-1 rounded text-[11px] font-semibold border cursor-pointer ${repeatPatientId === mp.id
                              ? "bg-blue-600 text-white border-blue-600"
                              : "bg-white text-slate-700 border-amber-300"
                              }`}
                          >
                            {mp.patient_name} ({mp.uhid})
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Found Patient Summary Banner OR Fixed UHID + Token Header */}
                  {selectedPatientObj ? (
                    <div className="p-2.5 rounded-lg bg-blue-50/70 border border-blue-200 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-[#0B2545] text-sm truncate">
                          {selectedPatientObj.patient_name}
                        </div>
                        <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-3">
                          <span>UHID: <strong className="font-mono">{selectedPatientObj.uhid}</strong></span>
                          <span>Age: <strong>{selectedPatientObj.age} {selectedPatientObj.age_unit}</strong></span>
                          <span>Gender: <strong>{selectedPatientObj.gender}</strong></span>
                          <span>Total Visits: <strong>{selectedPatientVisits.length}</strong></span>
                          {selectedPatientVisits[0] && (
                            <span>Last Visit: <strong>{selectedPatientVisits[0].visit_date}</strong></span>
                          )}
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-[11px] bg-white border-blue-300 text-blue-700 shrink-0"
                        onClick={() => setHistoryPatient(selectedPatientObj)}
                      >
                        View History
                      </Button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2.5 p-2.5 rounded-lg bg-indigo-50/70 border border-indigo-200">
                      <div className="flex items-center justify-between gap-1">
                        <div>
                          <div className="text-[10px] font-semibold text-indigo-700">UHID (Auto-Generated)</div>
                          <div className="font-mono text-xs font-extrabold text-[#0B2545]">{uhid || "AUTO"}</div>
                        </div>
                        <button
                          type="button"
                          onClick={handleRefreshUhid}
                          title="Generate New UHID"
                          className="text-indigo-700 hover:text-indigo-900 cursor-pointer p-1"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="border-l border-indigo-200 pl-2.5">
                        <div className="text-[10px] font-semibold text-indigo-700">Token No.</div>
                        <div className="font-mono text-sm font-extrabold text-[#0B2545]">{nextTokenPreview}</div>
                      </div>
                    </div>
                  )}

                  {/* Form Fields */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <Label className="text-xs font-semibold">Patient Name *</Label>
                      <Input
                        value={patientName}
                        onChange={(e) => setPatientName(e.target.value)}
                        readOnly={Boolean(repeatPatientId)}
                        placeholder="Enter patient full name"
                        className={`text-xs h-9 mt-1 ${repeatPatientId ? "bg-slate-50" : ""}`}
                      />
                    </div>
                    <div>
                      <Label className="text-xs font-semibold">Mobile Number *</Label>
                      <Input
                        value={mobileNumber}
                        onChange={(e) => setMobileNumber(e.target.value)}
                        readOnly={Boolean(repeatPatientId)}
                        placeholder="10-digit mobile"
                        maxLength={10}
                        className={`text-xs h-9 mt-1 ${repeatPatientId ? "bg-slate-50" : ""}`}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-6">
                      <Label className="text-xs font-semibold">Gender *</Label>
                      <div className="flex items-center gap-3 mt-2.5">
                        {(["Male", "Female", "Other"] as const).map((g) => (
                          <label key={g} className="flex items-center gap-1 cursor-pointer font-medium text-xs">
                            <input
                              type="radio"
                              name="reception-gender"
                              checked={gender === g}
                              disabled={Boolean(repeatPatientId)}
                              onChange={() => setGender(g)}
                            />
                            <span>{g}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                    <div className="sm:col-span-6">
                      <Label className="text-xs font-semibold">Age *</Label>
                      <div className="flex gap-1.5 mt-1">
                        <Input
                          type="number"
                          min={0}
                          max={150}
                          value={age}
                          readOnly={Boolean(repeatPatientId)}
                          onChange={(e) => setAge(e.target.value)}
                          placeholder="Age"
                          className={`text-xs h-9 min-w-[72px] flex-1 ${repeatPatientId ? "bg-slate-50" : ""}`}
                        />
                        <select
                          value={ageUnit}
                          disabled={Boolean(repeatPatientId)}
                          onChange={(e) => setAgeUnit(e.target.value as ReceptionAgeUnit)}
                          className="w-24 shrink-0 px-2 h-9 border border-slate-200 rounded-md text-xs bg-white"
                        >
                          <option value="Years">Years</option>
                          <option value="Months">Months</option>
                          <option value="Days">Days</option>
                        </select>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <Label className="text-xs font-semibold">OP Type *</Label>
                      <select
                        value={opType}
                        onChange={(e) => setOpType(e.target.value as ReceptionOpType)}
                        className="w-full h-9 px-2 border border-slate-200 rounded-md text-xs mt-1 bg-white"
                      >
                        <option value="Registered">Registered</option>
                        <option value="Walk-in">Walk-in</option>
                      </select>
                    </div>
                    <div>
                      <div className="flex items-center justify-between">
                        <Label className="text-xs font-semibold">Consultant / Doctor</Label>
                        <button
                          type="button"
                          onClick={() => setActiveTab("doctors")}
                          className="text-[10px] font-semibold text-blue-700 hover:underline cursor-pointer"
                        >
                          Manage
                        </button>
                      </div>
                      <select
                        value={selectedDoctorId}
                        onChange={(e) => setSelectedDoctorId(e.target.value)}
                        className="w-full h-9 px-2 border border-slate-200 rounded-md text-xs mt-1 bg-white"
                      >
                        <option value="">
                          {activeDoctors.length === 0 ? "No active doctors" : "-- Select Doctor --"}
                        </option>
                        {activeDoctors.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.doctor_name}
                            {d.specialization ? ` (${d.specialization})` : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <Label className="text-xs font-semibold">Address</Label>
                    <Input
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Village / Town / Street address"
                      className="text-xs h-9 mt-1"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                    <div className="p-2 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
                      <div>
                        <div className="text-[10px] text-slate-500 font-semibold">Token No.</div>
                        <div className="text-base font-extrabold text-[#0B2545]">#{nextTokenPreview}</div>
                      </div>
                      <span className="text-[10px] text-slate-400">{visitDate}</span>
                    </div>
                    <div>
                      <Label className="text-xs font-semibold">OP Fees (₹) *</Label>
                      <Input
                        type="number"
                        min={0}
                        step="0.01"
                        value={opFeeInput}
                        onChange={(e) => {
                          setOpFeeInput(e.target.value);
                          setIncludeOpConsultation(true);
                          setLastRegInvoice(null);
                        }}
                        placeholder="300.00"
                        className="text-xs h-9 mt-1 font-bold"
                      />
                    </div>
                    <div>
                      <Label className="text-xs font-semibold">Clinical Notes (Optional)</Label>
                      <Input
                        value={clinicalNotes}
                        onChange={(e) => setClinicalNotes(e.target.value)}
                        placeholder="Enter notes, if any..."
                        className="text-xs h-9 mt-1"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* MIDDLE COLUMN (4 cols): Services / Tests + Payment Details */}
              <div className="lg:col-span-4 space-y-4">
                <Card className="border-slate-200 shadow-xs bg-white">
                  <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-row items-center justify-between gap-2">
                    <CardTitle className="text-sm font-bold text-[#0B2545] flex items-center gap-2">
                      <FlaskConical className="h-4 w-4 text-blue-600" />
                      Services / Tests
                    </CardTitle>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-[11px] gap-1 border-blue-200 text-blue-700 bg-blue-50/70 hover:bg-blue-100"
                      onClick={() => setQuickSvcOpen(true)}
                    >
                      <PlusCircle className="h-3 w-3" />
                      Add Service
                    </Button>
                  </CardHeader>
                  <CardContent className="p-0">
                    <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-xs">
                      <div className="px-3 py-2 bg-slate-50 font-semibold text-slate-600 flex items-center justify-between">
                        <span>Service / Test</span>
                        <span>Amount (₹)</span>
                      </div>

                      {/* OP Consultation row synced with OP Fees */}
                      <div className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-blue-50/30">
                        <label className="flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={includeOpConsultation}
                            onChange={(e) => {
                              setIncludeOpConsultation(e.target.checked);
                              setLastRegInvoice(null);
                            }}
                          />
                          <span>OP Consultation (OP Fees)</span>
                        </label>
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          value={includeOpConsultation ? opFeeInput : "0"}
                          disabled={!includeOpConsultation}
                          onChange={(e) => {
                            setOpFeeInput(e.target.value);
                            setLastRegInvoice(null);
                          }}
                          className="w-24 h-7 text-right text-xs font-bold"
                        />
                      </div>

                      {/* Dynamic Active Services from Supabase */}
                      {activeServices.map((svc) => {
                        const entry = selectedRegServices[svc.id];
                        const checked = Boolean(entry);
                        return (
                          <div
                            key={svc.id}
                            className={`px-3 py-2 flex items-center justify-between gap-2 ${checked ? "bg-blue-50/40" : "hover:bg-slate-50/70"
                              }`}
                          >
                            <label className="flex items-center gap-2 font-medium text-slate-800 cursor-pointer min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  setLastRegInvoice(null);
                                  setSelectedRegServices((prev) => {
                                    const next = { ...prev };
                                    if (next[svc.id]) delete next[svc.id];
                                    else next[svc.id] = { amount: String(svc.default_amount), quantity: 1 };
                                    return next;
                                  });
                                }}
                              />
                              <span className="truncate">{svc.service_name}</span>
                            </label>
                            <Input
                              type="number"
                              min={0}
                              step="0.01"
                              value={checked ? entry.amount : String(Number(svc.default_amount).toFixed(2))}
                              disabled={!checked || !svc.allow_amount_edit}
                              onChange={(e) =>
                                setSelectedRegServices((prev) => ({
                                  ...prev,
                                  [svc.id]: { ...prev[svc.id], amount: e.target.value },
                                }))
                              }
                              className="w-24 h-7 text-right text-xs font-bold"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </CardContent>
                </Card>

                {/* Payment Details Card */}
                <Card className="border-slate-200 shadow-xs bg-white">
                  <CardHeader className="py-3 px-4 border-b border-slate-100">
                    <CardTitle className="text-sm font-bold text-[#0B2545] flex items-center gap-2">
                      <IndianRupee className="h-4 w-4 text-blue-600" />
                      Payment Details
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="p-4 space-y-3 text-xs">
                    <div>
                      <Label className="text-xs font-semibold">Payment Mode *</Label>
                      <div className="flex items-center gap-4 mt-1.5">
                        {(["Cash", "Online", "Split"] as const).map((mode) => (
                          <label key={mode} className="flex items-center gap-1.5 cursor-pointer font-semibold">
                            <input
                              type="radio"
                              name="reg-payment-mode"
                              checked={regPaymentMode === mode}
                              onChange={() => {
                                setRegPaymentMode(mode);
                                setRegCashInput("");
                                setRegOnlineInput("");
                              }}
                            />
                            <span>{mode}</span>
                          </label>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
                      {(regPaymentMode === "Cash" || regPaymentMode === "Split") && (
                        <div>
                          <Label className="text-[11px] font-semibold">
                            {regPaymentMode === "Split" ? "Cash Amount (₹)" : "Amount Received (₹) *"}
                          </Label>
                          <Input
                            type="number"
                            min={0}
                            step="0.01"
                            value={regCashInput}
                            placeholder={regPaymentMode === "Cash" ? String(regTotalBill) : "0"}
                            onChange={(e) => setRegCashInput(e.target.value)}
                            className="h-9 text-xs mt-1 font-bold"
                          />
                        </div>
                      )}

                      {(regPaymentMode === "Online" || regPaymentMode === "Split") && (
                        <div>
                          <Label className="text-[11px] font-semibold">
                            {regPaymentMode === "Split" ? "Online Amount (₹)" : "Amount Received (₹) *"}
                          </Label>
                          <Input
                            type="number"
                            min={0}
                            step="0.01"
                            value={regOnlineInput}
                            placeholder={regPaymentMode === "Online" ? String(regTotalBill) : "0"}
                            onChange={(e) => setRegOnlineInput(e.target.value)}
                            className="h-9 text-xs mt-1 font-bold"
                          />
                        </div>
                      )}

                      {regPaymentMode !== "Split" && (
                        <div>
                          <Label className="text-[11px] font-semibold">Payment Status</Label>
                          <div
                            className={`h-9 mt-1 px-3 rounded-md border flex items-center font-bold ${regPaymentSummary.paymentStatus === "Paid"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : regPaymentSummary.paymentStatus === "Partially Paid"
                                ? "bg-amber-50 text-amber-700 border-amber-200"
                                : "bg-rose-50 text-rose-700 border-rose-200"
                              }`}
                          >
                            {regPaymentSummary.paymentStatus}
                          </div>
                        </div>
                      )}
                    </div>

                    {(regPaymentMode === "Online" || regPaymentMode === "Split") && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
                        <div>
                          <Label className="text-[11px] font-semibold">Transaction Ref No. (Optional)</Label>
                          <Input
                            value={regTxRef}
                            onChange={(e) => setRegTxRef(e.target.value)}
                            placeholder="UPI / Txn Reference"
                            className="h-8 text-xs mt-1"
                          />
                        </div>
                        {regPaymentMode === "Split" && (
                          <div
                            className={`h-8 px-3 rounded-md border flex items-center font-bold ${regPaymentSummary.paymentStatus === "Paid"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : regPaymentSummary.paymentStatus === "Partially Paid"
                                ? "bg-amber-50 text-amber-700 border-amber-200"
                                : "bg-rose-50 text-rose-700 border-rose-200"
                              }`}
                          >
                            Status: {regPaymentSummary.paymentStatus}
                          </div>
                        )}
                      </div>
                    )}

                    {!regPaymentSummary.valid && regPaymentSummary.error && (
                      <div className="text-rose-600 font-semibold text-[11px]">{regPaymentSummary.error}</div>
                    )}
                  </CardContent>
                </Card>
              </div>

              {/* RIGHT COLUMN (3 cols): Bill Summary + Patient Visit History */}
              <div className="lg:col-span-3 space-y-4">
                <Card className="border-slate-200 shadow-xs bg-white">
                  <CardHeader className="py-3 px-4 border-b border-slate-100">
                    <CardTitle className="text-sm font-bold text-[#0B2545] flex items-center gap-2">
                      <Receipt className="h-4 w-4 text-blue-600" />
                      Bill Summary
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="p-4 space-y-2 text-xs">
                    {regOpFee > 0 && (
                      <div className="flex justify-between">
                        <span className="text-slate-600">OP Consultation</span>
                        <span className="font-semibold">₹{regOpFee.toFixed(2)}</span>
                      </div>
                    )}
                    {regSelectedItems.map((it) => (
                      <div key={it.service_id} className="flex justify-between">
                        <span className="text-slate-600 truncate pr-2">{it.service_name}</span>
                        <span className="font-semibold">₹{(it.amount * it.quantity).toFixed(2)}</span>
                      </div>
                    ))}
                    {regOpFee === 0 && regSelectedItems.length === 0 && (
                      <div className="text-slate-400 text-[11px]">No billable items selected.</div>
                    )}

                    <div className="p-2 rounded-md bg-blue-50 border border-blue-200 flex justify-between items-center font-extrabold text-[#0B2545]">
                      <span>Total Amount</span>
                      <span className="text-sm text-blue-700">₹{regTotalBill.toFixed(2)}</span>
                    </div>

                    <div className="flex justify-between text-slate-600">
                      <span>Payment Mode</span>
                      <strong className="text-slate-900">{regPaymentMode}</strong>
                    </div>
                    {regPaymentSummary.cashAmount > 0 && (
                      <div className="flex justify-between text-slate-600">
                        <span>Cash Received</span>
                        <strong>₹{regPaymentSummary.cashAmount.toFixed(2)}</strong>
                      </div>
                    )}
                    {regPaymentSummary.onlineAmount > 0 && (
                      <div className="flex justify-between text-slate-600">
                        <span>Online Received</span>
                        <strong>₹{regPaymentSummary.onlineAmount.toFixed(2)}</strong>
                      </div>
                    )}
                    <div className="flex justify-between text-slate-600">
                      <span>Amount Received</span>
                      <strong className="text-emerald-700">₹{regPaymentSummary.paidAmount.toFixed(2)}</strong>
                    </div>
                    <div className="flex justify-between pt-1 border-t border-slate-100">
                      <span className="text-slate-600">Balance Amount</span>
                      <strong className={regPaymentSummary.balanceAmount > 0 ? "text-rose-600" : "text-emerald-700"}>
                        ₹{regPaymentSummary.balanceAmount.toFixed(2)}
                      </strong>
                    </div>
                  </CardContent>
                </Card>

                {/* Compact Patient Visit History Card */}
                <Card className="border-slate-200 shadow-xs bg-white">
                  <CardHeader className="py-2.5 px-4 border-b border-slate-100 flex flex-row items-center justify-between">
                    <CardTitle className="text-xs font-bold text-[#0B2545]">Patient Visit History</CardTitle>
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedPatientObj) setHistoryPatient(selectedPatientObj);
                        else setActiveTab("patients");
                      }}
                      className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                    >
                      View All →
                    </button>
                  </CardHeader>
                  <CardContent className="p-0 overflow-x-auto">
                    {previewHistoryVisits.length === 0 ? (
                      <div className="p-4 text-center text-[11px] text-slate-400">No visits recorded yet.</div>
                    ) : (
                      <table className="w-full text-[11px] text-left">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                          <tr>
                            <th className="p-2">Date</th>
                            <th className="p-2">Token</th>
                            <th className="p-2">Services</th>
                            <th className="p-2 text-right">Amount</th>
                            <th className="p-2"></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {previewHistoryVisits.map((v) => {
                            const p = patientMap.get(v.patient_id);
                            const inv = invoiceByVisitId.get(v.id);
                            const invItems = inv ? itemsByInvoiceId.get(inv.id) || [] : [];
                            const svcLabel = invItems.length
                              ? invItems.map((it) => (it.item_type === "op_consultation" ? "OP" : it.item_name)).join(" + ")
                              : "OP";
                            const amt = inv ? Number(inv.total_amount) : Number(v.op_fee || 0);
                            return (
                              <tr key={v.id} className="hover:bg-slate-50">
                                <td className="p-2 whitespace-nowrap">{v.visit_date}</td>
                                <td className="p-2 font-bold text-blue-700">{v.token_number}</td>
                                <td className="p-2 truncate max-w-[90px]">{svcLabel}</td>
                                <td className="p-2 text-right font-semibold">₹{amt.toFixed(0)}</td>
                                <td className="p-2 text-right">
                                  {p && (
                                    <button
                                      type="button"
                                      onClick={() => setHistoryPatient(p)}
                                      className="text-blue-600 hover:text-blue-800 cursor-pointer"
                                      title="View Visit / Invoice"
                                    >
                                      <Eye className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>

            {/* LEFT-ALIGNED ACTION BUTTONS BAR (Clear, Save, Save & Print) */}
            <div className="flex flex-wrap items-center justify-start gap-2.5 pt-1">
              <Button type="button" variant="outline" size="sm" onClick={handleClearForm} disabled={saving} className="h-9 px-4 gap-1.5 bg-white">
                <RotateCcw className="h-3.5 w-3.5" />
                Clear
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => handleSaveRegistration("stay")}
                disabled={saving}
                className="h-9 px-5 gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? "Saving..." : "Save"}
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => handleSaveRegistration("print_op")}
                disabled={saving}
                className="h-9 px-5 gap-1.5 bg-[#00A86B] hover:bg-[#00945E] text-white"
              >
                <Printer className="h-3.5 w-3.5" />
                Save &amp; Print
              </Button>
            </div>
          </div>
        );
      })()}

      {/* TAB 1B: ADDITIONAL SERVICES & BILLING */}
      {activeTab === "services" && (
        <AdditionalServicesTab
          tenantId={tenantId}
          userName={user?.name || "Reception"}
          patients={patients}
          services={services}
          onServicesChanged={setServices}
          onInvoiceCreated={(invoice, items, patient, shouldPrint) => {
            setInvoices((prev) => (prev.some((i) => i.id === invoice.id) ? prev : [invoice, ...prev]));
            setInvoiceItems((prev) => [...prev, ...items]);
            if (shouldPrint) {
              triggerDirectInvoicePrint(patient, invoice, items);
            }
          }}
          onPrintExistingInvoice={(invoice, patient) => {
            const items = itemsByInvoiceId.get(invoice.id) || [];
            triggerDirectInvoicePrint(patient, invoice, items);
          }}
        />
      )}

      {/* TAB 2: PATIENTS DIRECTORY */}
      {activeTab === "patients" && (
        <Card className="border-slate-200 shadow-xs print:hidden">
          <CardHeader className="py-3 px-4 border-b border-slate-100">
            <CardTitle className="text-sm font-bold text-[#0B2545]">
              All Registered Patients ({filteredPatients.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {filteredPatients.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">No patients found.</div>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="p-3">UHID</th>
                    <th className="p-3">Patient Name</th>
                    <th className="p-3">Age / Gender</th>
                    <th className="p-3">Mobile</th>
                    <th className="p-3">Address</th>
                    <th className="p-3">Visits</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPatients.map((p) => {
                    const pVisits = visits.filter((v) => v.patient_id === p.id);
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/70">
                        <td className="p-3 font-mono font-semibold">{p.uhid}</td>
                        <td className="p-3 font-bold text-slate-900">{p.patient_name}</td>
                        <td className="p-3">
                          {p.age} {p.age_unit} / {p.gender}
                        </td>
                        <td className="p-3">{p.mobile_number || "—"}</td>
                        <td className="p-3 text-slate-600">{p.address || "—"}</td>
                        <td className="p-3">
                          <Badge variant="outline" className="text-[10px]">
                            {pVisits.length} visit(s)
                          </Badge>
                        </td>
                        <td className="p-3 text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs gap-1"
                            onClick={() => setHistoryPatient(p)}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            History &amp; New Visit
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 3: VISITS / OP */}
      {activeTab === "visits" && (
        <div className="print:hidden">
          <ReceptionVisitsSummaryCard
            patients={patients}
            visits={visits}
            invoices={invoices}
            invoiceItems={invoiceItems}
            globalSearch={globalSearch}
            onViewVisitDetails={(p, _v, inv) => {
              if (inv) {
                setViewingInvoice({
                  patient: p,
                  invoice: inv,
                  items: itemsByInvoiceId.get(inv.id) || [],
                });
              } else {
                setHistoryPatient(p);
              }
            }}
          />
        </div>
      )}

      {/* TAB 4: DOCTORS MANAGEMENT */}
      {activeTab === "doctors" && (
        <Card className="border-slate-200 shadow-xs print:hidden">
          <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm font-bold text-[#0B2545] flex items-center gap-2">
                <Stethoscope className="h-4 w-4 text-blue-600" />
                Doctors Management ({doctors.length})
              </CardTitle>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Active doctors appear in the Patient Registration Consultant / Doctor dropdown. Existing OP visit history preserves past doctor names.
              </p>
            </div>
            <Button size="sm" className="bg-blue-600 hover:bg-blue-700 text-white text-xs gap-1.5" onClick={openAddDoctorModal}>
              <PlusCircle className="h-3.5 w-3.5" />
              Add Doctor
            </Button>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {doctors.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No doctors added yet. Click <strong>Add Doctor</strong> to configure consultants for this shop.
              </div>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="p-3">Doctor Name</th>
                    <th className="p-3">Qualification</th>
                    <th className="p-3">Specialization</th>
                    <th className="p-3">Mobile Number</th>
                    <th className="p-3">Consultation Details</th>
                    <th className="p-3">Status</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {doctors.map((doc) => (
                    <tr key={doc.id} className="hover:bg-slate-50/70">
                      <td className="p-3 font-bold text-slate-900">{doc.doctor_name}</td>
                      <td className="p-3">{doc.qualification || "—"}</td>
                      <td className="p-3">{doc.specialization || "—"}</td>
                      <td className="p-3 font-mono">{doc.mobile_number || "—"}</td>
                      <td className="p-3 text-slate-600 max-w-xs truncate">{doc.consultation_details || "—"}</td>
                      <td className="p-3">
                        <Badge
                          variant="outline"
                          className={
                            doc.active
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]"
                              : "bg-slate-100 text-slate-500 border-slate-200 text-[10px]"
                          }
                        >
                          {doc.active ? "Active" : "Inactive"}
                        </Badge>
                      </td>
                      <td className="p-3 text-right">
                        <div className="inline-flex gap-1">
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            onClick={() => openEditDoctorModal(doc)}
                            title="Edit Doctor"
                          >
                            <Edit className="h-3.5 w-3.5 text-blue-600" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            onClick={() => handleToggleDoctor(doc)}
                            title={doc.active ? "Deactivate Doctor" : "Activate Doctor"}
                          >
                            <Power className={`h-3.5 w-3.5 ${doc.active ? "text-amber-600" : "text-emerald-600"}`} />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            onClick={() => handleDeleteDoctor(doc)}
                            title="Delete Doctor"
                          >
                            <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 5: REPORTS */}
      {activeTab === "reports" && (
        <ReceptionReportsTab
          hospitalName={settings.hospital_name || tenant?.name || "RSP MediBill Clinic"}
          patients={patients}
          visits={visits}
          invoices={invoices}
          invoiceItems={invoiceItems}
        />
      )}

      {/* Hospital Settings Modal */}
      <HospitalSettingsModal
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settings={settings}
        onSaved={async (updated) => {
          setSettings(updated);
          const [lUrl, qUrl] = await Promise.all([
            getReceptionAssetSignedUrl(updated.logo_path),
            getReceptionAssetSignedUrl(updated.qr_code_path),
          ]);
          setLogoUrl(lUrl);
          setQrUrl(qUrl);
        }}
      />

      {/* Add / Edit Doctor Modal */}
      <Dialog open={doctorModalOpen} onOpenChange={setDoctorModalOpen}>
        <DialogContent className="sm:max-w-md print:hidden">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-[#0B2545] flex items-center gap-2">
              <Stethoscope className="h-4 w-4 text-blue-600" />
              {editingDoctor ? "Edit Doctor" : "Add Doctor"}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveDoctor} className="space-y-3 text-xs">
            <div>
              <Label className="text-xs font-semibold">Doctor Name *</Label>
              <Input
                value={docNameInput}
                onChange={(e) => setDocNameInput(e.target.value)}
                placeholder="e.g. Dr. M Amarnath Reddy"
                className="text-xs mt-1"
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <Label className="text-xs font-semibold">Qualification</Label>
                <Input
                  value={docQualInput}
                  onChange={(e) => setDocQualInput(e.target.value)}
                  placeholder="e.g. MBBS, MD"
                  className="text-xs mt-1"
                />
              </div>
              <div>
                <Label className="text-xs font-semibold">Specialization</Label>
                <Input
                  value={docSpecInput}
                  onChange={(e) => setDocSpecInput(e.target.value)}
                  placeholder="e.g. General Medicine"
                  className="text-xs mt-1"
                />
              </div>
            </div>
            <div>
              <Label className="text-xs font-semibold">Mobile Number</Label>
              <Input
                value={docMobileInput}
                onChange={(e) => setDocMobileInput(e.target.value)}
                placeholder="10-digit mobile"
                maxLength={10}
                className="text-xs mt-1"
              />
            </div>
            <div>
              <Label className="text-xs font-semibold">Consultation Details (Optional)</Label>
              <Input
                value={docConsultInput}
                onChange={(e) => setDocConsultInput(e.target.value)}
                placeholder="OP timings, room no., fee remarks..."
                className="text-xs mt-1"
              />
            </div>
            <DialogFooter className="gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setDoctorModalOpen(false)} disabled={savingDoctor}>
                Cancel
              </Button>
              <Button type="submit" size="sm" className="bg-blue-600 hover:bg-blue-700 text-white" disabled={savingDoctor}>
                {savingDoctor ? "Saving..." : editingDoctor ? "Save Changes" : "Add Doctor"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Patient History & Follow-up OP Visit Dialog */}
      <Dialog open={Boolean(historyPatient)} onOpenChange={(open) => !open && setHistoryPatient(null)}>
        <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto print:hidden">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-[#0B2545] flex items-center justify-between gap-2">
              <span>{historyPatient?.patient_name} ({historyPatient?.uhid})</span>
              {historyPatient && (
                <Button
                  type="button"
                  size="sm"
                  className="bg-[#00A86B] hover:bg-[#00945E] text-white text-xs h-7"
                  onClick={() => {
                    handleSelectRepeatPatient(historyPatient);
                    setHistoryPatient(null);
                    setActiveTab("registration");
                  }}
                >
                  New OP Visit &amp; Billing
                </Button>
              )}
            </DialogTitle>
          </DialogHeader>

          {historyPatient && (() => {
            const pVisits = visits.filter((v) => v.patient_id === historyPatient.id);
            const firstRegDate = historyPatient.created_at
              ? new Date(historyPatient.created_at).toLocaleDateString("en-IN")
              : "—";
            const lastVisitDate = pVisits.length > 0 ? pVisits[0].visit_date : "—";
            const pStandaloneInvoices = invoices.filter(
              (inv) => inv.patient_id === historyPatient.id && !inv.visit_id
            );

            return (
              <div className="space-y-4 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div><span className="text-slate-400 block text-[10px]">Gender / Age</span><strong>{historyPatient.gender}, {historyPatient.age} {historyPatient.age_unit}</strong></div>
                  <div><span className="text-slate-400 block text-[10px]">Mobile</span><strong>{historyPatient.mobile_number || "—"}</strong></div>
                  <div><span className="text-slate-400 block text-[10px]">First Registration</span><strong>{firstRegDate}</strong></div>
                  <div><span className="text-slate-400 block text-[10px]">Total OP Visits / Last Visit</span><strong>{pVisits.length} • {lastVisitDate}</strong></div>
                  <div className="col-span-2 sm:col-span-4"><span className="text-slate-400 block text-[10px]">Address</span><strong>{historyPatient.address || "—"}</strong></div>
                </div>

                <div className="p-3 rounded-lg border border-blue-200 bg-blue-50/40 space-y-2.5">
                  <div className="font-bold text-blue-900">Quick Follow-Up OP Visit (Generates New Daily Token)</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      value={followUpDoctorId}
                      onChange={(e) => setFollowUpDoctorId(e.target.value)}
                      className="px-2.5 h-9 border border-slate-200 rounded-md text-xs bg-white"
                    >
                      <option value="">-- Select Doctor --</option>
                      {activeDoctors.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.doctor_name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={followUpOpType}
                      onChange={(e) => setFollowUpOpType(e.target.value as ReceptionOpType)}
                      className="px-2.5 h-9 border border-slate-200 rounded-md text-xs bg-white"
                    >
                      <option value="Registered">Registered</option>
                      <option value="Walk-in">Walk-in</option>
                    </select>
                  </div>
                  <Input
                    value={followUpNotes}
                    onChange={(e) => setFollowUpNotes(e.target.value)}
                    placeholder="Visit notes (optional)"
                    className="text-xs bg-white"
                  />
                  <Button
                    size="sm"
                    className="bg-blue-600 hover:bg-blue-700 text-white text-xs"
                    onClick={handleCreateFollowUp}
                    disabled={savingFollowUp}
                  >
                    {savingFollowUp ? "Creating Visit..." : "Generate Token & Save OP Visit"}
                  </Button>
                </div>

                <div className="space-y-2">
                  <div className="font-bold text-slate-700">Patient Visit History</div>
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                        <tr>
                          <th className="p-2">Date</th>
                          <th className="p-2">Token</th>
                          <th className="p-2">Doctor</th>
                          <th className="p-2 text-right">OP Fees</th>
                          <th className="p-2">Services</th>
                          <th className="p-2 text-right">Total Bill</th>
                          <th className="p-2">Payment</th>
                          <th className="p-2 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {pVisits.map((v) => {
                          const inv = invoiceByVisitId.get(v.id);
                          const invItems = inv ? itemsByInvoiceId.get(inv.id) || [] : [];
                          const svcNames = invItems
                            .filter((it) => it.item_type === "additional_service")
                            .map((it) => it.item_name)
                            .join(" + ");
                          const opFeeVal = inv ? Number(inv.op_fee) : Number(v.op_fee || 0);
                          const totalBillVal = inv ? Number(inv.total_amount) : opFeeVal;

                          return (
                            <tr key={v.id} className="hover:bg-slate-50/70">
                              <td className="p-2 whitespace-nowrap">{v.visit_date}</td>
                              <td className="p-2 font-bold text-blue-700">#{v.token_number}</td>
                              <td className="p-2">{v.doctor_name || "—"}</td>
                              <td className="p-2 text-right">₹{opFeeVal.toFixed(0)}</td>
                              <td className="p-2">{svcNames || "—"}</td>
                              <td className="p-2 text-right font-bold">₹{totalBillVal.toFixed(0)}</td>
                              <td className="p-2">
                                {inv ? (
                                  <Badge
                                    variant="outline"
                                    className={
                                      inv.payment_status === "Paid"
                                        ? "bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]"
                                        : inv.payment_status === "Partially Paid"
                                          ? "bg-amber-50 text-amber-700 border-amber-200 text-[10px]"
                                          : "bg-rose-50 text-rose-700 border-rose-200 text-[10px]"
                                    }
                                  >
                                    {inv.payment_status}
                                  </Badge>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                              <td className="p-2 text-right whitespace-nowrap space-x-1">
                                {inv && (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 px-2 text-xs text-blue-700"
                                      onClick={() =>
                                        setViewingInvoice({
                                          patient: historyPatient,
                                          invoice: inv,
                                          items: invItems,
                                        })
                                      }
                                    >
                                      View
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 px-2 text-xs text-[#00A86B]"
                                      onClick={() => triggerDirectInvoicePrint(historyPatient, inv, invItems)}
                                    >
                                      Print Bill
                                    </Button>
                                  </>
                                )}
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2 text-xs gap-1"
                                  onClick={() => triggerDirectA4Print(historyPatient, v)}
                                >
                                  <Printer className="h-3 w-3" />
                                  OP
                                </Button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {pStandaloneInvoices.length > 0 && (
                  <div className="space-y-2">
                    <div className="font-bold text-slate-700">Additional Services Invoices (No OP Visit)</div>
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                      {pStandaloneInvoices.map((inv) => {
                        const invItems = itemsByInvoiceId.get(inv.id) || [];
                        return (
                          <div key={inv.id} className="p-2.5 flex items-center justify-between gap-2">
                            <div>
                              <div className="font-bold text-slate-900">
                                {inv.invoice_number} • {inv.invoice_date} • ₹{Number(inv.total_amount).toFixed(2)} ({inv.payment_status})
                              </div>
                              <div className="text-slate-500">
                                {invItems.map((it) => it.item_name).join(" + ") || "Additional Services"}
                              </div>
                            </div>
                            <div className="flex gap-1">
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 text-xs text-blue-700"
                                onClick={() => setViewingInvoice({ patient: historyPatient, invoice: inv, items: invItems })}
                              >
                                View
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs gap-1"
                                onClick={() => triggerDirectInvoicePrint(historyPatient, inv, invItems)}
                              >
                                <Printer className="h-3 w-3 text-[#00A86B]" />
                                Print
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setHistoryPatient(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Quick Add New Service Modal (Registration) */}
      <Dialog open={quickSvcOpen} onOpenChange={setQuickSvcOpen}>
        <DialogContent className="sm:max-w-sm print:hidden">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-[#0B2545]">Add New Service</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveQuickService} className="space-y-3 text-xs">
            <div>
              <Label className="text-xs font-semibold">Service Name *</Label>
              <Input
                value={quickSvcName}
                onChange={(e) => setQuickSvcName(e.target.value)}
                placeholder="e.g. Dressing, Nebulization"
                className="mt-1 text-xs"
                required
              />
            </div>
            <div>
              <Label className="text-xs font-semibold">Service Amount (₹) *</Label>
              <Input
                type="number"
                min={0}
                step="0.01"
                value={quickSvcAmount}
                onChange={(e) => setQuickSvcAmount(e.target.value)}
                placeholder="e.g. 150"
                className="mt-1 text-xs"
                required
              />
            </div>
            <div>
              <Label className="text-xs font-semibold">Service Description (Optional)</Label>
              <Input
                value={quickSvcDesc}
                onChange={(e) => setQuickSvcDesc(e.target.value)}
                placeholder="Optional test or service notes..."
                className="mt-1 text-xs"
              />
            </div>
            <DialogFooter className="gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setQuickSvcOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" className="bg-blue-600 text-white" disabled={savingQuickSvc}>
                {savingQuickSvc ? "Saving..." : "Save Service"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* View Invoice Details Modal */}
      <Dialog open={Boolean(viewingInvoice)} onOpenChange={(open) => !open && setViewingInvoice(null)}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto print:hidden">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-[#0B2545]">
              Invoice {viewingInvoice?.invoice.invoice_number}
            </DialogTitle>
          </DialogHeader>
          {viewingInvoice && (
            <div className="space-y-3 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 grid grid-cols-2 gap-2">
                <div><span className="text-slate-500">Patient:</span> <strong>{viewingInvoice.patient.patient_name}</strong></div>
                <div><span className="text-slate-500">UHID:</span> <strong className="font-mono">{viewingInvoice.patient.uhid}</strong></div>
                <div><span className="text-slate-500">Date:</span> <strong>{viewingInvoice.invoice.invoice_date}</strong></div>
                <div><span className="text-slate-500">Token:</span> <strong>{viewingInvoice.invoice.token_number ? `#${viewingInvoice.invoice.token_number}` : "—"}</strong></div>
              </div>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                {viewingInvoice.items.map((it) => (
                  <div key={it.id} className="p-2.5 flex justify-between">
                    <span>{it.item_name} (x{it.quantity})</span>
                    <strong>₹{Number(it.line_total).toFixed(2)}</strong>
                  </div>
                ))}
              </div>
              <div className="p-3 rounded-lg bg-blue-50/50 border border-blue-200 space-y-1">
                <div className="flex justify-between"><span>Total Amount</span><strong>₹{Number(viewingInvoice.invoice.total_amount).toFixed(2)}</strong></div>
                <div className="flex justify-between"><span>Payment Mode</span><strong>{viewingInvoice.invoice.payment_mode}</strong></div>
                <div className="flex justify-between"><span>Paid (Cash: ₹{Number(viewingInvoice.invoice.cash_amount).toFixed(2)} | Online: ₹{Number(viewingInvoice.invoice.online_amount).toFixed(2)})</span><strong className="text-emerald-700">₹{Number(viewingInvoice.invoice.paid_amount).toFixed(2)}</strong></div>
                <div className="flex justify-between"><span>Balance</span><strong className="text-rose-600">₹{Number(viewingInvoice.invoice.balance_amount).toFixed(2)}</strong></div>
              </div>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" size="sm" onClick={() => setViewingInvoice(null)}>
              Close
            </Button>
            {viewingInvoice && (
              <Button
                size="sm"
                className="bg-[#00A86B] hover:bg-[#00945E] text-white gap-1.5"
                onClick={() =>
                  triggerDirectInvoicePrint(
                    viewingInvoice.patient,
                    viewingInvoice.invoice,
                    viewingInvoice.items
                  )
                }
              >
                <Printer className="h-3.5 w-3.5" />
                Print Invoice
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}
