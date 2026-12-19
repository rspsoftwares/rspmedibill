import type {
  ReceptionHospitalSettings,
  ReceptionPatient,
  ReceptionVisit,
} from "@/lib/reception-supabase";

export interface OpFormPrintSheetProps {
  settings: ReceptionHospitalSettings;
  logoUrl?: string | null;
  qrUrl?: string | null;
  patient: Partial<ReceptionPatient>;
  visit: Partial<ReceptionVisit>;
  compactPreview?: boolean;
}

export function OpFormPrintSheet({
  settings,
  logoUrl,
  qrUrl,
  patient,
  visit,
  compactPreview = false,
}: OpFormPrintSheetProps) {
  const ps = settings.print_settings;
  const vh = settings.visiting_hours;

  const formattedDate = visit.visit_date
    ? new Date(`${visit.visit_date}T00:00:00`).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "";

  const gender = patient.gender;
  const opType = visit.op_type || "Registered";

  return (
    <div
      className={`op-print-sheet bg-white text-[#0B2545] mx-auto ${
        compactPreview
          ? "w-full border border-slate-200 rounded-lg shadow-xs p-3 text-[10px]"
          : "w-[210mm] min-h-[285mm] max-h-[296mm] p-[9mm] text-[11px] box-border"
      }`}
      style={{ fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" }}
    >
      {/* 1. Hospital Header */}
      <div className="flex items-center justify-between gap-3 pb-2 border-b-2 border-[#0B2545]">
        {ps.show_logo ? (
          <div className="w-16 h-14 shrink-0 flex items-center justify-center">
            {logoUrl ? (
              <img
                src={logoUrl}
                alt="Hospital Logo"
                className="max-h-14 max-w-16 object-contain"
              />
            ) : (
              <div className="w-14 h-12 rounded-lg border-2 border-[#0B2545] flex flex-col items-center justify-center text-[8px] font-black text-[#0B2545] leading-tight">
                <span>RSP</span>
                <span>HOSPITALS</span>
              </div>
            )}
          </div>
        ) : (
          <div className="w-4" />
        )}

        <div className="flex-1 text-center min-w-0">
          <h1
            className={`${
              compactPreview ? "text-sm" : "text-[18px]"
            } font-extrabold uppercase tracking-wide text-[#0B2545] leading-tight`}
          >
            {settings.hospital_name || "A. R. MULTI SPECIALITY HOSPITAL"}
          </h1>
          {settings.tagline && (
            <p className="text-[10px] font-semibold text-[#163d6b]">{settings.tagline}</p>
          )}
          {settings.specialties && (
            <p className="text-[9px] font-semibold text-slate-700 mt-0.5">
              {settings.specialties}
            </p>
          )}
        </div>

        <div className="w-14 h-14 shrink-0 flex items-center justify-center">
          <div className="w-12 h-12 rounded-full border-2 border-[#0B2545] flex items-center justify-center text-[9px] font-bold text-[#0B2545]">
            OP
          </div>
        </div>
      </div>

      {/* Contact Row */}
      <div className="text-center py-1 border-b border-[#0B2545] text-[9.5px] text-slate-800 space-y-0.5">
        {settings.address && <div className="font-medium">{settings.address}</div>}
        <div className="flex flex-wrap items-center justify-center gap-x-4">
          {(settings.phone_1 || settings.phone_2) && (
            <span>
              {[settings.phone_1, settings.phone_2].filter(Boolean).join("  |  ")}
            </span>
          )}
          {settings.email && <span>{settings.email}</span>}
        </div>
      </div>

      {/* Date & Time + Patient Details Pill */}
      <div className="flex items-end justify-between mt-2 mb-0.5">
        <div className="bg-[#0B2545] text-white font-bold px-4 py-0.5 rounded-t-lg text-[11px]">
          Patient Details
        </div>
        <div className="text-right text-[10px] space-y-0.5 pr-1">
          <div>
            <span className="font-semibold">Date :</span>{" "}
            <span className="inline-block min-w-[90px] border-b border-slate-500 text-left font-bold">
              {formattedDate}
            </span>
          </div>
          <div>
            <span className="font-semibold">Time :</span>{" "}
            <span className="inline-block min-w-[90px] border-b border-slate-500 text-left font-bold">
              {visit.visit_time || ""}
            </span>
          </div>
        </div>
      </div>

      {/* Patient Details Box */}
      <div className="border-[1.5px] border-[#0B2545] rounded-lg rounded-tl-none p-2.5 grid grid-cols-12 gap-x-3 gap-y-1.5 text-[10px]">
        <div className="col-span-7 flex items-baseline gap-1.5">
          <span className="font-bold shrink-0 w-24">Patient Name :</span>
          <span className="flex-1 border-b border-slate-400 font-bold text-[#0B2545] min-h-[14px]">
            {patient.patient_name || ""}
          </span>
        </div>
        <div className="col-span-5 flex items-baseline gap-1.5">
          <span className="font-bold shrink-0 w-20">OP Type :</span>
          <span className="flex items-center gap-2 text-[9.5px]">
            <span>{opType === "Registered" ? "☑" : "☐"} Registered</span>
            <span>{opType === "Walk-in" ? "☑" : "☐"} Walk-in</span>
          </span>
        </div>

        <div className="col-span-7 flex items-baseline gap-1.5">
          <span className="font-bold shrink-0 w-24">UHID :</span>
          <span className="flex-1 border-b border-slate-400 font-mono font-bold min-h-[14px]">
            {patient.uhid || ""}
          </span>
        </div>
        <div className="col-span-5 flex items-baseline gap-1.5">
          <span className="font-bold shrink-0 w-20">Phone No. :</span>
          <span className="flex-1 border-b border-slate-400 font-semibold min-h-[14px]">
            {patient.mobile_number || ""}
          </span>
        </div>

        <div className="col-span-7 flex items-baseline gap-1.5">
          <span className="font-bold shrink-0 w-24">Gender :</span>
          <span className="flex items-center gap-3 text-[9.5px]">
            <span>{gender === "Male" ? "☑" : "☐"} Male</span>
            <span>{gender === "Female" ? "☑" : "☐"} Female</span>
            <span>{gender === "Other" ? "☑" : "☐"} Other</span>
          </span>
        </div>
        <div className="col-span-5 flex items-baseline gap-1.5">
          <span className="font-bold shrink-0 w-20">Token No. :</span>
          <span className="flex-1 border-b border-slate-400 font-extrabold text-[#0B2545] min-h-[14px]">
            {visit.token_number ? `#${visit.token_number}` : ""}
          </span>
        </div>

        <div className="col-span-7 flex items-baseline gap-1.5">
          <span className="font-bold shrink-0 w-24">Address :</span>
          <span className="flex-1 border-b border-slate-400 min-h-[14px]">
            {patient.address || ""}
          </span>
        </div>
        <div className="col-span-5 flex items-baseline gap-1.5">
          <span className="font-bold shrink-0 w-20">Age :</span>
          <span className="flex-1 border-b border-slate-400 font-semibold min-h-[14px]">
            {patient.age !== undefined && patient.age !== null
              ? `${patient.age} ${patient.age_unit || "Years"}`
              : ""}
          </span>
        </div>

        <div className="col-span-12 flex items-baseline gap-1.5">
          <span className="font-bold shrink-0 w-24">Consultant :</span>
          <span className="flex-1 border-b border-slate-400 font-semibold min-h-[14px]">
            {visit.doctor_name || ""}
          </span>
        </div>
      </div>

      {/* OUT PATIENT FORM Bar */}
      <div className="my-2 bg-[#DCEAFB] border border-[#BFD8F6] rounded-md py-1 text-center font-extrabold tracking-wider text-[#0B2545] text-[12px]">
        OUT PATIENT FORM
      </div>

      {/* Main Clinical Notes + Vitals/Physio Grid */}
      <div
        className={`grid grid-cols-12 gap-2 ${
          compactPreview ? "min-h-[160px]" : "h-[126mm]"
        }`}
      >
        {/* Left: Clinical Notes */}
        <div className="col-span-8 border-[1.5px] border-[#0B2545] rounded-lg p-2.5 flex flex-col">
          <div className="font-bold text-[#0B2545] text-[10.5px] mb-1.5">
            Clinical Notes / Prescription :
          </div>
          {ps.show_clinical_notes && (
            <div className="whitespace-pre-wrap text-[10px] text-slate-800 flex-1">
              {visit.clinical_notes || ""}
            </div>
          )}
        </div>

        {/* Right: Vitals / Physio / X-Ray */}
        <div className="col-span-4 border-[1.5px] border-[#0B2545] rounded-lg p-2 flex flex-col justify-between text-[10px]">
          <div>
            <div className="bg-[#0B2545] text-white font-bold px-2.5 py-0.5 rounded-md text-[10px] mb-2">
              Vitals / Examination
            </div>
            {ps.show_vitals && (
              <div className="space-y-1.5 px-1">
                <div className="flex items-baseline gap-1">
                  <span className="font-semibold w-12">BP :</span>
                  <span className="flex-1 border-b border-slate-400">{visit.bp || ""}</span>
                </div>
                <div className="flex items-baseline gap-1">
                  <span className="font-semibold w-12">SpO₂ :</span>
                  <span className="flex-1 border-b border-slate-400">{visit.spo2 || ""}</span>
                </div>
                <div className="flex items-baseline gap-1">
                  <span className="font-semibold w-12">Pulse :</span>
                  <span className="flex-1 border-b border-slate-400">{visit.pulse || ""}</span>
                </div>
              </div>
            )}

            <div className="bg-[#DCEAFB] text-[#0B2545] font-bold px-2 py-0.5 rounded mt-3 mb-1.5">
              Physio :
            </div>
            <div className="space-y-1.5 px-1">
              <div className="flex items-baseline gap-1">
                <span className="font-semibold w-20">IFT :</span>
                <span className="flex-1 border-b border-slate-400">{visit.ift || ""}</span>
              </div>
              <div className="flex items-baseline gap-1">
                <span className="font-semibold w-20">IFT/Traction :</span>
                <span className="flex-1 border-b border-slate-400">{visit.ift_traction || ""}</span>
              </div>
              <div className="flex items-baseline gap-1">
                <span className="font-semibold w-20">U/S :</span>
                <span className="flex-1 border-b border-slate-400">{visit.ultrasound || ""}</span>
              </div>
              <div className="flex items-baseline gap-1">
                <span className="font-semibold w-20">Wax :</span>
                <span className="flex-1 border-b border-slate-400">{visit.wax || ""}</span>
              </div>
            </div>

            <div className="bg-[#DCEAFB] text-[#0B2545] font-bold px-2 py-0.5 rounded mt-3 mb-1.5">
              X – Ray :
            </div>
            <div className="px-1 border-b border-slate-400 min-h-[16px]">
              {visit.xray || ""}
            </div>
          </div>
        </div>
      </div>

      {/* Footer Info Box: Next Visit Date + Visiting Hours + Location QR */}
      <div className="mt-2 border-[1.5px] border-[#0B2545] rounded-lg grid grid-cols-12 text-[9.5px] overflow-hidden">
        <div className="col-span-4 p-2 border-r border-[#0B2545] flex items-center gap-1.5">
          <span className="font-bold">Next Visit Date :</span>
          <span className="flex-1 border-b border-slate-400 min-h-[14px]">
            {visit.next_visit_date
              ? new Date(`${visit.next_visit_date}T00:00:00`).toLocaleDateString("en-IN")
              : ""}
          </span>
        </div>

        <div className="col-span-5 p-2 border-r border-[#0B2545]">
          {ps.show_visiting_hours && (
            <div>
              <div className="bg-[#DCEAFB] text-[#0B2545] font-bold px-2 py-0.5 rounded mb-1 inline-block">
                Visiting Hours :
              </div>
              <div className="space-y-0.5">
                <div>Morning : {vh.morning}</div>
                <div>Evening : {vh.evening}</div>
                <div>Sunday : {vh.sunday}</div>
              </div>
            </div>
          )}
        </div>

        <div className="col-span-3 p-1.5 flex flex-col items-center justify-center">
          {ps.show_qr && (
            <>
              {qrUrl ? (
                <img src={qrUrl} alt="Location QR" className="w-14 h-14 object-contain" />
              ) : (
                <div className="w-14 h-14 border border-dashed border-slate-400 flex items-center justify-center text-[8px] text-slate-400">
                  QR CODE
                </div>
              )}
              <span className="text-[8.5px] font-extrabold tracking-wider mt-0.5">LOCATION</span>
            </>
          )}
        </div>
      </div>

      {/* Medicolegal Disclaimer */}
      {ps.show_disclaimer && (
        <div className="mt-1.5 border-[1.5px] border-[#0B2545] rounded-md px-2.5 py-1 text-[9px] italic text-slate-800">
          {settings.footer_text}
        </div>
      )}
    </div>
  );
}
