import type { ReceptionHospitalSettings, ReceptionPatient } from "@/lib/reception-supabase";
import type { ReceptionInvoice, ReceptionInvoiceItem } from "@/lib/reception-billing";

export interface ReceptionInvoicePrintSheetProps {
  settings: ReceptionHospitalSettings;
  logoUrl?: string | null;
  patient: Partial<ReceptionPatient>;
  invoice: ReceptionInvoice;
  items: ReceptionInvoiceItem[];
}

export function ReceptionInvoicePrintSheet({
  settings,
  logoUrl,
  patient,
  invoice,
  items,
}: ReceptionInvoicePrintSheetProps) {
  const formattedDate = invoice.invoice_date
    ? new Date(`${invoice.invoice_date}T00:00:00`).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "";

  const displayItems =
    items.length > 0
      ? items
      : [
          ...(invoice.op_fee > 0
            ? [
                {
                  id: "op-fee-fallback",
                  item_name: "OP Consultation",
                  quantity: 1,
                  unit_amount: invoice.op_fee,
                  line_total: invoice.op_fee,
                },
              ]
            : []),
        ];

  return (
    <div
      className="w-[148mm] mx-auto bg-white text-[#0B2545] p-6 border border-slate-300 text-xs"
      style={{ fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" }}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-3 pb-3 border-b-2 border-[#0B2545]">
        {logoUrl && (
          <img src={logoUrl} alt="Hospital Logo" className="h-12 w-12 object-contain shrink-0" />
        )}
        <div className="flex-1 text-center">
          <h1 className="text-base font-extrabold uppercase tracking-wide text-[#0B2545]">
            {settings.hospital_name || "RSP MediBill Clinic"}
          </h1>
          {settings.tagline && <p className="text-[10px] text-slate-600">{settings.tagline}</p>}
          {settings.address && <p className="text-[10px] text-slate-600 mt-0.5">{settings.address}</p>}
          {(settings.phone_1 || settings.phone_2) && (
            <p className="text-[10px] text-slate-600">
              Ph: {[settings.phone_1, settings.phone_2].filter(Boolean).join(" | ")}
            </p>
          )}
        </div>
      </div>

      {/* Receipt Title */}
      <div className="text-center my-2 py-1 bg-[#0B2545] text-white font-bold uppercase tracking-wider text-[11px] rounded-xs">
        OP &amp; Services Receipt / Invoice
      </div>

      {/* Meta Grid */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 py-2 border-b border-slate-200 text-[11px]">
        <div>
          <span className="text-slate-500">Invoice No:</span>{" "}
          <strong className="font-mono">{invoice.invoice_number}</strong>
        </div>
        <div className="text-right">
          <span className="text-slate-500">Date:</span> <strong>{formattedDate}</strong>
        </div>
        <div>
          <span className="text-slate-500">Patient:</span> <strong>{patient.patient_name || "—"}</strong>
        </div>
        <div className="text-right">
          <span className="text-slate-500">UHID:</span>{" "}
          <strong className="font-mono">{patient.uhid || "—"}</strong>
        </div>
        <div>
          <span className="text-slate-500">Mobile:</span> <strong>{patient.mobile_number || "—"}</strong>
        </div>
        <div className="text-right">
          <span className="text-slate-500">Token No:</span>{" "}
          <strong>{invoice.token_number ? `#${invoice.token_number}` : "—"}</strong>
        </div>
        {invoice.doctor_name && (
          <div className="col-span-2">
            <span className="text-slate-500">Consultant:</span> <strong>{invoice.doctor_name}</strong>
          </div>
        )}
      </div>

      {/* Line Items */}
      <table className="w-full text-[11px] mt-3 border-collapse">
        <thead>
          <tr className="border-b border-slate-300 bg-slate-50 text-slate-600">
            <th className="py-1.5 px-2 text-left">#</th>
            <th className="py-1.5 px-2 text-left">Particulars / Service</th>
            <th className="py-1.5 px-2 text-right">Qty</th>
            <th className="py-1.5 px-2 text-right">Amount (₹)</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {displayItems.map((item, idx) => (
            <tr key={item.id || idx}>
              <td className="py-1.5 px-2">{idx + 1}</td>
              <td className="py-1.5 px-2 font-medium">{item.item_name}</td>
              <td className="py-1.5 px-2 text-right">{item.quantity}</td>
              <td className="py-1.5 px-2 text-right font-semibold">₹{Number(item.line_total).toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Totals & Payment Summary */}
      <div className="mt-3 pt-2 border-t-2 border-slate-300 grid grid-cols-2 gap-3 text-[11px]">
        <div className="space-y-1">
          <div>
            <span className="text-slate-500">Payment Mode:</span> <strong>{invoice.payment_mode}</strong>
          </div>
          {invoice.cash_amount > 0 && (
            <div>
              <span className="text-slate-500">Cash Paid:</span> <strong>₹{Number(invoice.cash_amount).toFixed(2)}</strong>
            </div>
          )}
          {invoice.online_amount > 0 && (
            <div>
              <span className="text-slate-500">Online Paid:</span>{" "}
              <strong>₹{Number(invoice.online_amount).toFixed(2)}</strong>
            </div>
          )}
          {invoice.transaction_ref && (
            <div>
              <span className="text-slate-500">Txn Ref:</span>{" "}
              <strong className="font-mono">{invoice.transaction_ref}</strong>
            </div>
          )}
          <div>
            <span className="text-slate-500">Status:</span>{" "}
            <strong className={invoice.payment_status === "Paid" ? "text-emerald-700" : "text-amber-700"}>
              {invoice.payment_status}
            </strong>
          </div>
        </div>

        <div className="space-y-1 text-right">
          {invoice.op_fee > 0 && (
            <div>
              <span className="text-slate-500">OP Consultation:</span>{" "}
              <strong>₹{Number(invoice.op_fee).toFixed(2)}</strong>
            </div>
          )}
          {invoice.services_total > 0 && (
            <div>
              <span className="text-slate-500">Services Total:</span>{" "}
              <strong>₹{Number(invoice.services_total).toFixed(2)}</strong>
            </div>
          )}
          <div className="text-sm font-extrabold text-[#0B2545] pt-1 border-t border-slate-200">
            Total Bill: ₹{Number(invoice.total_amount).toFixed(2)}
          </div>
          <div>
            <span className="text-slate-500">Paid:</span>{" "}
            <strong className="text-emerald-700">₹{Number(invoice.paid_amount).toFixed(2)}</strong>
          </div>
          <div>
            <span className="text-slate-500">Balance:</span>{" "}
            <strong className={invoice.balance_amount > 0 ? "text-rose-600" : "text-slate-700"}>
              ₹{Number(invoice.balance_amount).toFixed(2)}
            </strong>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="mt-5 pt-2 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-500">
        <span>Thank you for visiting!</span>
        <span>Authorized Signatory</span>
      </div>
    </div>
  );
}
