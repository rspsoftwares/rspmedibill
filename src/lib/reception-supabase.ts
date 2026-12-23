import { supabase } from "@/lib/supabase";
import {
  type ReceptionService,
  type ReceptionServiceCategory,
  type ReceptionSelectedServiceItem,
  type ReceptionInvoice,
  type ReceptionInvoiceItem,
  type ReceptionPaymentMode,
  classifyServiceCategory,
} from "@/lib/reception-billing";

export type ReceptionGender = "Male" | "Female" | "Other";
export type ReceptionAgeUnit = "Years" | "Months" | "Days";
export type ReceptionOpType = "Registered" | "Walk-in";

export interface ReceptionPrintSettings {
  paper_size: "A4";
  orientation: "portrait";
  show_logo: boolean;
  show_qr: boolean;
  show_doctor_details: boolean;
  show_clinical_fields: boolean;
  show_visiting_hours: boolean;
  show_clinical_notes: boolean;
  show_vitals: boolean;
  show_disclaimer: boolean;
  header_alignment: "left" | "center" | "right";
  margin_mm: number;
}

export interface ReceptionVisitingHours {
  morning: string;
  evening: string;
  sunday: string;
}

export interface ReceptionHospitalSettings {
  id?: string;
  tenant_id: string;
  hospital_name: string;
  tagline: string;
  specialties: string;
  address: string;
  phone_1: string;
  phone_2: string;
  email: string;
  logo_path: string | null;
  qr_code_path: string | null;
  print_settings: ReceptionPrintSettings;
  visiting_hours: ReceptionVisitingHours;
  footer_text: string;
  created_at?: string;
  updated_at?: string;
}

export interface ReceptionPatient {
  id: string;
  tenant_id: string;
  uhid: string;
  patient_name: string;
  gender: ReceptionGender;
  age: number;
  age_unit: ReceptionAgeUnit;
  mobile_number?: string | null;
  address?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReceptionDoctor {
  id: string;
  tenant_id: string;
  doctor_name: string;
  qualification?: string | null;
  specialization?: string | null;
  mobile_number?: string | null;
  consultation_details?: string | null;
  active: boolean;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReceptionVisit {
  id: string;
  tenant_id: string;
  patient_id: string;
  token_number: number;
  visit_date: string; // YYYY-MM-DD
  visit_time: string;
  op_type: ReceptionOpType;
  doctor_id?: string | null;
  doctor_name?: string | null;
  op_fee?: number | null;
  clinical_notes?: string | null;
  bp?: string | null;
  spo2?: string | null;
  pulse?: string | null;
  physio?: boolean;
  ift?: string | null;
  ift_traction?: string | null;
  ultrasound?: string | null;
  wax?: string | null;
  xray?: string | null;
  next_visit_date?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export const DEFAULT_PRINT_SETTINGS: ReceptionPrintSettings = {
  paper_size: "A4",
  orientation: "portrait",
  show_logo: true,
  show_qr: true,
  show_doctor_details: true,
  show_clinical_fields: true,
  show_visiting_hours: true,
  show_clinical_notes: true,
  show_vitals: true,
  show_disclaimer: true,
  header_alignment: "left",
  margin_mm: 10,
};

export const DEFAULT_VISITING_HOURS: ReceptionVisitingHours = {
  morning: "10:00 a.m to 2:30 p.m",
  evening: "6:30 p.m to 8:30 p.m",
  sunday: "10:00 a.m to 1:00 p.m",
};

export function createDefaultHospitalSettings(
  tenantId: string,
  shopName = "RSP MediBill Clinic"
): ReceptionHospitalSettings {
  return {
    tenant_id: tenantId,
    hospital_name: shopName,
    tagline: "",
    specialties: "General Medicine | Orthopedic | Cardiology | Gynecology | Paediatrics",
    address: "",
    phone_1: "",
    phone_2: "",
    email: "",
    logo_path: null,
    qr_code_path: null,
    print_settings: { ...DEFAULT_PRINT_SETTINGS },
    visiting_hours: { ...DEFAULT_VISITING_HOURS },
    footer_text:
      "This OP sheet is not issued for medicolegal purposes and shall not be used as a medicolegal document.",
  };
}

export function getIstDateString(date = new Date()): string {
  const ist = new Date(date.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

export function getIstTimeString(date = new Date()): string {
  return date.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).toUpperCase();
}

export function formatSuggestedUhid(hospitalName: string, sequenceNumber: number, date = new Date()): string {
  const letters = (hospitalName || "").replace(/[^A-Za-z]/g, "").toUpperCase();
  const prefix = letters.length >= 2 ? letters.slice(0, 2) : "OP";
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const fy =
    month >= 4
      ? `${String(year % 100).padStart(2, "0")}${String((year + 1) % 100).padStart(2, "0")}`
      : `${String((year - 1) % 100).padStart(2, "0")}${String(year % 100).padStart(2, "0")}`;
  return `${prefix}${fy}/${String(Math.max(1, sequenceNumber)).padStart(6, "0")}`;
}

export function validateReceptionRegistrationInput(params: {
  patientName: string;
  uhid: string;
  gender: ReceptionGender;
  age: string | number;
  mobileNumber?: string;
  existingPatients: ReceptionPatient[];
  existingVisits: ReceptionVisit[];
  visitDate: string;
}): { valid: boolean; error?: string } {
  const name = (params.patientName || "").trim();
  if (name.length < 2) {
    return { valid: false, error: "Patient Name is required (minimum 2 characters)." };
  }

  const ageNum = Number(params.age);
  if (params.age === "" || Number.isNaN(ageNum) || !Number.isInteger(ageNum) || ageNum < 0 || ageNum > 150) {
    return { valid: false, error: "Enter a valid Age (0–150)." };
  }

  const mobile = (params.mobileNumber || "").trim();
  if (mobile && !/^[6-9]\d{9}$/.test(mobile)) {
    return { valid: false, error: "Mobile Number must be a valid 10-digit number." };
  }

  const uhid = (params.uhid || "").trim().toUpperCase();
  if (uhid && params.existingPatients.some((p) => p.uhid.trim().toUpperCase() === uhid)) {
    return { valid: false, error: `UHID "${uhid}" already exists. Click refresh to generate a unique UHID.` };
  }

  if (mobile) {
    const duplicateToday = params.existingPatients.find((p) => {
      const sameIdentity =
        p.patient_name.trim().toLowerCase() === name.toLowerCase() &&
        (p.mobile_number || "").trim() === mobile;
      if (!sameIdentity) return false;
      return params.existingVisits.some(
        (v) => v.patient_id === p.id && v.visit_date === params.visitDate
      );
    });
    if (duplicateToday) {
      return {
        valid: false,
        error: `Patient "${name}" (${mobile}) is already registered today (UHID: ${duplicateToday.uhid}). Use Visits / OP to add a follow-up visit.`,
      };
    }
  }

  return { valid: true };
}

function localSettingsKey(tenantId: string) {
  return `rsp_reception_settings_${tenantId}`;
}

export async function fetchReceptionHospitalSettings(
  tenantId: string,
  fallbackShopName?: string
): Promise<ReceptionHospitalSettings> {
  const defaults = createDefaultHospitalSettings(tenantId, fallbackShopName);
  try {
    const { data, error } = await supabase
      .from("reception_hospital_settings")
      .select("*")
      .eq("tenant_id", tenantId)
      .maybeSingle();

    if (!error && data) {
      const merged: ReceptionHospitalSettings = {
        ...defaults,
        ...data,
        print_settings: { ...DEFAULT_PRINT_SETTINGS, ...(data.print_settings || {}) },
        visiting_hours: { ...DEFAULT_VISITING_HOURS, ...(data.visiting_hours || {}) },
      };
      if (typeof window !== "undefined") {
        localStorage.setItem(localSettingsKey(tenantId), JSON.stringify(merged));
      }
      return merged;
    }
  } catch (err) {
    console.warn("[Reception] Settings fetch fallback:", err);
  }

  if (typeof window !== "undefined") {
    try {
      const cached = localStorage.getItem(localSettingsKey(tenantId));
      if (cached) {
        const parsed = JSON.parse(cached);
        return {
          ...defaults,
          ...parsed,
          print_settings: { ...DEFAULT_PRINT_SETTINGS, ...(parsed.print_settings || {}) },
          visiting_hours: { ...DEFAULT_VISITING_HOURS, ...(parsed.visiting_hours || {}) },
        };
      }
    } catch {
      // ignore parse errors
    }
  }
  return defaults;
}

export async function saveReceptionHospitalSettings(
  settings: ReceptionHospitalSettings
): Promise<ReceptionHospitalSettings> {
  const payload = {
    tenant_id: settings.tenant_id,
    hospital_name: settings.hospital_name.trim(),
    tagline: settings.tagline?.trim() || null,
    specialties: settings.specialties?.trim() || null,
    address: settings.address?.trim() || null,
    phone_1: settings.phone_1?.trim() || null,
    phone_2: settings.phone_2?.trim() || null,
    email: settings.email?.trim() || null,
    logo_path: settings.logo_path || null,
    qr_code_path: settings.qr_code_path || null,
    print_settings: settings.print_settings,
    visiting_hours: settings.visiting_hours,
    footer_text: settings.footer_text?.trim() || null,
    updated_at: new Date().toISOString(),
  };

  if (typeof window !== "undefined") {
    localStorage.setItem(localSettingsKey(settings.tenant_id), JSON.stringify(settings));
  }

  const { data, error } = await supabase
    .from("reception_hospital_settings")
    .upsert(payload, { onConflict: "tenant_id" })
    .select()
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return {
    ...settings,
    ...data,
    print_settings: { ...DEFAULT_PRINT_SETTINGS, ...(data.print_settings || {}) },
    visiting_hours: { ...DEFAULT_VISITING_HOURS, ...(data.visiting_hours || {}) },
  };
}

export async function uploadReceptionAsset(
  tenantId: string,
  kind: "logo" | "qr",
  file: File
): Promise<string> {
  const allowed = ["image/png", "image/jpeg", "image/webp"];
  if (!allowed.includes(file.type)) {
    throw new Error("Only PNG, JPG/JPEG, and WEBP images are allowed.");
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Image size must be 5 MB or less.");
  }
  const ext = file.name.split(".").pop()?.toLowerCase() || "png";
  const path = `${tenantId}/${kind}-${Date.now()}.${ext}`;

  const { error } = await supabase.storage
    .from("reception-assets")
    .upload(path, file, { upsert: false, contentType: file.type });

  if (error) {
    throw new Error(`Upload failed: ${error.message}`);
  }
  return path;
}

export async function getReceptionAssetSignedUrl(path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  if (path.startsWith("data:") || path.startsWith("https://")) return path;
  const { data, error } = await supabase.storage
    .from("reception-assets")
    .createSignedUrl(path, 3600);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

export async function fetchReceptionPatients(tenantId: string): Promise<ReceptionPatient[]> {
  const { data, error } = await supabase
    .from("reception_patients")
    .select("*")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false });

  if (error) {
    console.warn("[Reception] fetchReceptionPatients:", error.message);
    return [];
  }
  return (data || []) as ReceptionPatient[];
}

export async function fetchReceptionVisits(tenantId: string): Promise<ReceptionVisit[]> {
  const { data, error } = await supabase
    .from("reception_visits")
    .select("*")
    .eq("tenant_id", tenantId)
    .order("visit_date", { ascending: false })
    .order("token_number", { ascending: false });

  if (error) {
    console.warn("[Reception] fetchReceptionVisits:", error.message);
    return [];
  }
  return (data || []) as ReceptionVisit[];
}

export async function fetchNextUhidFromServer(tenantId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("fn_reception_generate_uhid", {
    p_tenant_id: tenantId,
  });
  if (error || !data) return null;
  return String(data);
}

export async function fetchReceptionDoctors(
  tenantId: string,
  activeOnly = false
): Promise<ReceptionDoctor[]> {
  let query = supabase
    .from("reception_doctors")
    .select("*")
    .eq("tenant_id", tenantId)
    .order("doctor_name", { ascending: true });

  if (activeOnly) {
    query = query.eq("active", true);
  }

  const { data, error } = await query;
  if (error) {
    console.warn("[Reception] fetchReceptionDoctors:", error.message);
    return [];
  }
  return (data || []) as ReceptionDoctor[];
}

export async function createReceptionDoctor(params: {
  tenantId: string;
  doctorName: string;
  qualification?: string;
  specialization?: string;
  mobileNumber?: string;
  consultationDetails?: string;
  createdBy?: string;
}): Promise<ReceptionDoctor> {
  const name = params.doctorName.trim();
  if (name.length < 2) {
    throw new Error("Doctor Name is required (minimum 2 characters).");
  }
  const mobile = (params.mobileNumber || "").trim();
  if (mobile && !/^[6-9]\d{9}$/.test(mobile)) {
    throw new Error("Doctor Mobile Number must be a valid 10-digit number.");
  }

  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("reception_doctors")
    .insert({
      tenant_id: params.tenantId,
      doctor_name: name,
      qualification: params.qualification?.trim() || null,
      specialization: params.specialization?.trim() || null,
      mobile_number: mobile || null,
      consultation_details: params.consultationDetails?.trim() || null,
      active: true,
      created_by: params.createdBy || null,
      created_at: now,
      updated_at: now,
    })
    .select()
    .single();

  if (error || !data) {
    throw new Error(error?.message || "Failed to add doctor.");
  }
  return data as ReceptionDoctor;
}

export async function updateReceptionDoctor(
  doctorId: string,
  tenantId: string,
  patch: {
    doctorName: string;
    qualification?: string;
    specialization?: string;
    mobileNumber?: string;
    consultationDetails?: string;
    active?: boolean;
  }
): Promise<ReceptionDoctor> {
  const name = patch.doctorName.trim();
  if (name.length < 2) {
    throw new Error("Doctor Name is required (minimum 2 characters).");
  }
  const mobile = (patch.mobileNumber || "").trim();
  if (mobile && !/^[6-9]\d{9}$/.test(mobile)) {
    throw new Error("Doctor Mobile Number must be a valid 10-digit number.");
  }

  const { data, error } = await supabase
    .from("reception_doctors")
    .update({
      doctor_name: name,
      qualification: patch.qualification?.trim() || null,
      specialization: patch.specialization?.trim() || null,
      mobile_number: mobile || null,
      consultation_details: patch.consultationDetails?.trim() || null,
      ...(patch.active !== undefined ? { active: patch.active } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", doctorId)
    .eq("tenant_id", tenantId)
    .select()
    .single();

  if (error || !data) {
    throw new Error(error?.message || "Failed to update doctor.");
  }
  return data as ReceptionDoctor;
}

export async function toggleReceptionDoctorActive(
  doctorId: string,
  tenantId: string,
  active: boolean
): Promise<ReceptionDoctor> {
  const { data, error } = await supabase
    .from("reception_doctors")
    .update({ active, updated_at: new Date().toISOString() })
    .eq("id", doctorId)
    .eq("tenant_id", tenantId)
    .select()
    .single();

  if (error || !data) {
    throw new Error(error?.message || "Failed to update doctor status.");
  }
  return data as ReceptionDoctor;
}

export async function deleteReceptionDoctor(doctorId: string, tenantId: string): Promise<void> {
  const { error } = await supabase
    .from("reception_doctors")
    .delete()
    .eq("id", doctorId)
    .eq("tenant_id", tenantId);

  if (error) {
    throw new Error(error.message);
  }
}

export async function registerPatientAndVisit(params: {
  tenantId: string;
  patientName: string;
  gender: ReceptionGender;
  age: number;
  ageUnit: ReceptionAgeUnit;
  mobileNumber?: string;
  address?: string;
  uhid?: string;
  opType: ReceptionOpType;
  doctorId?: string | null;
  doctorName?: string;
  visitDate: string;
  visitTime: string;
  clinicalNotes?: string;
  bp?: string;
  spo2?: string;
  pulse?: string;
  physio?: boolean;
  ift?: string;
  iftTraction?: string;
  ultrasound?: string;
  wax?: string;
  xray?: string;
  nextVisitDate?: string;
  createdBy?: string;
}): Promise<{ patient: ReceptionPatient; visit: ReceptionVisit }> {
  const { data: rpcRes, error: rpcErr } = await supabase.rpc(
    "fn_reception_register_patient_and_visit",
    {
      p_tenant_id: params.tenantId,
      p_patient_name: params.patientName.trim(),
      p_gender: params.gender,
      p_age: params.age,
      p_age_unit: params.ageUnit,
      p_mobile_number: params.mobileNumber?.trim() || null,
      p_address: params.address?.trim() || null,
      p_uhid: params.uhid?.trim().toUpperCase() || null,
      p_op_type: params.opType,
      p_doctor_id: params.doctorId || null,
      p_doctor_name: params.doctorName?.trim() || null,
      p_visit_date: params.visitDate,
      p_visit_time: params.visitTime,
      p_clinical_notes: params.clinicalNotes?.trim() || null,
      p_bp: params.bp?.trim() || null,
      p_spo2: params.spo2?.trim() || null,
      p_pulse: params.pulse?.trim() || null,
      p_physio: Boolean(params.physio),
      p_ift: params.ift?.trim() || null,
      p_ift_traction: params.iftTraction?.trim() || null,
      p_ultrasound: params.ultrasound?.trim() || null,
      p_wax: params.wax?.trim() || null,
      p_xray: params.xray?.trim() || null,
      p_next_visit_date: params.nextVisitDate || null,
      p_created_by: params.createdBy || null,
    }
  );

  if (rpcErr) {
    if (rpcErr.code === "PGRST202" || rpcErr.message?.includes("schema cache")) {
      throw new Error(
        "Reception Desk database RPC is not deployed yet. Please execute Migrations 051 & 052 in Supabase SQL Editor and run `NOTIFY pgrst, 'reload schema';`."
      );
    }
    throw new Error(rpcErr.message);
  }
  if (!rpcRes?.success) {
    throw new Error(rpcRes?.error || "Failed to register patient.");
  }

  return {
    patient: rpcRes.patient as ReceptionPatient,
    visit: rpcRes.visit as ReceptionVisit,
  };
}

export async function createFollowUpOpVisit(params: {
  tenantId: string;
  patientId: string;
  opType: ReceptionOpType;
  doctorId?: string | null;
  doctorName?: string;
  visitDate: string;
  visitTime: string;
  clinicalNotes?: string;
  bp?: string;
  spo2?: string;
  pulse?: string;
  physio?: boolean;
  ift?: string;
  iftTraction?: string;
  ultrasound?: string;
  wax?: string;
  xray?: string;
  nextVisitDate?: string;
  createdBy?: string;
}): Promise<ReceptionVisit> {
  const { data: rpcRes, error: rpcErr } = await supabase.rpc(
    "fn_reception_create_visit",
    {
      p_tenant_id: params.tenantId,
      p_patient_id: params.patientId,
      p_op_type: params.opType,
      p_doctor_id: params.doctorId || null,
      p_doctor_name: params.doctorName?.trim() || null,
      p_visit_date: params.visitDate,
      p_visit_time: params.visitTime,
      p_clinical_notes: params.clinicalNotes?.trim() || null,
      p_bp: params.bp?.trim() || null,
      p_spo2: params.spo2?.trim() || null,
      p_pulse: params.pulse?.trim() || null,
      p_physio: Boolean(params.physio),
      p_ift: params.ift?.trim() || null,
      p_ift_traction: params.iftTraction?.trim() || null,
      p_ultrasound: params.ultrasound?.trim() || null,
      p_wax: params.wax?.trim() || null,
      p_xray: params.xray?.trim() || null,
      p_next_visit_date: params.nextVisitDate || null,
      p_created_by: params.createdBy || null,
    }
  );

  if (rpcErr) {
    if (rpcErr.code === "PGRST202" || rpcErr.message?.includes("schema cache")) {
      throw new Error(
        "Reception Desk database RPC is not deployed yet. Please execute Migrations 051 & 052 in Supabase SQL Editor and run `NOTIFY pgrst, 'reload schema';`."
      );
    }
    throw new Error(rpcErr.message);
  }
  if (!rpcRes?.success) {
    throw new Error(rpcRes?.error || "Failed to create OP visit.");
  }
  return rpcRes.visit as ReceptionVisit;
}

// ==============================================================================
// Services, OP Billing, Invoices & Payments (Migration 054)
// ==============================================================================

export async function fetchReceptionServices(
  tenantId: string,
  activeOnly = false
): Promise<ReceptionService[]> {
  let query = supabase
    .from("reception_services")
    .select("*")
    .eq("tenant_id", tenantId)
    .order("service_name", { ascending: true });

  if (activeOnly) {
    query = query.eq("active", true);
  }

  const { data, error } = await query;
  if (error) {
    console.warn("[Reception] fetchReceptionServices:", error.message);
    return [];
  }
  return (data || []) as ReceptionService[];
}

export async function seedDefaultReceptionServices(tenantId: string): Promise<void> {
  const { error } = await supabase.rpc("fn_reception_seed_default_services", {
    p_tenant_id: tenantId,
  });
  if (error) {
    console.warn("[Reception] seedDefaultReceptionServices:", error.message);
  }
}

export async function createReceptionService(params: {
  tenantId: string;
  serviceName: string;
  description?: string;
  defaultAmount: number;
  allowAmountEdit?: boolean;
  serviceCategory?: ReceptionServiceCategory;
  createdBy?: string;
}): Promise<ReceptionService> {
  const name = params.serviceName.trim();
  if (name.length < 2) {
    throw new Error("Service Name is required (minimum 2 characters).");
  }
  const amount = Math.max(0, Number(params.defaultAmount) || 0);
  const category = classifyServiceCategory(name, params.serviceCategory);
  const now = new Date().toISOString();

  const { data, error } = await supabase
    .from("reception_services")
    .insert({
      tenant_id: params.tenantId,
      service_name: name,
      description: params.description?.trim() || null,
      default_amount: amount,
      allow_amount_edit: params.allowAmountEdit ?? true,
      service_category: category,
      active: true,
      created_by: params.createdBy || null,
      created_at: now,
      updated_at: now,
    })
    .select()
    .single();

  if (error) {
    if (error.code === "23505") {
      throw new Error(`Service "${name}" already exists.`);
    }
    throw new Error(error.message || "Failed to create service.");
  }
  return data as ReceptionService;
}

export async function updateReceptionService(
  serviceId: string,
  tenantId: string,
  patch: {
    serviceName: string;
    description?: string;
    defaultAmount: number;
    allowAmountEdit?: boolean;
    active?: boolean;
  }
): Promise<ReceptionService> {
  const name = patch.serviceName.trim();
  if (name.length < 2) {
    throw new Error("Service Name is required (minimum 2 characters).");
  }
  const amount = Math.max(0, Number(patch.defaultAmount) || 0);
  const category = classifyServiceCategory(name);

  const { data, error } = await supabase
    .from("reception_services")
    .update({
      service_name: name,
      ...(patch.description !== undefined ? { description: patch.description.trim() || null } : {}),
      default_amount: amount,
      ...(patch.allowAmountEdit !== undefined ? { allow_amount_edit: patch.allowAmountEdit } : {}),
      ...(patch.active !== undefined ? { active: patch.active } : {}),
      service_category: category,
      updated_at: new Date().toISOString(),
    })
    .eq("id", serviceId)
    .eq("tenant_id", tenantId)
    .select()
    .single();

  if (error || !data) {
    if (error?.code === "23505") {
      throw new Error(`Service "${name}" already exists.`);
    }
    throw new Error(error?.message || "Failed to update service.");
  }
  return data as ReceptionService;
}

export async function toggleReceptionServiceActive(
  serviceId: string,
  tenantId: string,
  active: boolean
): Promise<ReceptionService> {
  const { data, error } = await supabase
    .from("reception_services")
    .update({ active, updated_at: new Date().toISOString() })
    .eq("id", serviceId)
    .eq("tenant_id", tenantId)
    .select()
    .single();

  if (error || !data) {
    throw new Error(error?.message || "Failed to update service status.");
  }
  return data as ReceptionService;
}

export async function fetchReceptionInvoices(tenantId: string): Promise<ReceptionInvoice[]> {
  const { data, error } = await supabase
    .from("reception_invoices")
    .select("*")
    .eq("tenant_id", tenantId)
    .order("invoice_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) {
    console.warn("[Reception] fetchReceptionInvoices:", error.message);
    return [];
  }
  return (data || []) as ReceptionInvoice[];
}

export async function fetchReceptionInvoiceItems(tenantId: string): Promise<ReceptionInvoiceItem[]> {
  const { data, error } = await supabase
    .from("reception_invoice_items")
    .select("*")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: true });

  if (error) {
    console.warn("[Reception] fetchReceptionInvoiceItems:", error.message);
    return [];
  }
  return (data || []) as ReceptionInvoiceItem[];
}

export async function registerPatientAndVisitWithBilling(params: {
  tenantId: string;
  patientId?: string | null;
  patientName?: string;
  gender?: ReceptionGender;
  age?: number;
  ageUnit?: ReceptionAgeUnit;
  mobileNumber?: string;
  address?: string;
  uhid?: string;
  opType: ReceptionOpType;
  doctorId?: string | null;
  doctorName?: string;
  visitDate: string;
  visitTime: string;
  opFee: number;
  services: ReceptionSelectedServiceItem[];
  paymentMode: ReceptionPaymentMode;
  cashAmount: number;
  onlineAmount: number;
  transactionRef?: string;
  idempotencyKey?: string;
  clinicalNotes?: string;
  bp?: string;
  spo2?: string;
  pulse?: string;
  nextVisitDate?: string;
  createdBy?: string;
}): Promise<{
  patient: ReceptionPatient;
  visit: ReceptionVisit;
  invoice: ReceptionInvoice;
  duplicatePrevented?: boolean;
}> {
  const { data: rpcRes, error: rpcErr } = await supabase.rpc(
    "fn_reception_register_with_billing",
    {
      p_tenant_id: params.tenantId,
      p_patient_id: params.patientId || null,
      p_patient_name: params.patientName?.trim() || null,
      p_gender: params.gender || "Male",
      p_age: params.age ?? 0,
      p_age_unit: params.ageUnit || "Years",
      p_mobile_number: params.mobileNumber?.trim() || null,
      p_address: params.address?.trim() || null,
      p_uhid: params.uhid?.trim().toUpperCase() || null,
      p_op_type: params.opType,
      p_doctor_id: params.doctorId || null,
      p_doctor_name: params.doctorName?.trim() || null,
      p_visit_date: params.visitDate,
      p_visit_time: params.visitTime,
      p_op_fee: Math.max(0, Number(params.opFee) || 0),
      p_services: params.services,
      p_payment_mode: params.paymentMode,
      p_cash_amount: Math.max(0, Number(params.cashAmount) || 0),
      p_online_amount: Math.max(0, Number(params.onlineAmount) || 0),
      p_transaction_ref: params.transactionRef?.trim() || null,
      p_idempotency_key: params.idempotencyKey || null,
      p_clinical_notes: params.clinicalNotes?.trim() || null,
      p_bp: params.bp?.trim() || null,
      p_spo2: params.spo2?.trim() || null,
      p_pulse: params.pulse?.trim() || null,
      p_next_visit_date: params.nextVisitDate || null,
      p_created_by: params.createdBy || null,
    }
  );

  if (rpcErr) {
    if (rpcErr.code === "PGRST202" || rpcErr.message?.includes("schema cache")) {
      throw new Error(
        "Reception Billing database RPC is not deployed yet. Please execute Migration 054 in Supabase SQL Editor and run `NOTIFY pgrst, 'reload schema';`."
      );
    }
    throw new Error(rpcErr.message);
  }
  if (!rpcRes?.success) {
    throw new Error(rpcRes?.error || "Failed to register patient and generate invoice.");
  }

  return {
    patient: rpcRes.patient as ReceptionPatient,
    visit: rpcRes.visit as ReceptionVisit,
    invoice: rpcRes.invoice as ReceptionInvoice,
    duplicatePrevented: Boolean(rpcRes.duplicate_prevented),
  };
}

export async function createAdditionalServicesInvoice(params: {
  tenantId: string;
  patientId: string;
  invoiceDate: string;
  services: ReceptionSelectedServiceItem[];
  paymentMode: ReceptionPaymentMode;
  cashAmount: number;
  onlineAmount: number;
  transactionRef?: string;
  idempotencyKey?: string;
  notes?: string;
  createdBy?: string;
}): Promise<{ invoice: ReceptionInvoice; duplicatePrevented?: boolean }> {
  const { data: rpcRes, error: rpcErr } = await supabase.rpc(
    "fn_reception_create_service_invoice",
    {
      p_tenant_id: params.tenantId,
      p_patient_id: params.patientId,
      p_invoice_date: params.invoiceDate,
      p_services: params.services,
      p_payment_mode: params.paymentMode,
      p_cash_amount: Math.max(0, Number(params.cashAmount) || 0),
      p_online_amount: Math.max(0, Number(params.onlineAmount) || 0),
      p_transaction_ref: params.transactionRef?.trim() || null,
      p_idempotency_key: params.idempotencyKey || null,
      p_notes: params.notes?.trim() || null,
      p_created_by: params.createdBy || null,
    }
  );

  if (rpcErr) {
    if (rpcErr.code === "PGRST202" || rpcErr.message?.includes("schema cache")) {
      throw new Error(
        "Reception Services Billing RPC is not deployed yet. Please execute Migration 054 in Supabase SQL Editor and run `NOTIFY pgrst, 'reload schema';`."
      );
    }
    throw new Error(rpcErr.message);
  }
  if (!rpcRes?.success) {
    throw new Error(rpcRes?.error || "Failed to save additional services invoice.");
  }

  return {
    invoice: rpcRes.invoice as ReceptionInvoice,
    duplicatePrevented: Boolean(rpcRes.duplicate_prevented),
  };
}
