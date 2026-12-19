// ── RSP MediBill ERP: A4 Supplier Tax Invoice Print / PDF & Excel Export ────
import * as XLSX from "xlsx";
import type {
  SupplierBranch,
  SupplierCompany,
  SupplierSalesInvoice,
} from "@/lib/supplier-erp-store";

function amountInWordsINR(num: number): string {
  const n = Math.round(Math.max(0, num));
  if (n === 0) return "Zero Rupees Only";
  const ones = [
    "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
    "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
    "Seventeen", "Eighteen", "Nineteen",
  ];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

  const twoDigits = (x: number) =>
    x < 20 ? ones[x] : `${tens[Math.floor(x / 10)]}${x % 10 ? " " + ones[x % 10] : ""}`;
  const threeDigits = (x: number) =>
    x >= 100
      ? `${ones[Math.floor(x / 100)]} Hundred${x % 100 ? " " + twoDigits(x % 100) : ""}`
      : twoDigits(x);

  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;

  const parts: string[] = [];
  if (crore) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest) parts.push(threeDigits(rest));
  return `Rupees ${parts.join(" ")} Only`;
}

export function buildSupplierInvoicePrintHtml(
  company: SupplierCompany,
  branch: SupplierBranch | undefined,
  invoice: SupplierSalesInvoice
): string {
  const esc = (s?: string | null) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const rowsHtml = invoice.items
    .map(
      (item, idx) => `
      <tr>
        <td class="c">${idx + 1}</td>
        <td><strong>${esc(item.medicineName)}</strong></td>
        <td class="c">${esc(item.hsnCode)}</td>
        <td class="c">${esc(item.batchNumber)}</td>
        <td class="c">${esc(item.expiryDate)}</td>
        <td class="c">${esc(item.packSize)}</td>
        <td class="r">${item.qty}${item.freeQty ? `+${item.freeQty}` : ""}</td>
        <td class="r">${item.mrp.toFixed(2)}</td>
        <td class="r">${item.sellingRate.toFixed(2)}</td>
        <td class="r">${item.discountPercent.toFixed(1)}%</td>
        <td class="r">${item.taxableAmount.toFixed(2)}</td>
        <td class="r">${item.gstPercent}%</td>
        <td class="r"><strong>${item.lineTotal.toFixed(2)}</strong></td>
      </tr>`
    )
    .join("");

  const hsnMap = new Map<
    string,
    { hsn: string; gst: number; taxable: number; cgst: number; sgst: number; igst: number; total: number }
  >();
  for (const item of invoice.items) {
    const key = `${item.hsnCode}::${item.gstPercent}`;
    const prev = hsnMap.get(key) || {
      hsn: item.hsnCode,
      gst: item.gstPercent,
      taxable: 0,
      cgst: 0,
      sgst: 0,
      igst: 0,
      total: 0,
    };
    prev.taxable += item.taxableAmount;
    prev.cgst += item.cgstAmount;
    prev.sgst += item.sgstAmount;
    prev.igst += item.igstAmount;
    prev.total += item.lineTotal;
    hsnMap.set(key, prev);
  }

  const hsnRows = Array.from(hsnMap.values())
    .map(
      (h) => `
      <tr>
        <td class="c">${esc(h.hsn)}</td>
        <td class="r">${h.gst}%</td>
        <td class="r">${h.taxable.toFixed(2)}</td>
        <td class="r">${h.cgst.toFixed(2)}</td>
        <td class="r">${h.sgst.toFixed(2)}</td>
        <td class="r">${h.igst.toFixed(2)}</td>
        <td class="r"><strong>${h.total.toFixed(2)}</strong></td>
      </tr>`
    )
    .join("");

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Tax Invoice ${esc(invoice.invoiceNumber)}</title>
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    * { box-sizing: border-box; font-family: Arial, Helvetica, sans-serif; }
    body { margin: 0; padding: 12px; color: #0f172a; font-size: 11px; }
    .sheet { border: 1.5px solid #0B3B68; border-radius: 6px; padding: 14px; }
    .head { display: flex; justify-content: space-between; border-bottom: 2px solid #0B3B68; padding-bottom: 10px; margin-bottom: 10px; }
    .company-name { font-size: 19px; font-weight: 800; color: #0B3B68; margin: 0 0 4px 0; }
    .title-pill { display: inline-block; background: #0B3B68; color: #fff; font-weight: 800; padding: 4px 14px; border-radius: 4px; font-size: 12px; letter-spacing: 0.6px; }
    .meta-grid { display: grid; grid-template-columns: 1.3fr 1fr; gap: 10px; margin-bottom: 10px; background: #f8fafc; border: 1px solid #cbd5e1; padding: 8px 10px; border-radius: 4px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
    th { background: #0B3B68; color: #fff; font-size: 10px; padding: 5px 4px; border: 1px solid #0B3B68; text-align: left; }
    td { padding: 4px; border: 1px solid #cbd5e1; font-size: 10px; }
    .r { text-align: right; }
    .c { text-align: center; }
    .bottom-grid { display: grid; grid-template-columns: 1.3fr 1fr; gap: 12px; margin-top: 8px; }
    .summary-box { border: 1px solid #94a3b8; border-radius: 4px; overflow: hidden; }
    .summary-row { display: flex; justify-content: space-between; padding: 4px 8px; border-bottom: 1px solid #e2e8f0; }
    .summary-row.grand { background: #0B3B68; color: #fff; font-weight: 800; font-size: 13px; border-bottom: none; }
    .words { background: #eff6ff; border: 1px solid #bfdbfe; padding: 6px 8px; border-radius: 4px; margin-bottom: 10px; font-weight: 600; }
    .sign-row { display: flex; justify-content: space-between; margin-top: 18px; align-items: flex-end; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="head">
      <div>
        <div class="company-name">${esc(company.companyName)}</div>
        <div>${esc(branch?.branchName || company.companyName)}</div>
        <div>${esc(branch?.address || company.address || "")} ${esc(branch?.city || company.city || "")}, ${esc(branch?.state || company.state)} ${esc(branch?.pincode || company.pincode || "")}</div>
        <div>Phone: ${esc(branch?.phone || company.mobile)} ${company.email ? `· ${esc(company.email)}` : ""}</div>
      </div>
      <div style="text-align:right">
        <div class="title-pill">TAX INVOICE (${invoice.taxMode === "inter_state" ? "IGST" : "CGST + SGST"})</div>
        <div style="margin-top:6px;"><strong>GSTIN:</strong> ${esc(branch?.gstin || company.gstin || "N/A")}</div>
        <div><strong>DL No:</strong> ${esc(company.drugLicenseNo || "N/A")}</div>
        ${company.panNo ? `<div><strong>PAN:</strong> ${esc(company.panNo)}</div>` : ""}
      </div>
    </div>

    <div class="meta-grid">
      <div>
        <div style="font-size:10px;color:#475569;font-weight:700;">BILL TO / RETAILER CUSTOMER</div>
        <div style="font-size:13px;font-weight:800;color:#0f172a;">${esc(invoice.customerName)}</div>
        <div>${esc(invoice.billingAddress || "")}</div>
        <div>Phone: ${esc(invoice.customerPhone || "")} · Place of Supply: ${esc(invoice.placeOfSupply)}</div>
        <div>GSTIN: ${esc(invoice.customerGstin || "Unregistered")}</div>
      </div>
      <div style="text-align:right">
        <div><strong>Invoice No:</strong> ${esc(invoice.invoiceNumber)}</div>
        <div><strong>Invoice Date:</strong> ${esc(invoice.invoiceDate)}</div>
        <div><strong>Due Date:</strong> ${esc(invoice.dueDate)}</div>
        <div><strong>Payment Terms:</strong> ${esc(invoice.paymentTerms)}</div>
        <div><strong>Status:</strong> ${esc(invoice.status.toUpperCase())} (${esc(invoice.paymentStatus.toUpperCase())})</div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th class="c">#</th>
          <th>Medicine / Product</th>
          <th class="c">HSN</th>
          <th class="c">Batch</th>
          <th class="c">Exp</th>
          <th class="c">Pack</th>
          <th class="r">Qty</th>
          <th class="r">MRP</th>
          <th class="r">Rate</th>
          <th class="r">Disc%</th>
          <th class="r">Taxable</th>
          <th class="r">GST%</th>
          <th class="r">Net Total</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>

    <div class="words">Amount in Words: ${amountInWordsINR(invoice.grandTotal)}</div>

    <div class="bottom-grid">
      <div>
        <table>
          <thead>
            <tr>
              <th class="c">HSN</th>
              <th class="r">GST%</th>
              <th class="r">Taxable</th>
              <th class="r">CGST</th>
              <th class="r">SGST</th>
              <th class="r">IGST</th>
              <th class="r">Total</th>
            </tr>
          </thead>
          <tbody>${hsnRows}</tbody>
        </table>
        ${company.bankDetails || company.upiId ? `<div style="font-size:10px;color:#334155;"><strong>Payment Info:</strong> ${esc(company.bankDetails || "")} ${company.upiId ? `| UPI: ${esc(company.upiId)}` : ""}</div>` : ""}
      </div>

      <div class="summary-box">
        <div class="summary-row"><span>Subtotal</span><span>₹ ${invoice.subtotal.toFixed(2)}</span></div>
        <div class="summary-row"><span>Item Discount</span><span>- ₹ ${invoice.discountTotal.toFixed(2)}</span></div>
        <div class="summary-row"><span>Taxable Value</span><span>₹ ${invoice.taxableValue.toFixed(2)}</span></div>
        ${invoice.taxMode === "intra_state"
          ? `<div class="summary-row"><span>CGST</span><span>₹ ${invoice.cgstTotal.toFixed(2)}</span></div>
             <div class="summary-row"><span>SGST</span><span>₹ ${invoice.sgstTotal.toFixed(2)}</span></div>`
          : `<div class="summary-row"><span>IGST</span><span>₹ ${invoice.igstTotal.toFixed(2)}</span></div>`}
        ${invoice.additionalCharges ? `<div class="summary-row"><span>Additional Charges</span><span>₹ ${invoice.additionalCharges.toFixed(2)}</span></div>` : ""}
        <div class="summary-row"><span>Round Off</span><span>₹ ${invoice.roundOff.toFixed(2)}</span></div>
        <div class="summary-row grand"><span>GRAND TOTAL</span><span>₹ ${invoice.grandTotal.toFixed(2)}</span></div>
        <div class="summary-row"><span>Amount Received</span><span>₹ ${invoice.amountReceived.toFixed(2)}</span></div>
        <div class="summary-row"><span><strong>Balance Due</strong></span><span><strong>₹ ${invoice.balanceDue.toFixed(2)}</strong></span></div>
      </div>
    </div>

    <div class="sign-row">
      <div style="max-width:60%;font-size:9.5px;color:#475569;">
        <strong>Terms & Conditions:</strong><br/>
        ${esc(company.termsAndConditions).replace(/\n/g, "<br/>")}
      </div>
      <div style="text-align:center;">
        <div style="font-weight:700;margin-bottom:26px;">For ${esc(company.companyName)}</div>
        <div style="border-top:1px solid #475569;padding-top:3px;width:150px;">Authorised Signatory</div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

export function printSupplierTaxInvoice(
  company: SupplierCompany,
  branch: SupplierBranch | undefined,
  invoice: SupplierSalesInvoice
): void {
  if (typeof window === "undefined") return;
  const html = buildSupplierInvoicePrintHtml(company, branch, invoice);
  const w = window.open("", "_blank", "width=960,height=780");
  if (!w) return;
  w.document.open();
  w.document.write(html);
  w.document.close();
  setTimeout(() => {
    w.focus();
    w.print();
  }, 250);
}

export function exportRowsToExcel(
  filename: string,
  sheetName: string,
  rows: Record<string, string | number | boolean | null | undefined>[]
): void {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`);
}
