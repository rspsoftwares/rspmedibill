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
} from "lucide-react";
import { useTenant } from "@/lib/tenant";
import { getUser } from "@/lib/auth";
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
  registerPatientAndVisit,
  createFollowUpOpVisit,
} from "@/lib/reception-supabase";
import { OpFormPrintSheet } from "@/components/reception/OpFormPrintSheet";
import { HospitalSettingsModal } from "@/components/reception/HospitalSettingsModal";

export const Route = createFileRoute("/_app/reception-desk")({
  head: () => ({
    meta: [
      { title: "Reception Desk · RSP MediBill" },
      { name: "description", content: "Patient registration, OP token queue, doctors, and direct A4 OP printing." },
    ],
  }),
  component: ReceptionDeskPage,
});

type DeskTab = "registration" | "patients" | "visits" | "doctors" | "reports";

function ReceptionDeskPage() {
  const tenant = useTenant();
  const user = getUser();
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

  // Registration Form State
  const [patientName, setPatientName] = useState("");
  const [uhid, setUhid] = useState("");
  const [gender, setGender] = useState<ReceptionGender>("Male");
  const [age, setAge] = useState("");
  const [ageUnit, setAgeUnit] = useState<ReceptionAgeUnit>("Years");
  const [mobileNumber, setMobileNumber] = useState("");
  const [opType, setOpType] = useState<ReceptionOpType>("Registered");
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>("");
  const [visitDate, setVisitDate] = useState(() => getIstDateString());
  const [visitTime, setVisitTime] = useState(() => getIstTimeString());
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

  // Direct Print State (NO Print Preview UI/Modal)
  const [directPrintData, setDirectPrintData] = useState<{
    patient: Partial<ReceptionPatient>;
    visit: Partial<ReceptionVisit>;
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

  // Cleanup print portal after browser print dialog closes
  useEffect(() => {
    const handleAfterPrint = () => setDirectPrintData(null);
    window.addEventListener("afterprint", handleAfterPrint);
    return () => window.removeEventListener("afterprint", handleAfterPrint);
  }, []);

  const triggerDirectA4Print = (patient: Partial<ReceptionPatient>, visit: Partial<ReceptionVisit>) => {
    setDirectPrintData({ patient, visit });
    requestAnimationFrame(() => {
      setTimeout(() => {
        window.print();
      }, 60);
    });
  };

  const loadAll = async () => {
    setLoading(true);
    try {
      const [s, pList, vList, dList] = await Promise.all([
        fetchReceptionHospitalSettings(tenantId, tenant?.name),
        fetchReceptionPatients(tenantId),
        fetchReceptionVisits(tenantId),
        fetchReceptionDoctors(tenantId, false),
      ]);
      setSettings(s);
      setPatients(pList);
      setVisits(vList);
      setDoctors(dList);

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

  const nextTokenPreview = useMemo(() => {
    const maxTok = visits
      .filter((v) => v.visit_date === visitDate)
      .reduce((max, v) => Math.max(max, v.token_number), 0);
    return maxTok + 1;
  }, [visits, visitDate]);

  const handleRefreshUhid = async () => {
    const serverUhid = await fetchNextUhidFromServer(tenantId).catch(() => null);
    setUhid(serverUhid || formatSuggestedUhid(settings.hospital_name, patients.length + 1));
  };

  const handleClearForm = async () => {
    setPatientName("");
    setGender("Male");
    setAge("");
    setAgeUnit("Years");
    setMobileNumber("");
    setOpType("Registered");
    setAddress("");
    setClinicalNotes("");
    setBp("");
    setSpo2("");
    setPulse("");
    setNextVisitDate("");
    setVisitDate(getIstDateString());
    setVisitTime(getIstTimeString());
    await handleRefreshUhid();
  };

  const handleSaveRegistration = async (afterAction: "stay" | "new" | "print") => {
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

    const selectedDoc = activeDoctors.find((d) => d.id === selectedDoctorId) || null;

    setSaving(true);
    try {
      const { patient, visit } = await registerPatientAndVisit({
        tenantId,
        patientName,
        gender,
        age: Number(age),
        ageUnit,
        mobileNumber,
        address,
        uhid,
        opType,
        doctorId: selectedDoc?.id || null,
        doctorName: selectedDoc?.doctor_name || undefined,
        visitDate,
        visitTime,
        clinicalNotes,
        bp,
        spo2,
        pulse,
        nextVisitDate: nextVisitDate || undefined,
        createdBy: user?.name || "Reception",
      });

      setPatients((prev) => [patient, ...prev]);
      setVisits((prev) => [visit, ...prev]);
      toast.success(`Registered ${patient.patient_name} (Token #${visit.token_number}, UHID: ${patient.uhid})`);

      if (afterAction === "print") {
        triggerDirectA4Print(patient, visit);
      }
      if (afterAction === "new" || afterAction === "print") {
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

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 print:hidden">
        {(
          [
            ["registration", "Patient Registration", UserPlus],
            ["patients", `Patients (${patients.length})`, Users],
            ["visits", `Visits / OP (${visits.length})`, CalendarClock],
            ["doctors", `Doctors (${activeDoctors.length})`, Stethoscope],
            ["reports", "Reports", FileBarChart2],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveTab(key)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border transition-all cursor-pointer ${
              activeTab === key
                ? "bg-white text-blue-700 border-blue-300 shadow-xs"
                : "bg-slate-100/70 text-slate-600 border-transparent hover:bg-white hover:border-slate-200"
            }`}
          >
            <Icon className="h-4 w-4" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: PATIENT REGISTRATION (No Print Preview Panel) */}
      {activeTab === "registration" && (
        <div className="space-y-5 print:hidden">
          <Card className="border-slate-200 shadow-xs">
            <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-row items-center justify-between">
              <CardTitle className="text-sm font-bold text-[#0B2545] flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-blue-600" />
                Add Patient (Reception)
              </CardTitle>
              <Badge variant="outline" className="text-[11px] bg-blue-50 text-blue-700 border-blue-200">
                Next Token: #{nextTokenPreview}
              </Badge>
            </CardHeader>
            <CardContent className="p-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <Label className="text-xs font-semibold">Patient Name *</Label>
                  <Input
                    value={patientName}
                    onChange={(e) => setPatientName(e.target.value)}
                    placeholder="Enter patient full name"
                    className="text-xs mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs font-semibold">UHID (Auto-Generated)</Label>
                  <div className="flex gap-1.5 mt-1">
                    <Input
                      value={uhid}
                      onChange={(e) => setUhid(e.target.value.toUpperCase())}
                      className="text-xs font-mono font-bold"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-9 w-9 shrink-0"
                      onClick={handleRefreshUhid}
                      title="Generate New UHID"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
                <div>
                  <Label className="text-xs font-semibold">Mobile Number</Label>
                  <Input
                    value={mobileNumber}
                    onChange={(e) => setMobileNumber(e.target.value)}
                    placeholder="10-digit mobile"
                    maxLength={10}
                    className="text-xs mt-1"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <Label className="text-xs font-semibold">Gender *</Label>
                  <div className="flex items-center gap-4 mt-2">
                    {(["Male", "Female", "Other"] as const).map((g) => (
                      <label key={g} className="flex items-center gap-1.5 cursor-pointer font-medium">
                        <input
                          type="radio"
                          name="reception-gender"
                          checked={gender === g}
                          onChange={() => setGender(g)}
                        />
                        <span>{g}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div>
                  <Label className="text-xs font-semibold">Age *</Label>
                  <div className="flex gap-1.5 mt-1">
                    <Input
                      type="number"
                      min={0}
                      max={150}
                      value={age}
                      onChange={(e) => setAge(e.target.value)}
                      placeholder="e.g. 25"
                      className="text-xs"
                    />
                    <select
                      value={ageUnit}
                      onChange={(e) => setAgeUnit(e.target.value as ReceptionAgeUnit)}
                      className="px-2 border border-slate-200 rounded-md text-xs bg-white"
                    >
                      <option value="Years">Years</option>
                      <option value="Months">Months</option>
                      <option value="Days">Days</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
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
                    <Label className="text-xs font-semibold">Token No.</Label>
                    <Input value={String(nextTokenPreview)} readOnly className="text-xs font-bold mt-1 bg-slate-50" />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold">Consultant / Doctor</Label>
                    <button
                      type="button"
                      onClick={() => setActiveTab("doctors")}
                      className="text-[10px] font-semibold text-blue-700 hover:underline cursor-pointer"
                    >
                      Manage Doctors
                    </button>
                  </div>
                  <select
                    value={selectedDoctorId}
                    onChange={(e) => setSelectedDoctorId(e.target.value)}
                    className="w-full h-9 px-2.5 border border-slate-200 rounded-md text-xs mt-1 bg-white"
                  >
                    <option value="">
                      {activeDoctors.length === 0 ? "No active doctors (add in Doctors tab)" : "-- Select Doctor --"}
                    </option>
                    {activeDoctors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.doctor_name}
                        {d.specialization ? ` (${d.specialization})` : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <Label className="text-xs font-semibold">Registration Date &amp; Time</Label>
                  <Input value={`${visitDate} • ${visitTime}`} readOnly className="text-xs mt-1 bg-slate-50" />
                </div>

                <div>
                  <Label className="text-xs font-semibold">Address</Label>
                  <Input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Village / Town / Street address"
                    className="text-xs mt-1"
                  />
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setShowVitalsFields((prev) => !prev)}
                  className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                >
                  {showVitalsFields ? "− Hide Vitals & Clinical Notes" : "+ Add Vitals / Clinical Notes (Optional)"}
                </button>
                {showVitalsFields && (
                  <div className="mt-2 p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <Input placeholder="BP (e.g. 120/80)" value={bp} onChange={(e) => setBp(e.target.value)} className="text-xs" />
                      <Input placeholder="SpO2 (e.g. 98%)" value={spo2} onChange={(e) => setSpo2(e.target.value)} className="text-xs" />
                      <Input placeholder="Pulse (e.g. 76)" value={pulse} onChange={(e) => setPulse(e.target.value)} className="text-xs" />
                      <Input type="date" value={nextVisitDate} onChange={(e) => setNextVisitDate(e.target.value)} className="text-xs" />
                    </div>
                    <textarea
                      rows={2}
                      value={clinicalNotes}
                      onChange={(e) => setClinicalNotes(e.target.value)}
                      placeholder="Chief complaints / clinical notes..."
                      className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md text-xs bg-white"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                <Button type="button" variant="outline" size="sm" onClick={handleClearForm} disabled={saving} className="gap-1.5">
                  <RotateCcw className="h-3.5 w-3.5" />
                  Clear
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleSaveRegistration("new")}
                  disabled={saving}
                  className="gap-1.5 border-blue-200 text-blue-700 bg-blue-50/60 hover:bg-blue-100"
                >
                  <PlusCircle className="h-3.5 w-3.5" />
                  Save &amp; New
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => handleSaveRegistration("stay")}
                  disabled={saving}
                  className="gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? "Saving..." : "Save Patient"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => handleSaveRegistration("print")}
                  disabled={saving}
                  className="gap-1.5 bg-[#00A86B] hover:bg-[#00945E] text-white"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Print OP Form
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Recent Patients (Today) */}
          <Card className="border-slate-200 shadow-xs">
            <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <CardTitle className="text-sm font-bold text-[#0B2545]">
                Recent Patients ({filteredRecentVisits.length})
              </CardTitle>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={recentDateFilter}
                  onChange={(e) => {
                    setRecentDateFilter(e.target.value);
                    setRecentPage(1);
                  }}
                  className="text-xs px-2 py-1 border border-slate-200 rounded-md"
                />
                <Input
                  placeholder="Filter table..."
                  value={recentSearch}
                  onChange={(e) => {
                    setRecentSearch(e.target.value);
                    setRecentPage(1);
                  }}
                  className="text-xs h-8 w-44"
                />
              </div>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              {loading ? (
                <div className="p-6 text-center text-xs text-slate-400">Loading patients...</div>
              ) : paginatedRecent.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  No patients registered for {recentDateFilter}.
                </div>
              ) : (
                <>
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="p-2.5">Token</th>
                        <th className="p-2.5">UHID</th>
                        <th className="p-2.5">Patient Name</th>
                        <th className="p-2.5">Age / Gender</th>
                        <th className="p-2.5">Doctor</th>
                        <th className="p-2.5">Time</th>
                        <th className="p-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paginatedRecent.map((v) => {
                        const p = patientMap.get(v.patient_id);
                        if (!p) return null;
                        return (
                          <tr key={v.id} className="hover:bg-slate-50/70">
                            <td className="p-2.5 font-extrabold text-blue-700">#{v.token_number}</td>
                            <td className="p-2.5 font-mono text-[11px]">{p.uhid}</td>
                            <td className="p-2.5 font-bold text-slate-900">{p.patient_name}</td>
                            <td className="p-2.5">
                              {p.age} {p.age_unit?.[0] || "Y"} / {p.gender}
                            </td>
                            <td className="p-2.5 text-slate-600">{v.doctor_name || "—"}</td>
                            <td className="p-2.5 text-slate-500">{v.visit_time}</td>
                            <td className="p-2.5 text-right">
                              <div className="inline-flex gap-1">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7"
                                  onClick={() => triggerDirectA4Print(p, v)}
                                  title="Print OP Form"
                                >
                                  <Printer className="h-3.5 w-3.5 text-[#00A86B]" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7"
                                  onClick={() => setHistoryPatient(p)}
                                  title="View Patient History"
                                >
                                  <Eye className="h-3.5 w-3.5 text-blue-600" />
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>

                  {recentTotalPages > 1 && (
                    <div className="p-2.5 border-t border-slate-100 flex items-center justify-between text-xs">
                      <span className="text-slate-500">
                        Page {recentPage} of {recentTotalPages}
                      </span>
                      <div className="flex gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2"
                          disabled={recentPage <= 1}
                          onClick={() => setRecentPage((p) => p - 1)}
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2"
                          disabled={recentPage >= recentTotalPages}
                          onClick={() => setRecentPage((p) => p + 1)}
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </div>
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
        <Card className="border-slate-200 shadow-xs print:hidden">
          <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-sm font-bold text-[#0B2545]">
              OP Visit Records ({filteredVisitsTab.length})
            </CardTitle>
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={visitsDateFilter}
                onChange={(e) => setVisitsDateFilter(e.target.value)}
                className="text-xs px-2 py-1 border border-slate-200 rounded-md"
              />
              {visitsDateFilter && (
                <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setVisitsDateFilter("")}>
                  Show All Dates
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {filteredVisitsTab.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">No OP visits found for this filter.</div>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="p-3">Date &amp; Time</th>
                    <th className="p-3">Token</th>
                    <th className="p-3">Patient &amp; UHID</th>
                    <th className="p-3">OP Type</th>
                    <th className="p-3">Consultant</th>
                    <th className="p-3">Notes</th>
                    <th className="p-3 text-right">Print</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredVisitsTab.map((v) => {
                    const p = patientMap.get(v.patient_id);
                    return (
                      <tr key={v.id} className="hover:bg-slate-50/70">
                        <td className="p-3">
                          {v.visit_date} • {v.visit_time}
                        </td>
                        <td className="p-3 font-extrabold text-blue-700">#{v.token_number}</td>
                        <td className="p-3">
                          <div className="font-bold text-slate-900">{p?.patient_name || "—"}</div>
                          <div className="font-mono text-[10px] text-slate-500">{p?.uhid || ""}</div>
                        </td>
                        <td className="p-3">{v.op_type}</td>
                        <td className="p-3">{v.doctor_name || "—"}</td>
                        <td className="p-3 text-slate-600 max-w-xs truncate">{v.clinical_notes || "—"}</td>
                        <td className="p-3 text-right">
                          {p && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs gap-1"
                              onClick={() => triggerDirectA4Print(p, v)}
                            >
                              <Printer className="h-3.5 w-3.5 text-[#00A86B]" />
                              Print OP
                            </Button>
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
        <div className="space-y-4 print:hidden">
          <Card className="border-slate-200 shadow-xs">
            <CardContent className="p-4 flex flex-wrap items-end justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <Label className="text-xs font-semibold">From Date</Label>
                  <Input type="date" value={reportFrom} onChange={(e) => setReportFrom(e.target.value)} className="text-xs mt-1" />
                </div>
                <div>
                  <Label className="text-xs font-semibold">To Date</Label>
                  <Input type="date" value={reportTo} onChange={(e) => setReportTo(e.target.value)} className="text-xs mt-1" />
                </div>
              </div>
              <Button size="sm" variant="outline" className="gap-1.5 text-xs" onClick={handleExportReportCsv}>
                <Download className="h-3.5 w-3.5" />
                Export CSV / Excel
              </Button>
            </CardContent>
          </Card>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="border-slate-200"><CardContent className="p-3.5"><div className="text-xs text-slate-500">Total OP Visits</div><div className="text-2xl font-extrabold text-[#0B2545]">{reportVisits.length}</div></CardContent></Card>
            <Card className="border-slate-200"><CardContent className="p-3.5"><div className="text-xs text-slate-500">Registered OP</div><div className="text-2xl font-extrabold text-blue-700">{reportVisits.filter((v) => v.op_type === "Registered").length}</div></CardContent></Card>
            <Card className="border-slate-200"><CardContent className="p-3.5"><div className="text-xs text-slate-500">Walk-in OP</div><div className="text-2xl font-extrabold text-emerald-700">{reportVisits.filter((v) => v.op_type === "Walk-in").length}</div></CardContent></Card>
            <Card className="border-slate-200"><CardContent className="p-3.5"><div className="text-xs text-slate-500">Unique Patients</div><div className="text-2xl font-extrabold text-slate-900">{new Set(reportVisits.map((v) => v.patient_id)).size}</div></CardContent></Card>
          </div>
        </div>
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
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto print:hidden">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-[#0B2545]">
              {historyPatient?.patient_name} ({historyPatient?.uhid})
            </DialogTitle>
          </DialogHeader>

          {historyPatient && (
            <div className="space-y-4 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div><span className="text-slate-400 block text-[10px]">Gender / Age</span><strong>{historyPatient.gender}, {historyPatient.age} {historyPatient.age_unit}</strong></div>
                <div><span className="text-slate-400 block text-[10px]">Mobile</span><strong>{historyPatient.mobile_number || "—"}</strong></div>
                <div className="col-span-2"><span className="text-slate-400 block text-[10px]">Address</span><strong>{historyPatient.address || "—"}</strong></div>
              </div>

              <div className="p-3 rounded-lg border border-blue-200 bg-blue-50/40 space-y-2.5">
                <div className="font-bold text-blue-900">New Follow-Up OP Visit</div>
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
                <div className="font-bold text-slate-700">Previous OP Visits</div>
                {visits
                  .filter((v) => v.patient_id === historyPatient.id)
                  .map((v) => (
                    <div
                      key={v.id}
                      className="p-2.5 rounded-lg border border-slate-200 flex items-center justify-between gap-2"
                    >
                      <div>
                        <div className="font-bold text-slate-900">
                          Token #{v.token_number} • {v.visit_date} ({v.visit_time})
                        </div>
                        <div className="text-slate-500">
                          {v.op_type} • {v.doctor_name || "No Doctor"} {v.clinical_notes ? `• ${v.clinical_notes}` : ""}
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs gap-1"
                        onClick={() => triggerDirectA4Print(historyPatient, v)}
                      >
                        <Printer className="h-3.5 w-3.5 text-[#00A86B]" />
                        Print
                      </Button>
                    </div>
                  ))}
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setHistoryPatient(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Hidden Direct A4 Print Portal (ONLY rendered during direct print, zero Print Preview UI) */}
      {directPrintData && (
        <div className="hidden print:block op-print-portal">
          <OpFormPrintSheet
            settings={settings}
            logoUrl={logoUrl}
            qrUrl={qrUrl}
            patient={directPrintData.patient}
            visit={directPrintData.visit}
          />
        </div>
      )}
    </div>
  );
}
