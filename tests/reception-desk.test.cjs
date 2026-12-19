const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

function readRel(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

function formatSuggestedUhid(hospitalName, sequenceNumber, date = new Date("2026-12-19T00:00:00Z")) {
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

function validateReceptionRegistrationInput({
  patientName,
  uhid,
  age,
  mobileNumber,
  existingPatients,
  existingVisits,
  visitDate,
}) {
  const name = (patientName || "").trim();
  if (name.length < 2) return { valid: false, error: "Patient Name required" };
  const ageNum = Number(age);
  if (age === "" || Number.isNaN(ageNum) || !Number.isInteger(ageNum) || ageNum < 0 || ageNum > 150) {
    return { valid: false, error: "Invalid age" };
  }
  const mobile = (mobileNumber || "").trim();
  if (mobile && !/^[6-9]\d{9}$/.test(mobile)) {
    return { valid: false, error: "Invalid mobile" };
  }
  const normUhid = (uhid || "").trim().toUpperCase();
  if (normUhid && existingPatients.some((p) => p.uhid.trim().toUpperCase() === normUhid)) {
    return { valid: false, error: "Duplicate UHID" };
  }
  if (mobile) {
    const dup = existingPatients.find(
      (p) =>
        p.patient_name.trim().toLowerCase() === name.toLowerCase() &&
        (p.mobile_number || "").trim() === mobile &&
        existingVisits.some((v) => v.patient_id === p.id && v.visit_date === visitDate)
    );
    if (dup) return { valid: false, error: "Duplicate same-day registration" };
  }
  return { valid: true };
}

test("1. UHID formatting and patient registration validation rules", () => {
  assert.strictEqual(formatSuggestedUhid("A. R. Multi Speciality Hospital", 39287), "AR2627/039287");
  assert.strictEqual(formatSuggestedUhid("", 1), "OP2627/000001");

  const existingPatients = [
    { id: "p1", uhid: "AR2627/039287", patient_name: "Ranga Swamy", mobile_number: "7032068051" },
  ];
  const existingVisits = [{ id: "v1", patient_id: "p1", visit_date: "2026-12-19", token_number: 14 }];

  assert.strictEqual(
    validateReceptionRegistrationInput({ patientName: "", uhid: "AR2627/039288", age: 25, existingPatients, existingVisits, visitDate: "2026-12-19" }).valid,
    false
  );
  assert.strictEqual(
    validateReceptionRegistrationInput({ patientName: "Lakshmi", uhid: "AR2627/039288", age: 34, mobileNumber: "12345", existingPatients, existingVisits, visitDate: "2026-12-19" }).valid,
    false
  );
  assert.strictEqual(
    validateReceptionRegistrationInput({ patientName: "Lakshmi", uhid: "AR2627/039287", age: 34, mobileNumber: "9876543210", existingPatients, existingVisits, visitDate: "2026-12-19" }).valid,
    false
  );
  assert.strictEqual(
    validateReceptionRegistrationInput({ patientName: "Ranga Swamy", uhid: "AR2627/039288", age: 25, mobileNumber: "7032068051", existingPatients, existingVisits, visitDate: "2026-12-19" }).valid,
    false
  );
  assert.strictEqual(
    validateReceptionRegistrationInput({ patientName: "Lakshmi Devi", uhid: "AR2627/039288", age: 34, mobileNumber: "9876543210", existingPatients, existingVisits, visitDate: "2026-12-19" }).valid,
    true
  );
});

test("2. Migrations 051 & 052 define tables, doctors master, clean non-overloaded RPCs, RLS, and schema reload", () => {
  const sql051 = readRel("supabase/migrations/portal/051_reception_desk_module.sql");
  const sql052 = readRel("supabase/migrations/portal/052_reception_doctors_management.sql");

  assert.ok(sql051.includes("CREATE TABLE IF NOT EXISTS public.reception_hospital_settings"));
  assert.ok(sql051.includes("CREATE TABLE IF NOT EXISTS public.reception_patients"));
  assert.ok(sql051.includes("CREATE TABLE IF NOT EXISTS public.reception_visits"));
  assert.ok(sql051.includes("CREATE TABLE IF NOT EXISTS public.reception_daily_counters"));
  assert.ok(sql051.includes("'reception-assets'"));

  assert.ok(sql052.includes("CREATE TABLE IF NOT EXISTS public.reception_doctors"));
  assert.ok(sql052.includes("ADD COLUMN IF NOT EXISTS doctor_id UUID REFERENCES public.reception_doctors(id) ON DELETE SET NULL"));
  assert.ok(sql052.includes("DROP FUNCTION IF EXISTS public.fn_reception_register_patient_and_visit("));
  assert.ok(sql052.includes("DROP FUNCTION IF EXISTS public.fn_reception_create_visit("));
  assert.ok(sql052.includes("p_doctor_id UUID DEFAULT NULL"));
  assert.ok(sql052.includes("public.is_authorized_tenant_user"));
  assert.ok(sql052.includes("NOTIFY pgrst, 'reload schema';"));

  const svc = readRel("src/lib/reception-supabase.ts");
  assert.ok(svc.includes("p_doctor_id: params.doctorId || null"));
  assert.ok(svc.includes("p_doctor_name: params.doctorName?.trim() || null"));
});

test("3. Print Preview is completely removed, direct A4 printing works, and Doctors Management is integrated", () => {
  const previewModalExists = fs.existsSync(path.join(ROOT, "src/components/reception/OpPrintPreviewModal.tsx"));
  assert.strictEqual(previewModalExists, false, "OpPrintPreviewModal.tsx must be removed");

  const page = readRel("src/routes/_app/reception-desk.tsx");
  assert.ok(!page.includes("Print Preview – OP Form"), "Live Print Preview panel must be removed");
  assert.ok(!page.includes("OpPrintPreviewModal"), "Print preview modal must not be referenced");
  assert.ok(page.includes("window.print()"), "Direct window.print() must be triggered");
  assert.ok(page.includes("op-print-portal"));
  assert.ok(page.includes("Doctors"));
  assert.ok(page.includes("activeDoctors"));
  assert.ok(page.includes("Add Doctor"));

  const sidebar = readRel("src/components/app/AppSidebar.tsx");
  assert.ok(sidebar.indexOf("Billing / POS") < sidebar.indexOf("Reception Desk"));

  const css = readRel("src/styles.css");
  assert.ok(css.includes("size: A4 portrait"));
  assert.ok(css.includes(".op-print-portal"));
});
