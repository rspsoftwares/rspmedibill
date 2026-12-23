import type {
  ReceptionDoctor,
  ReceptionHospitalSettings,
  ReceptionPatient,
  ReceptionVisit,
} from "@/lib/reception-supabase";
import { openPrintHtml } from "@/lib/print";

export interface ReceptionOPPrintParams {
  settings: ReceptionHospitalSettings;
  logoUrl?: string | null;
  qrUrl?: string | null;
  patient: Partial<ReceptionPatient>;
  visit: Partial<ReceptionVisit>;
  doctor?: Partial<ReceptionDoctor> | null;
}

function esc(value: unknown): string {
  return String(value ?? "").replace(/[<>&"]/g, (c) => {
    switch (c) {
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case "&":
        return "&amp;";
      case '"':
        return "&quot;";
      default:
        return c;
    }
  });
}

function formatVisitDate(dateStr?: string | null): string {
  if (!dateStr) return "";
  try {
    const dt = new Date(`${dateStr}T00:00:00`);
    if (Number.isNaN(dt.getTime())) return String(dateStr);
    return dt.toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  } catch {
    return String(dateStr);
  }
}

/**
 * Generates a dedicated A4 Portrait Hospital OP Case Paper HTML document
 * driven dynamically from Hospital Settings + Doctor Master + Patient/Visit records.
 * Completely independent from Billing/POS medicine invoice templates.
 */
export function buildReceptionOPPrintHTML(params: ReceptionOPPrintParams): string {
  const { settings, logoUrl, qrUrl, patient, visit, doctor } = params;
  const ps = settings.print_settings;
  const vh = settings.visiting_hours;
  const marginMm = Math.max(5, Math.min(25, Number(ps.margin_mm ?? 10)));
  const align = ps.header_alignment || "left";
  const showClinical = ps.show_clinical_fields !== false;
  const showVitals = ps.show_vitals !== false;
  const showDoctor = ps.show_doctor_details !== false;

  const doctorName = doctor?.doctor_name || visit.doctor_name || "";
  const doctorQual = doctor?.qualification || "";
  const doctorSpec = doctor?.specialization || "";
  const doctorMobile = doctor?.mobile_number || "";
  const doctorRegOrDetails = doctor?.consultation_details || "";

  const phones = [settings.phone_1, settings.phone_2].filter(Boolean).join("  |  ");
  const ageText =
    patient.age !== undefined && patient.age !== null
      ? `${patient.age} ${patient.age_unit || "Years"}`
      : "";
  const genderText = patient.gender || "";
  const formattedDate = formatVisitDate(visit.visit_date);

  const bpVal = showVitals && visit.bp ? esc(visit.bp) : "";
  const prVal = showVitals && visit.pulse ? esc(visit.pulse) : "";
  const spo2Val = showVitals && visit.spo2 ? esc(visit.spo2) : "";
  const notesVal = ps.show_clinical_notes !== false && visit.clinical_notes ? esc(visit.clinical_notes) : "";
  const nextVisitVal = visit.next_visit_date ? formatVisitDate(visit.next_visit_date) : "";

  const knownConditions = [
    "HTN",
    "T2DM",
    "CAD",
    "CKD",
    "COPD / Asthma",
    "Thyroid Disorder",
    "CVA",
    "CLD",
  ];

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>OP Case Paper — ${esc(patient.patient_name || "Patient")} (${esc(patient.uhid || "")})</title>
<style>
  @page {
    size: A4 portrait;
    margin: ${marginMm}mm;
  }
  * {
    box-sizing: border-box;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #0f172a;
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif;
    font-size: 11.5px;
    line-height: 1.38;
  }
  .op-sheet {
    width: 100%;
    max-width: 210mm;
    min-height: calc(297mm - ${marginMm * 2}mm);
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    border: 1.2px solid #cbd5e1;
    background: #ffffff;
  }

  /* 1. Hospital Header Band */
  .hosp-header {
    background: #fef9c3;
    border-bottom: 1.5px solid #94a3b8;
    padding: 10px 14px;
    display: flex;
    align-items: center;
    gap: 14px;
    text-align: ${align};
  }
  .hosp-logo {
    width: 62px;
    height: 62px;
    object-fit: contain;
    shrink: 0;
    border-radius: 6px;
    background: #fff;
    padding: 2px;
    border: 1px solid #e2e8f0;
  }
  .hosp-info {
    flex: 1;
    min-width: 0;
  }
  .hosp-name {
    font-size: 18px;
    font-weight: 900;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    color: #0b2545;
    margin: 0;
  }
  .hosp-tagline {
    font-size: 11px;
    font-weight: 600;
    color: #1e3a8a;
    margin-top: 2px;
  }
  .hosp-specialties {
    font-size: 10px;
    font-weight: 600;
    color: #334155;
    margin-top: 2px;
  }
  .hosp-contact {
    font-size: 10px;
    color: #1e293b;
    margin-top: 3px;
  }

  /* 2. Doctor Band */
  .doctor-band {
    background: #f8fafc;
    border-bottom: 1.5px solid #94a3b8;
    padding: 8px 14px;
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
  }
  .doc-name {
    font-size: 15px;
    font-weight: 800;
    color: #0b2545;
  }
  .doc-meta {
    font-size: 10.5px;
    color: #334155;
    margin-top: 1px;
  }
  .doc-right {
    text-align: right;
    font-size: 10.5px;
    color: #0f172a;
    white-space: nowrap;
  }

  /* 3. Patient & Visit Strip */
  .patient-strip {
    border-bottom: 1.5px solid #94a3b8;
    padding: 9px 14px;
    display: grid;
    grid-template-columns: 1.6fr 1fr;
    gap: 12px;
  }
  .pt-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 16px;
    margin-bottom: 5px;
    align-items: baseline;
  }
  .pt-row:last-child {
    margin-bottom: 0;
  }
  .pt-field {
    display: inline-flex;
    align-items: baseline;
    gap: 5px;
  }
  .pt-label {
    font-weight: 700;
    color: #334155;
  }
  .pt-val {
    font-weight: 700;
    color: #0f172a;
    border-bottom: 1px dotted #64748b;
    min-width: 70px;
    padding: 0 4px 1px 4px;
  }
  .token-pill {
    display: inline-block;
    border: 1.5px solid #0b2545;
    border-radius: 999px;
    padding: 1px 10px;
    font-weight: 900;
    font-size: 12px;
    color: #0b2545;
  }
  .gpe-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 4px;
    font-weight: 700;
    font-size: 11px;
  }
  .gpe-box {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
  }
  .sq {
    width: 11px;
    height: 11px;
    border: 1.2px solid #334155;
    display: inline-block;
  }

  /* 4. Main Two-Column Clinical Body */
  .clinical-body {
    flex: 1;
    display: grid;
    grid-template-columns: ${showClinical ? "1fr 58mm" : "1fr"};
    min-height: 175mm;
  }
  .rx-area {
    padding: 12px 14px;
    ${showClinical ? "border-right: 1.2px solid #cbd5e1;" : ""}
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .rx-heading {
    font-size: 13px;
    font-weight: 900;
    color: #0b2545;
    margin-bottom: 8px;
    letter-spacing: 0.3px;
  }
  .rx-section-label {
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    color: #64748b;
    margin-top: 10px;
    margin-bottom: 3px;
  }
  .rx-notes-text {
    font-size: 11.5px;
    color: #0f172a;
    white-space: pre-wrap;
    margin-bottom: 8px;
  }
  .rx-blank-space {
    flex: 1;
    min-height: 115mm;
  }
  .followup-line {
    padding-top: 8px;
    border-top: 1px dashed #cbd5e1;
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    font-weight: 600;
  }

  .vitals-sidebar {
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    background: #ffffff;
  }
  .vital-line {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin-bottom: 7px;
    font-size: 11px;
  }
  .vital-label {
    font-weight: 700;
    color: #1e293b;
    white-space: nowrap;
  }
  .vital-write {
    flex: 1;
    margin: 0 4px;
    border-bottom: 1px dotted #475569;
    text-align: center;
    font-weight: 700;
    min-height: 14px;
  }
  .vital-unit {
    font-size: 10px;
    color: #475569;
    white-space: nowrap;
  }
  .kco-title {
    font-size: 11px;
    font-weight: 800;
    color: #0b2545;
    margin-top: 8px;
    margin-bottom: 6px;
    border-top: 1px solid #e2e8f0;
    padding-top: 6px;
  }
  .kco-item {
    display: flex;
    align-items: center;
    gap: 7px;
    margin-bottom: 5px;
    font-size: 11px;
    color: #1e293b;
  }
  .kco-others-line {
    flex: 1;
    border-bottom: 1px dotted #475569;
    height: 12px;
  }
  .qr-box {
    margin-top: 10px;
    text-align: center;
    padding-top: 6px;
    border-top: 1px dashed #cbd5e1;
  }
  .qr-box img {
    width: 78px;
    height: 78px;
    object-fit: contain;
    margin: 0 auto;
    display: block;
  }
  .qr-caption {
    font-size: 9px;
    color: #475569;
    margin-top: 3px;
  }

  /* 5. Footer */
  .op-footer {
    border-top: 1.2px solid #94a3b8;
    padding: 6px 14px;
    background: #f8fafc;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    font-size: 9.5px;
    color: #475569;
  }
  @media print {
    body { background: #ffffff !important; }
    .op-sheet { border: none; min-height: auto; }
  }
</style>
</head>
<body>
  <div class="op-sheet">
    <!-- 1. Hospital Header -->
    <div class="hosp-header">
      ${ps.show_logo !== false && logoUrl ? `<img src="${esc(logoUrl)}" alt="Hospital Logo" class="hosp-logo" />` : ""}
      <div class="hosp-info">
        <h1 class="hosp-name">${esc(settings.hospital_name || "Hospital / Clinic")}</h1>
        ${settings.tagline ? `<div class="hosp-tagline">${esc(settings.tagline)}</div>` : ""}
        ${settings.specialties ? `<div class="hosp-specialties">${esc(settings.specialties)}</div>` : ""}
        <div class="hosp-contact">
          ${settings.address ? `<span>${esc(settings.address)}</span>` : ""}
          ${phones ? `<span>${settings.address ? " • " : ""}Ph: ${esc(phones)}</span>` : ""}
          ${settings.email ? `<span>${settings.address || phones ? " • " : ""}${esc(settings.email)}</span>` : ""}
        </div>
      </div>
    </div>

    <!-- 2. Doctor Details -->
    ${
      showDoctor && (doctorName || doctorQual || doctorSpec || doctorRegOrDetails)
        ? `<div class="doctor-band">
            <div>
              ${doctorName ? `<div class="doc-name">${esc(doctorName)}</div>` : ""}
              ${doctorQual ? `<div class="doc-meta">${esc(doctorQual)}</div>` : ""}
              ${doctorSpec ? `<div class="doc-meta">${esc(doctorSpec)}</div>` : ""}
            </div>
            <div class="doc-right">
              ${doctorRegOrDetails ? `<div>${esc(doctorRegOrDetails)}</div>` : ""}
              ${doctorMobile ? `<div><strong>Cell: ${esc(doctorMobile)}</strong></div>` : ""}
            </div>
          </div>`
        : ""
    }

    <!-- 3. Patient & OP Visit Details -->
    <div class="patient-strip">
      <div>
        <div class="pt-row">
          <div class="pt-field" style="flex:1">
            <span class="pt-label">Name :</span>
            <span class="pt-val" style="flex:1">${esc(patient.patient_name || "")}</span>
          </div>
        </div>
        <div class="pt-row">
          <div class="pt-field">
            <span class="pt-label">Age :</span>
            <span class="pt-val" style="min-width:52px">${esc(ageText)}</span>
          </div>
          <div class="pt-field">
            <span class="pt-label">Sex :</span>
            <span class="pt-val" style="min-width:46px">${esc(genderText)}</span>
          </div>
          <div class="pt-field">
            <span class="pt-label">Mobile :</span>
            <span class="pt-val" style="min-width:84px">${esc(patient.mobile_number || "")}</span>
          </div>
        </div>
        <div class="gpe-row">
          <span>GPE :</span>
          ${["P", "I", "C", "C", "L", "E"]
            .map((ltr) => `<span class="gpe-box"><span class="sq"></span><span>${ltr}</span></span>`)
            .join("")}
        </div>
      </div>

      <div>
        <div class="pt-row" style="justify-content:flex-end">
          <div class="pt-field">
            <span class="pt-label">Date :</span>
            <span class="pt-val">${esc(formattedDate)}</span>
          </div>
        </div>
        <div class="pt-row" style="justify-content:flex-end">
          <div class="pt-field">
            <span class="pt-label">UHID :</span>
            <span class="pt-val" style="font-family:monospace">${esc(patient.uhid || "")}</span>
          </div>
        </div>
        <div class="pt-row" style="justify-content:flex-end; align-items:center">
          <span class="pt-label">Token No :</span>
          <span class="token-pill">${visit.token_number ? `#${esc(visit.token_number)}` : "—"}</span>
          ${visit.op_type ? `<span style="font-size:10px;color:#475569">(${esc(visit.op_type)})</span>` : ""}
        </div>
      </div>
    </div>

    <!-- 4. Clinical Body -->
    <div class="clinical-body">
      <div class="rx-area">
        <div>
          <div class="rx-heading">℞ &nbsp; Symptoms / Clinical Examination / Diagnosis / Prescription</div>
          ${notesVal ? `<div class="rx-section-label">Clinical Notes</div><div class="rx-notes-text">${notesVal}</div>` : ""}
          <div class="rx-blank-space"></div>
        </div>
        <div class="followup-line">
          <span>Investigations / Advice</span>
          <span>Follow-up Date : ${nextVisitVal ? esc(nextVisitVal) : "___________________"}</span>
        </div>
      </div>

      ${
        showClinical
          ? `<div class="vitals-sidebar">
              <div>
                <div class="vital-line"><span class="vital-label">Weight :</span><span class="vital-write"></span><span class="vital-unit">kg</span></div>
                <div class="vital-line"><span class="vital-label">BP :</span><span class="vital-write">${bpVal}</span><span class="vital-unit">mm/hg</span></div>
                <div class="vital-line"><span class="vital-label">PR :</span><span class="vital-write">${prVal}</span><span class="vital-unit">bpm</span></div>
                <div class="vital-line"><span class="vital-label">SpO2 :</span><span class="vital-write">${spo2Val}</span><span class="vital-unit">%</span></div>
                <div class="vital-line"><span class="vital-label">RR :</span><span class="vital-write"></span><span class="vital-unit">cpm</span></div>
                <div class="vital-line"><span class="vital-label">GRBS :</span><span class="vital-write"></span><span class="vital-unit">mg/dl</span></div>

                <div class="kco-title">Known Case of:</div>
                ${knownConditions
                  .map((cond) => `<div class="kco-item"><span class="sq"></span><span>${esc(cond)}</span></div>`)
                  .join("")}
                <div class="kco-item"><span class="sq"></span><span>Others:</span><span class="kco-others-line"></span></div>
              </div>

              ${
                ps.show_qr !== false && qrUrl
                  ? `<div class="qr-box">
                      <img src="${esc(qrUrl)}" alt="Location QR" />
                      <div class="qr-caption">Scan to View Location &amp; Timings</div>
                    </div>`
                  : ""
              }
            </div>`
          : ""
      }
    </div>

    <!-- 5. Footer -->
    ${
      ps.show_visiting_hours !== false || ps.show_disclaimer !== false
        ? `<div class="op-footer">
            <div>
              ${
                ps.show_visiting_hours !== false
                  ? `<strong>Visiting Hours:</strong> Morning ${esc(vh.morning)} | Evening ${esc(vh.evening)} | Sun ${esc(vh.sunday)}`
                  : ""
              }
            </div>
            <div>
              ${ps.show_disclaimer !== false && settings.footer_text ? esc(settings.footer_text) : ""}
            </div>
          </div>`
        : ""
    }
  </div>
</body>
</html>`;
}

/**
 * Opens the dedicated A4 Hospital OP Case Paper in a print window / iframe
 * without touching the Billing/POS medicine invoice templates.
 */
export function printReceptionOPForm(params: ReceptionOPPrintParams): void {
  const html = buildReceptionOPPrintHTML(params);
  openPrintHtml(html, {
    width: 920,
    height: 780,
    showToolbar: true,
    autoPrint: true,
  });
}
