/**
 * RSP MediBill — Invoice Template Registry, Customization Schema & HTML/CSS Renderer
 *
 * Supports all A4 Portrait, A4 Landscape, Medical Dual Panel (A4 Landscape 65:35),
 * Compact Medical, A5 Portrait/Landscape, and Thermal 58mm/80mm templates,
 * dynamic UPI Payment QR codes, Customer Invoice Download QR codes,
 * live preview data, and multi-page print-safe CSS.
 */

import type { Medicine } from "@/data/medicines";
import type { PrinterSettings, Sale } from "./store";
import { parsePaymentAmounts } from "./payment-utils";
import { buildUpiPaymentUri, isValidUpiId, renderQrSvg } from "./qr-svg";

// ─── Types ────────────────────────────────────────────────────────────────────

export type InvoiceTemplateId =
  | "classic_professional"
  | "standard_a4_landscape"
  | "medical_dual_panel"
  | "compact_professional"
  | "thermal_58mm"
  | "thermal_80mm"
  | "modern_blue"
  | "minimal_clean"
  | "corporate_gst"
  | "medical_store"
  | "elegant_border"
  | "green_healthcare"
  | "traditional_business"
  | "premium_modern";

export type InvoicePaperSize =
  | "A4_PORTRAIT"
  | "A4_LANDSCAPE"
  | "A5_PORTRAIT"
  | "A5_LANDSCAPE"
  | "80mm"
  | "58mm";

export type PanelSplitRatio = "60_40" | "65_35" | "70_30";
export type PanelDividerStyle = "dotted" | "dashed" | "solid" | "double" | "none";
export type BorderStyleOption = "solid" | "subtle" | "double" | "none";
export type FontFamilyOption = "system" | "inter" | "serif" | "mono";
export type QrSizeOption = "sm" | "md" | "lg";
export type QrPositionOption = "footer_left" | "footer_right" | "totals_side" | "compact_panel";
export type LogoPositionOption = "left" | "center" | "right";

export type InvoiceVisibleFields = {
  showLogo: boolean;
  showGstin: boolean;
  showDrugLicense: boolean;
  showCustomerDetails: boolean;
  showDoctorName: boolean;
  showManufacturer: boolean;
  showBatch: boolean;
  showExpiry: boolean;
  showHsn: boolean;
  showPack: boolean;
  showMrp: boolean;
  showRate: boolean;
  showDiscount: boolean;
  showGstColumn: boolean;
  showGstAmt: boolean;
  showGstBreakup: boolean;
  showAmountInWords: boolean;
  showPaymentMode: boolean;
  showRoundOff: boolean;
  showAuthorisedSignatory: boolean;
};

export type InvoiceTemplateConfig = {
  templateId: InvoiceTemplateId;
  paperSize: InvoicePaperSize;
  // Layout
  marginMm: { top: number; right: number; bottom: number; left: number };
  panelSplit: PanelSplitRatio;
  panelDivider: PanelDividerStyle;
  compactPanelEnabled: boolean;
  compactPanelOnAllPages?: boolean;
  rowDensity: "compact" | "standard" | "comfortable";
  // Shop Branding (supplements PrinterSettings)
  logoDataUrl: string;
  logoPosition: LogoPositionOption;
  storeNameAlignment: LogoPositionOption;
  invoiceTitle: string;
  subHeaderTagline: string;
  // Visible fields
  visibleFields: InvoiceVisibleFields;
  // Colors & Typography
  primaryColor: string;
  secondaryColor: string;
  headerBg: string;
  tableHeaderBg: string;
  tableHeaderText: string;
  borderStyle: BorderStyleOption;
  fontFamily: FontFamilyOption;
  fontSizePx: number;
  // Payment QR Settings
  enablePaymentQr: boolean;
  upiId: string;
  upiDisplayName: string;
  paymentQrPosition: QrPositionOption;
  paymentQrSize: QrSizeOption;
  paymentQrLabel: string;
  // Invoice Download QR Settings
  enableDownloadQr: boolean;
  downloadQrPosition: QrPositionOption;
  downloadQrSize: QrSizeOption;
  downloadQrLabel: string;
  // Footer
  termsText: string;
  thankYouMessage: string;
  signatoryLabel: string;
  // Print
  showDuplicateWatermark: boolean;
};

export type TemplatePreset = {
  id: InvoiceTemplateId;
  name: string;
  shortTag: string;
  paperDisplay: "A4" | "58mm" | "80mm";
  orientation: "Portrait" | "Landscape";
  category: "core" | "additional";
  badge?: string;
  defaultPaperSize: InvoicePaperSize;
  description: string;
  primaryColor: string;
  secondaryColor: string;
  headerBg: string;
  tableHeaderBg: string;
  tableHeaderText: string;
  borderStyle: BorderStyleOption;
  fontFamily: FontFamilyOption;
  isDualPanel?: boolean;
};

export const TEMPLATE_GALLERY: TemplatePreset[] = [
  {
    id: "classic_professional",
    name: "Standard A4 Portrait",
    shortTag: "A4 Portrait",
    paperDisplay: "A4",
    orientation: "Portrait",
    category: "core",
    defaultPaperSize: "A4_PORTRAIT",
    description: "Clean framed full GST tax invoice for standard A4 portrait printing.",
    primaryColor: "#0f295c",
    secondaryColor: "#334155",
    headerBg: "#eff6ff",
    tableHeaderBg: "#0f295c",
    tableHeaderText: "#ffffff",
    borderStyle: "solid",
    fontFamily: "system",
  },
  {
    id: "standard_a4_landscape",
    name: "Standard A4 Landscape",
    shortTag: "A4 Landscape",
    paperDisplay: "A4",
    orientation: "Landscape",
    category: "core",
    defaultPaperSize: "A4_LANDSCAPE",
    description: "Wide single-panel GST tax invoice built for A4 landscape sheets.",
    primaryColor: "#0f295c",
    secondaryColor: "#475569",
    headerBg: "#f1f5f9",
    tableHeaderBg: "#0f295c",
    tableHeaderText: "#ffffff",
    borderStyle: "solid",
    fontFamily: "inter",
  },
  {
    id: "medical_dual_panel",
    name: "Medical Dual Panel – A4 Landscape",
    shortTag: "A4 Landscape",
    paperDisplay: "A4",
    orientation: "Landscape",
    category: "core",
    badge: "NEW",
    defaultPaperSize: "A4_LANDSCAPE",
    description:
      "65:35 split A4 Landscape layout: Full Tax Invoice on left + narrow Customer Copy Compact Bill & QRs on right with vertical dotted separator.",
    primaryColor: "#0f295c",
    secondaryColor: "#15803d",
    headerBg: "#eff6ff",
    tableHeaderBg: "#0f295c",
    tableHeaderText: "#ffffff",
    borderStyle: "solid",
    fontFamily: "inter",
    isDualPanel: true,
  },
  {
    id: "compact_professional",
    name: "Compact Medical Invoice",
    shortTag: "A4 Portrait",
    paperDisplay: "A4",
    orientation: "Portrait",
    category: "core",
    defaultPaperSize: "A4_PORTRAIT",
    description: "Tighter row spacing built to fit 25+ medicine lines cleanly per A4 sheet.",
    primaryColor: "#374151",
    secondaryColor: "#6b7280",
    headerBg: "#f9fafb",
    tableHeaderBg: "#1f2937",
    tableHeaderText: "#ffffff",
    borderStyle: "subtle",
    fontFamily: "system",
  },
  {
    id: "thermal_58mm",
    name: "Thermal Receipt – 58mm",
    shortTag: "58mm Thermal",
    paperDisplay: "58mm",
    orientation: "Portrait",
    category: "core",
    defaultPaperSize: "58mm",
    description: "Compact 58mm POS thermal paper bill with items, totals & QR codes.",
    primaryColor: "#111827",
    secondaryColor: "#15803d",
    headerBg: "#ffffff",
    tableHeaderBg: "#111827",
    tableHeaderText: "#ffffff",
    borderStyle: "none",
    fontFamily: "mono",
  },
  {
    id: "thermal_80mm",
    name: "Thermal Receipt – 80mm",
    shortTag: "80mm Thermal",
    paperDisplay: "80mm",
    orientation: "Portrait",
    category: "core",
    defaultPaperSize: "80mm",
    description: "Standard 80mm pharmacy counter thermal receipt with crisp QR block.",
    primaryColor: "#0f295c",
    secondaryColor: "#15803d",
    headerBg: "#ffffff",
    tableHeaderBg: "#0f295c",
    tableHeaderText: "#ffffff",
    borderStyle: "none",
    fontFamily: "inter",
  },
  {
    id: "modern_blue",
    name: "Modern Blue",
    shortTag: "A4 Portrait",
    paperDisplay: "A4",
    orientation: "Portrait",
    category: "additional",
    defaultPaperSize: "A4_PORTRAIT",
    description: "Crisp azure header band, subtle tinted table rows, and bold summary callout.",
    primaryColor: "#1d4ed8",
    secondaryColor: "#3b82f6",
    headerBg: "#eff6ff",
    tableHeaderBg: "#1d4ed8",
    tableHeaderText: "#ffffff",
    borderStyle: "subtle",
    fontFamily: "inter",
  },
  {
    id: "minimal_clean",
    name: "Minimal Clean",
    shortTag: "A4 Portrait",
    paperDisplay: "A4",
    orientation: "Portrait",
    category: "additional",
    defaultPaperSize: "A4_PORTRAIT",
    description: "Whitespace-focused typographic bill with hairline horizontal rules.",
    primaryColor: "#18181b",
    secondaryColor: "#71717a",
    headerBg: "#ffffff",
    tableHeaderBg: "#fafafa",
    tableHeaderText: "#18181b",
    borderStyle: "none",
    fontFamily: "inter",
  },
  {
    id: "corporate_gst",
    name: "Corporate GST",
    shortTag: "A4 Portrait",
    paperDisplay: "A4",
    orientation: "Portrait",
    category: "additional",
    defaultPaperSize: "A4_PORTRAIT",
    description: "Structured formal tax invoice highlighting GSTIN, HSN, CGST & SGST breakup.",
    primaryColor: "#0f172a",
    secondaryColor: "#334155",
    headerBg: "#f1f5f9",
    tableHeaderBg: "#0f172a",
    tableHeaderText: "#ffffff",
    borderStyle: "solid",
    fontFamily: "system",
  },
  {
    id: "medical_store",
    name: "Medical Store Invoice",
    shortTag: "A4 Portrait",
    paperDisplay: "A4",
    orientation: "Portrait",
    category: "additional",
    defaultPaperSize: "A4_PORTRAIT",
    description: "Pharmacy-first design emphasizing Rx doctor, Batch, Expiry, Drug License & Pack.",
    primaryColor: "#0f766e",
    secondaryColor: "#14b8a6",
    headerBg: "#f0fdfa",
    tableHeaderBg: "#0f766e",
    tableHeaderText: "#ffffff",
    borderStyle: "solid",
    fontFamily: "inter",
  },
  {
    id: "elegant_border",
    name: "Elegant Border",
    shortTag: "A4 Portrait",
    paperDisplay: "A4",
    orientation: "Portrait",
    category: "additional",
    defaultPaperSize: "A4_PORTRAIT",
    description: "Double-framed outer border with refined serif accents and signature footer.",
    primaryColor: "#4338ca",
    secondaryColor: "#6366f1",
    headerBg: "#eef2ff",
    tableHeaderBg: "#312e81",
    tableHeaderText: "#ffffff",
    borderStyle: "double",
    fontFamily: "serif",
  },
  {
    id: "green_healthcare",
    name: "Green Healthcare",
    shortTag: "A4 Portrait",
    paperDisplay: "A4",
    orientation: "Portrait",
    category: "additional",
    defaultPaperSize: "A4_PORTRAIT",
    description: "Calming clinical emerald palette tailored for pharmacies and clinics.",
    primaryColor: "#15803d",
    secondaryColor: "#22c55e",
    headerBg: "#f0fdf4",
    tableHeaderBg: "#15803d",
    tableHeaderText: "#ffffff",
    borderStyle: "subtle",
    fontFamily: "inter",
  },
  {
    id: "traditional_business",
    name: "Traditional Business",
    shortTag: "A4 Portrait",
    paperDisplay: "A4",
    orientation: "Portrait",
    category: "additional",
    defaultPaperSize: "A4_PORTRAIT",
    description: "Classic Indian ledger-box layout with prominent GST summary & amount in words.",
    primaryColor: "#9a3412",
    secondaryColor: "#c2410c",
    headerBg: "#fff7ed",
    tableHeaderBg: "#fed7aa",
    tableHeaderText: "#7c2d12",
    borderStyle: "solid",
    fontFamily: "serif",
  },
  {
    id: "premium_modern",
    name: "Premium Modern",
    shortTag: "A4 Portrait",
    paperDisplay: "A4",
    orientation: "Portrait",
    category: "additional",
    defaultPaperSize: "A4_PORTRAIT",
    description: "High-contrast slate & violet accent banner for flagship medical retail.",
    primaryColor: "#5b21b6",
    secondaryColor: "#7c3aed",
    headerBg: "#f5f3ff",
    tableHeaderBg: "#1e1b4b",
    tableHeaderText: "#ffffff",
    borderStyle: "subtle",
    fontFamily: "inter",
  },
];

export const DEFAULT_VISIBLE_FIELDS: InvoiceVisibleFields = {
  showLogo: true,
  showGstin: true,
  showDrugLicense: true,
  showCustomerDetails: true,
  showDoctorName: true,
  showManufacturer: false,
  showBatch: true,
  showExpiry: true,
  showHsn: true,
  showPack: true,
  showMrp: true,
  showRate: true,
  showDiscount: true,
  showGstColumn: true,
  showGstAmt: true,
  showGstBreakup: true,
  showAmountInWords: true,
  showPaymentMode: true,
  showRoundOff: true,
  showAuthorisedSignatory: true,
};

export const DEFAULT_INVOICE_CONFIG: InvoiceTemplateConfig = {
  templateId: "medical_store",
  paperSize: "A4_PORTRAIT",
  marginMm: { top: 7, right: 7, bottom: 7, left: 7 },
  panelSplit: "65_35",
  panelDivider: "dotted",
  compactPanelEnabled: true,
  compactPanelOnAllPages: false,
  rowDensity: "compact",
  logoDataUrl: "",
  logoPosition: "left",
  storeNameAlignment: "left",
  invoiceTitle: "TAX INVOICE",
  subHeaderTagline: "Chemists & Druggists",
  visibleFields: { ...DEFAULT_VISIBLE_FIELDS },
  primaryColor: "#0f295c",
  secondaryColor: "#15803d",
  headerBg: "#eff6ff",
  tableHeaderBg: "#0f295c",
  tableHeaderText: "#ffffff",
  borderStyle: "solid",
  fontFamily: "inter",
  fontSizePx: 10.5,
  enablePaymentQr: true,
  upiId: "",
  upiDisplayName: "",
  paymentQrPosition: "compact_panel",
  paymentQrSize: "sm",
  paymentQrLabel: "Scan & Pay",
  enableDownloadQr: true,
  downloadQrPosition: "compact_panel",
  downloadQrSize: "sm",
  downloadQrLabel: "Scan to Download Invoice",
  termsText:
    "1. Medicines once sold will not be taken back after 7 days or without original bill.\n2. Refrigerated / cut strips are non-returnable.\n3. All disputes subject to local jurisdiction.",
  thankYouMessage: "Thank you for visiting! Get well soon.",
  signatoryLabel: "Authorised Signatory",
  showDuplicateWatermark: false,
};

export function getTemplatePreset(id: InvoiceTemplateId): TemplatePreset {
  return TEMPLATE_GALLERY.find((t) => t.id === id) ?? TEMPLATE_GALLERY[0];
}

export function normalizePaperSize(raw?: string | null): InvoicePaperSize {
  if (!raw || raw === "A4") return "A4_PORTRAIT";
  if (raw === "A4_PORTRAIT" || raw === "A4_LANDSCAPE" || raw === "A5_PORTRAIT" || raw === "A5_LANDSCAPE" || raw === "80mm" || raw === "58mm") {
    return raw;
  }
  if (raw === "50mm") return "58mm";
  return "A4_PORTRAIT";
}

export function mergeInvoiceConfig(
  saved?: Partial<InvoiceTemplateConfig> | null,
  printer?: Partial<PrinterSettings> | null
): InvoiceTemplateConfig {
  const tplId: InvoiceTemplateId =
    saved?.templateId && TEMPLATE_GALLERY.some((t) => t.id === saved.templateId)
      ? saved.templateId
      : DEFAULT_INVOICE_CONFIG.templateId;
  const preset = getTemplatePreset(tplId);

  const paperSize = saved?.paperSize
    ? normalizePaperSize(saved.paperSize)
    : printer?.paperSize
      ? normalizePaperSize(printer.paperSize)
      : preset.defaultPaperSize;

  return {
    ...DEFAULT_INVOICE_CONFIG,
    ...saved,
    templateId: tplId,
    paperSize,
    marginMm: {
      ...DEFAULT_INVOICE_CONFIG.marginMm,
      ...(saved?.marginMm ?? {}),
    },
    visibleFields: {
      ...DEFAULT_VISIBLE_FIELDS,
      ...(saved?.visibleFields ?? {}),
      showLogo: saved?.visibleFields?.showLogo ?? printer?.showLogo ?? DEFAULT_VISIBLE_FIELDS.showLogo,
    },
    upiDisplayName: saved?.upiDisplayName || printer?.storeName || "",
  };
}

export function applyTemplatePreset(
  current: InvoiceTemplateConfig,
  templateId: InvoiceTemplateId
): InvoiceTemplateConfig {
  const preset = getTemplatePreset(templateId);
  return {
    ...current,
    templateId,
    paperSize: preset.defaultPaperSize,
    primaryColor: preset.primaryColor,
    secondaryColor: preset.secondaryColor,
    headerBg: preset.headerBg,
    tableHeaderBg: preset.tableHeaderBg,
    tableHeaderText: preset.tableHeaderText,
    borderStyle: preset.borderStyle,
    fontFamily: preset.fontFamily,
    rowDensity:
      templateId === "compact_professional" || templateId === "medical_dual_panel"
        ? "compact"
        : current.rowDensity,
    compactPanelEnabled: templateId === "medical_dual_panel" ? true : current.compactPanelEnabled,
    panelDivider: templateId === "medical_dual_panel" ? "dotted" : current.panelDivider,
  };
}

// ─── Sample Preview Data (10 Realistic Medicines, Zero DB Side Effects) ─────

export const SAMPLE_INVOICE_MEDICINES: Medicine[] = [
  { id: "SAMPLE-M1", name: "Dolo 650mg Tablet", company: "Micro Labs", salt: "Paracetamol 650mg", category: "Branded", type: "Tablet", units: "650mg", pack: "15", rack: "A1", hsn: "30049099", gst: 12, barcode: "890123456001", batch: "DL2604", expiry: "04/28", mrp: 35.0, rate: 31.5, purchaseRate: 24.0, stock: 150, minStock: 20 },
  { id: "SAMPLE-M2", name: "Augmentin 625 Duo Tab", company: "GSK", salt: "Amoxycillin + Clavulanate", category: "Branded", type: "Tablet", units: "625mg", pack: "10", rack: "B2", hsn: "30041030", gst: 12, barcode: "890123456002", batch: "AG9102", expiry: "11/27", mrp: 223.0, rate: 205.0, purchaseRate: 162.0, stock: 80, minStock: 10 },
  { id: "SAMPLE-M3", name: "Pan-D Capsule PR", company: "Alkem", salt: "Pantoprazole + Domperidone", category: "Branded", type: "Capsule", units: "40mg", pack: "15", rack: "C4", hsn: "30049099", gst: 12, barcode: "890123456003", batch: "PD4412", expiry: "01/28", mrp: 199.0, rate: 182.0, purchaseRate: 140.0, stock: 95, minStock: 15 },
  { id: "SAMPLE-M4", name: "Ascoril LS Syrup 100ml", company: "Glenmark", salt: "Ambroxol + Levosalbutamol", category: "Branded", type: "Syrup", units: "100ml", pack: "1", rack: "S1", hsn: "30049099", gst: 12, barcode: "890123456004", batch: "AS2091", expiry: "09/27", mrp: 132.0, rate: 124.0, purchaseRate: 92.0, stock: 40, minStock: 8 },
  { id: "SAMPLE-M5", name: "Montair LC Tablet", company: "Cipla", salt: "Montelukast + Levocetirizine", category: "Branded", type: "Tablet", units: "10mg", pack: "15", rack: "A3", hsn: "30049099", gst: 12, barcode: "890123456005", batch: "ML8841", expiry: "06/28", mrp: 215.0, rate: 198.0, purchaseRate: 150.0, stock: 70, minStock: 12 },
  { id: "SAMPLE-M6", name: "Telma 40 Tablet", company: "Glenmark", salt: "Telmisartan 40mg", category: "Branded", type: "Tablet", units: "40mg", pack: "15", rack: "D1", hsn: "30049099", gst: 12, barcode: "890123456006", batch: "TM5502", expiry: "08/28", mrp: 224.0, rate: 204.0, purchaseRate: 155.0, stock: 65, minStock: 10 },
  { id: "SAMPLE-M7", name: "Glycomet-GP 1 Tablet", company: "USV", salt: "Glimepiride + Metformin", category: "Branded", type: "Tablet", units: "500mg", pack: "15", rack: "D3", hsn: "30049099", gst: 5, barcode: "890123456007", batch: "GG3109", expiry: "05/28", mrp: 148.0, rate: 138.0, purchaseRate: 104.0, stock: 110, minStock: 15 },
  { id: "SAMPLE-M8", name: "Atorva 20mg Tablet", company: "Zydus", salt: "Atorvastatin 20mg", category: "Branded", type: "Tablet", units: "20mg", pack: "15", rack: "E2", hsn: "30049099", gst: 12, barcode: "890123456008", batch: "AT7740", expiry: "12/27", mrp: 156.0, rate: 145.0, purchaseRate: 112.0, stock: 90, minStock: 15 },
  { id: "SAMPLE-M9", name: "Shelcal 500 Tablet", company: "Torrent", salt: "Calcium + Vitamin D3", category: "Branded", type: "Tablet", units: "500mg", pack: "15", rack: "F1", hsn: "30049099", gst: 12, barcode: "890123456009", batch: "SC1188", expiry: "03/28", mrp: 144.0, rate: 134.0, purchaseRate: 100.0, stock: 120, minStock: 20 },
  { id: "SAMPLE-M10", name: "Volini Pain Gel 30g", company: "Sun Pharma", salt: "Diclofenac Gel", category: "Branded", type: "Gel", units: "30g", pack: "1", rack: "G4", hsn: "30049099", gst: 12, barcode: "890123456010", batch: "VL6615", expiry: "10/27", mrp: 135.0, rate: 125.0, purchaseRate: 94.0, stock: 55, minStock: 10 },
];

export const SAMPLE_INVOICE_PREVIEW_DATA: Sale = {
  id: "INV-2026-0148",
  date: "2026-12-06T10:42:00.000Z",
  customerId: null,
  customerName: "Ramesh Kumar",
  phone: "9876543210",
  doctor: "Dr. S. Venkatesh (MD)",
  payment: "Cash ₹1,200 + Credit ₹340.50",
  cashierName: "Kumar Medical",
  status: "paid",
  sub: 1621.0,
  disc: 80.5,
  gst: 161.48,
  grand: 1540.5,
  items: [
    { id: "SAMPLE-M1", name: "Dolo 650mg Tablet", batch: "DL2604", qty: 2, mrp: 35.0, discount: 3.0, gst: 12, total: 67.0 },
    { id: "SAMPLE-M2", name: "Augmentin 625 Duo Tab", batch: "AG9102", qty: 1, mrp: 223.0, discount: 10.0, gst: 12, total: 213.0 },
    { id: "SAMPLE-M3", name: "Pan-D Capsule PR", batch: "PD4412", qty: 1, mrp: 199.0, discount: 10.0, gst: 12, total: 189.0 },
    { id: "SAMPLE-M4", name: "Ascoril LS Syrup 100ml", batch: "AS2091", qty: 1, mrp: 132.0, discount: 7.0, gst: 12, total: 125.0 },
    { id: "SAMPLE-M5", name: "Montair LC Tablet", batch: "ML8841", qty: 1, mrp: 215.0, discount: 10.5, gst: 12, total: 204.5 },
    { id: "SAMPLE-M6", name: "Telma 40 Tablet", batch: "TM5502", qty: 1, mrp: 224.0, discount: 11.0, gst: 12, total: 213.0 },
    { id: "SAMPLE-M7", name: "Glycomet-GP 1 Tablet", batch: "GG3109", qty: 1, mrp: 148.0, discount: 7.0, gst: 5, total: 141.0 },
    { id: "SAMPLE-M8", name: "Atorva 20mg Tablet", batch: "AT7740", qty: 1, mrp: 156.0, discount: 8.0, gst: 12, total: 148.0 },
    { id: "SAMPLE-M9", name: "Shelcal 500 Tablet", batch: "SC1188", qty: 1, mrp: 144.0, discount: 7.0, gst: 12, total: 137.0 },
    { id: "SAMPLE-M10", name: "Volini Pain Gel 30g", batch: "VL6615", qty: 1, mrp: 135.0, discount: 7.0, gst: 12, total: 103.0 },
  ],
};

// ─── Calculation & Escaping Helpers ───────────────────────────────────────────

export function escapeHtml(str: string | number | undefined | null): string {
  if (str === undefined || str === null) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
  "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
  "Seventeen", "Eighteen", "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function twoDigits(n: number): string {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : "");
}

function numberToIndianWords(num: number): string {
  if (num === 0) return "Zero";
  let result = "";
  const crore = Math.floor(num / 10000000);
  num %= 10000000;
  const lakh = Math.floor(num / 100000);
  num %= 100000;
  const thousand = Math.floor(num / 1000);
  num %= 1000;
  const hundred = Math.floor(num / 100);
  const rem = num % 100;
  if (crore) result += `${numberToIndianWords(crore)} Crore `;
  if (lakh) result += `${twoDigits(lakh)} Lakh `;
  if (thousand) result += `${twoDigits(thousand)} Thousand `;
  if (hundred) result += `${ONES[hundred]} Hundred `;
  if (rem) result += `${result ? "and " : ""}${twoDigits(rem)} `;
  return result.trim();
}

export function amountInWords(amount: number): string {
  const safe = Math.max(0, Number(amount) || 0);
  const rupees = Math.floor(safe);
  const paise = Math.round((safe - rupees) * 100);
  let words = `Rupees ${numberToIndianWords(rupees)}`;
  if (paise > 0) words += ` and ${twoDigits(paise)} Paise`;
  return `${words} Only`;
}

export type GstBreakupRow = {
  rate: number;
  taxable: number;
  cgst: number;
  sgst: number;
  totalGst: number;
};

export function buildGSTBreakup(sale: Sale): GstBreakupRow[] {
  const map = new Map<number, { taxable: number; cgst: number; sgst: number; totalGst: number }>();
  for (const it of sale.items) {
    const rate = Number(it.gst || 0);
    const total = Number(it.total || 0);
    const taxable = rate > 0 ? total / (1 + rate / 100) : total;
    const gstAmt = total - taxable;
    const prev = map.get(rate) || { taxable: 0, cgst: 0, sgst: 0, totalGst: 0 };
    prev.taxable += taxable;
    prev.cgst += gstAmt / 2;
    prev.sgst += gstAmt / 2;
    prev.totalGst += gstAmt;
    map.set(rate, prev);
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([rate, v]) => ({ rate, ...v }));
}

/**
 * Computes exact payable or outstanding amount for Dynamic Payment QR.
 * - Cancelled bill -> 0 (no QR)
 * - Partial or full Credit -> exact `credit` outstanding amount
 * - Cash / Online / UPI bill -> payable `grand` total
 */
export function computeInvoicePayableAmount(sale: Sale): number {
  if (sale.status === "cancelled") return 0;
  const { credit } = parsePaymentAmounts(sale.payment, sale.grand);
  if (credit > 0) return Math.round(credit * 100) / 100;
  return Math.max(0, Math.round(Number(sale.grand || 0) * 100) / 100);
}

// ─── QR Block Builder ─────────────────────────────────────────────────────────

function getQrPx(size: QrSizeOption): number {
  if (size === "sm") return 64;
  if (size === "lg") return 112;
  return 86;
}

export type RenderedQrArtifacts = {
  paymentUri: string | null;
  paymentQrSvg: string | null;
  downloadQrSvg: string | null;
  payableAmount: number;
};

export function buildInvoiceQrArtifacts(
  sale: Sale,
  config: InvoiceTemplateConfig,
  printer: Pick<PrinterSettings, "storeName">,
  downloadUrl?: string | null
): RenderedQrArtifacts {
  const payableAmount = computeInvoicePayableAmount(sale);
  const payeeName = config.upiDisplayName?.trim() || printer.storeName || "RSP MediBill Store";

  let paymentUri: string | null = null;
  let paymentQrSvg: string | null = null;

  if (config.enablePaymentQr && isValidUpiId(config.upiId) && payableAmount > 0) {
    paymentUri = buildUpiPaymentUri({
      upiId: config.upiId,
      payeeName,
      amount: payableAmount,
      invoiceNo: sale.id,
    });
    if (paymentUri) {
      paymentQrSvg = renderQrSvg(paymentUri, {
        size: getQrPx(config.paymentQrSize),
        label: `Scan & Pay UPI ₹${payableAmount.toFixed(2)}`,
      });
    }
  }

  let downloadQrSvg: string | null = null;
  const cleanUrl = downloadUrl?.trim();
  if (config.enableDownloadQr && cleanUrl) {
    downloadQrSvg = renderQrSvg(cleanUrl, {
      size: getQrPx(config.downloadQrSize),
      label: "Scan to Download Invoice",
    });
  }

  return { paymentUri, paymentQrSvg, downloadQrSvg, payableAmount };
}

function renderPaymentQrCardHtml(
  qr: RenderedQrArtifacts,
  config: InvoiceTemplateConfig,
  compact = false
): string {
  if (!qr.paymentQrSvg || !qr.paymentUri) return "";
  const label = escapeHtml(config.paymentQrLabel || "Scan & Pay");
  const upi = escapeHtml(config.upiId.trim());
  return `<div class="qr-card no-break ${compact ? "qr-card-compact" : ""}" style="border-color:${escapeHtml(config.primaryColor)}33;">
    <div class="qr-title" style="color:${escapeHtml(config.primaryColor)};">${label}</div>
    <div class="qr-svg-wrap">${qr.paymentQrSvg}</div>
    <div class="qr-meta"><strong>₹${qr.payableAmount.toFixed(2)}</strong></div>
    <div class="qr-upi">${upi}</div>
  </div>`;
}

function renderDownloadQrCardHtml(
  qr: RenderedQrArtifacts,
  config: InvoiceTemplateConfig,
  compact = false
): string {
  if (!qr.downloadQrSvg) return "";
  const label = escapeHtml(config.downloadQrLabel || "Scan to Download Invoice");
  return `<div class="qr-card no-break ${compact ? "qr-card-compact" : ""}" style="border-color:${escapeHtml(config.secondaryColor)}33;">
    <div class="qr-title" style="color:${escapeHtml(config.secondaryColor)};">${label}</div>
    <div class="qr-svg-wrap">${qr.downloadQrSvg}</div>
    <div class="qr-upi">Digital PDF / Web Bill</div>
  </div>`;
}

// ─── Item Row Mapper (Strictly Preserves `med?.units` Non-Fallback) ───────────

type EnrichedItem = {
  idx: number;
  name: string;
  mfr: string;
  batch: string;
  expiry: string;
  hsn: string;
  packDisplay: string;
  qty: number;
  mrp: number;
  rate: number;
  discount: number;
  gstPct: number;
  gstAmt: number;
  total: number;
};

function enrichSaleItems(sale: Sale, medicines: Medicine[]): EnrichedItem[] {
  return sale.items.map((it, idx) => {
    const med = medicines.find((m) => m.id === it.id || m.name === it.name);
    const gstPct = Number(it.gst || 0);
    const total = Number(it.total || 0);
    const taxable = gstPct > 0 ? total / (1 + gstPct / 100) : total;
    const gstAmt = total - taxable;
    const qty = Math.max(1, Number(it.totalUnits ?? it.qty ?? 1));
    const disc = Number(it.discount || 0);
    const unitMrp = Number(it.unitMrp ?? it.mrp ?? 0);
    const rate = total > 0 ? (taxable + disc) / qty : unitMrp;
    // Keep strictly aligned with phase4-medicine-type-persistence invariant:
    // NEVER fall back `med?.units` to `med?.type`.
    const unitLabel = String(med?.units ?? "").trim();
    const packRaw = String(med?.pack ?? "").trim();
    const packDisplay = packRaw && unitLabel ? `${packRaw} (${unitLabel})` : packRaw || unitLabel || "—";

    return {
      idx: idx + 1,
      name: it.name,
      mfr: med?.company?.trim() || "—",
      batch: it.batch || med?.batch || "—",
      expiry: med?.expiry || "—",
      hsn: med?.hsn || "3004",
      packDisplay,
      qty,
      mrp: unitMrp,
      rate,
      discount: disc,
      gstPct,
      gstAmt,
      total,
    };
  });
}

// ─── Font & Paper Size CSS Helpers ────────────────────────────────────────────

function fontCss(f: FontFamilyOption): string {
  switch (f) {
    case "inter":
      return "'Inter', 'Segoe UI', Roboto, Arial, sans-serif";
    case "serif":
      return "'Georgia', 'Times New Roman', Times, serif";
    case "mono":
      return "'Consolas', 'Courier New', monospace";
    default:
      return "'Segoe UI', Arial, Helvetica, sans-serif";
  }
}

export function getPageCssSpec(paperSize: InvoicePaperSize, marginMm: InvoiceTemplateConfig["marginMm"]) {
  const m = `${marginMm.top}mm ${marginMm.right}mm ${marginMm.bottom}mm ${marginMm.left}mm`;
  switch (paperSize) {
    case "A4_LANDSCAPE":
      return { pageSizeCss: "297mm 210mm", widthCss: "297mm", minHeightCss: "210mm", marginCss: m, isThermal: false };
    case "A5_PORTRAIT":
      return { pageSizeCss: "A5 portrait", widthCss: "148mm", minHeightCss: "210mm", marginCss: m, isThermal: false };
    case "A5_LANDSCAPE":
      return { pageSizeCss: "A5 landscape", widthCss: "210mm", minHeightCss: "148mm", marginCss: m, isThermal: false };
    case "80mm":
      return { pageSizeCss: "80mm auto", widthCss: "76mm", minHeightCss: "auto", marginCss: "2mm", isThermal: true };
    case "58mm":
      return { pageSizeCss: "58mm auto", widthCss: "54mm", minHeightCss: "auto", marginCss: "1.5mm", isThermal: true };
    case "A4_PORTRAIT":
    default:
      return { pageSizeCss: "A4 portrait", widthCss: "210mm", minHeightCss: "297mm", marginCss: m, isThermal: false };
  }
}

function panelRatioWidths(split: PanelSplitRatio): { left: string; right: string } {
  switch (split) {
    case "60_40":
      return { left: "60%", right: "40%" };
    case "70_30":
      return { left: "70%", right: "30%" };
    case "65_35":
    default:
      return { left: "65%", right: "35%" };
  }
}

function dividerCss(style: PanelDividerStyle, color: string): string {
  switch (style) {
    case "solid":
      return `1.5px solid ${color}`;
    case "double":
      return `3px double ${color}`;
    case "none":
      return "none";
    case "dashed":
      return `1.5px dashed ${color}`;
    case "dotted":
    default:
      return `2px dotted ${color}`;
  }
}

function outerBorderCss(style: BorderStyleOption, color: string): string {
  switch (style) {
    case "double":
      return `3px double ${color}`;
    case "subtle":
      return `1px solid ${color}40`;
    case "none":
      return "1px solid transparent";
    case "solid":
    default:
      return `1.5px solid ${color}`;
  }
}

// ─── Full Official Invoice Section Renderer (Used by All A4/A5 & Dual Left) ──

function renderFullInvoiceSectionHtml(opts: {
  sale: Sale;
  printer: PrinterSettings;
  config: InvoiceTemplateConfig;
  items: EnrichedItem[];
  qr: RenderedQrArtifacts;
  isRightDisabledDual?: boolean;
  hideQrsForCompactRight?: boolean;
}): string {
  const { sale, printer, config, items, qr, hideQrsForCompactRight } = opts;
  const vf = config.visibleFields;
  const gstBreakup = buildGSTBreakup(sale);
  const dateObj = new Date(sale.date);
  const dateStr = isNaN(dateObj.getTime())
    ? escapeHtml(sale.date)
    : `${dateObj.toLocaleDateString("en-IN")} ${dateObj.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`;

  const roundOffRaw = Math.round(sale.grand) - sale.grand;
  const totalTaxable = gstBreakup.reduce((s, b) => s + b.taxable, 0);
  const totalCgst = gstBreakup.reduce((s, b) => s + b.cgst, 0);
  const totalSgst = gstBreakup.reduce((s, b) => s + b.sgst, 0);
  const payable = computeInvoicePayableAmount(sale);
  const { cash, online, credit } = parsePaymentAmounts(sale.payment, sale.grand);

  const densityPad =
    config.rowDensity === "compact" ? "3px 4px" : config.rowDensity === "comfortable" ? "6px 7px" : "4.5px 5px";

  const logoHtml =
    vf.showLogo && config.logoDataUrl
      ? `<img src="${escapeHtml(config.logoDataUrl)}" alt="Store Logo" class="store-logo" />`
      : vf.showLogo && printer.showLogo
        ? `<div class="store-badge" style="background:${escapeHtml(config.primaryColor)};color:#fff;">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="3"><path d="M12 5v14M5 12h14"/></svg>
          </div>`
        : "";

  const headerAlignmentClass = `align-${config.storeNameAlignment}`;
  const logoLayoutClass = `logo-pos-${config.logoPosition}`;

  // Build table columns matching Left Tax Invoice specification cleanly
  const headers: Array<{ key: string; label: string; align?: "left" | "right" | "center" }> = [
    { key: "sn", label: "Sl.", align: "center" },
    { key: "name", label: "Medicine / Product Name", align: "left" },
  ];
  if (vf.showManufacturer) headers.push({ key: "mfr", label: "MFR", align: "left" });
  if (vf.showHsn) headers.push({ key: "hsn", label: "HSN", align: "center" });
  if (vf.showBatch) headers.push({ key: "batch", label: "Batch No.", align: "center" });
  if (vf.showExpiry) headers.push({ key: "exp", label: "Exp", align: "center" });
  if (vf.showPack) headers.push({ key: "pack", label: "Pack", align: "center" });
  headers.push({ key: "qty", label: "Qty", align: "center" });
  if (vf.showMrp) headers.push({ key: "mrp", label: "MRP", align: "right" });
  if (vf.showRate) headers.push({ key: "rate", label: "Rate", align: "right" });
  if (vf.showDiscount) headers.push({ key: "disc", label: "Disc", align: "right" });
  if (vf.showGstColumn) headers.push({ key: "gstPct", label: "GST%", align: "right" });
  if (vf.showGstAmt) headers.push({ key: "gstAmt", label: "GST Amt", align: "right" });
  headers.push({ key: "amount", label: "Total Amt", align: "right" });

  const renderCell = (it: EnrichedItem, key: string): string => {
    switch (key) {
      case "sn": return `<td class="tc">${it.idx}</td>`;
      case "name": return `<td class="tl"><span class="med-name">${escapeHtml(it.name)}</span></td>`;
      case "mfr": return `<td class="tl">${escapeHtml(it.mfr)}</td>`;
      case "hsn": return `<td class="tc">${escapeHtml(it.hsn)}</td>`;
      case "batch": return `<td class="tc">${escapeHtml(it.batch)}</td>`;
      case "exp": return `<td class="tc">${escapeHtml(it.expiry)}</td>`;
      case "pack": return `<td class="tc">${escapeHtml(it.packDisplay)}</td>`;
      case "qty": return `<td class="tc"><strong>${it.qty}</strong></td>`;
      case "mrp": return `<td class="tr">₹${it.mrp.toFixed(2)}</td>`;
      case "rate": return `<td class="tr">₹${it.rate.toFixed(2)}</td>`;
      case "disc": return `<td class="tr">${it.discount > 0 ? "₹" + it.discount.toFixed(2) : "—"}</td>`;
      case "gstPct": return `<td class="tr">${it.gstPct}%</td>`;
      case "gstAmt": return `<td class="tr">₹${it.gstAmt.toFixed(2)}</td>`;
      case "amount": return `<td class="tr"><strong>₹${it.total.toFixed(2)}</strong></td>`;
      default: return "<td></td>";
    }
  };

  // QR blocks placement for Full Panel
  const showPayInFooterLeft = !hideQrsForCompactRight && config.paymentQrPosition === "footer_left";
  const showPayInFooterRight = !hideQrsForCompactRight && config.paymentQrPosition === "footer_right";
  const showPayInTotals = !hideQrsForCompactRight && config.paymentQrPosition === "totals_side";
  const showDlInFooterLeft = !hideQrsForCompactRight && config.downloadQrPosition === "footer_left";
  const showDlInFooterRight = !hideQrsForCompactRight && config.downloadQrPosition === "footer_right";
  const showDlInTotals = !hideQrsForCompactRight && config.downloadQrPosition === "totals_side";

  // If QRs are assigned to compact_panel (default), render them cleanly in the full invoice footer
  // whenever no separate compact panel is active (A4/A5 Portrait or compact panel disabled).
  const compactSlotFallback = !hideQrsForCompactRight;
  const footerLeftQrs = [
    (showPayInFooterLeft || (compactSlotFallback && config.paymentQrPosition === "compact_panel")) ? renderPaymentQrCardHtml(qr, config) : "",
    showDlInFooterLeft ? renderDownloadQrCardHtml(qr, config) : "",
  ].filter(Boolean).join("");

  const footerRightQrs = [
    showPayInFooterRight ? renderPaymentQrCardHtml(qr, config) : "",
    (showDlInFooterRight || (compactSlotFallback && config.downloadQrPosition === "compact_panel")) ? renderDownloadQrCardHtml(qr, config) : "",
  ].filter(Boolean).join("");

  const totalsSideQrs = [
    showPayInTotals ? renderPaymentQrCardHtml(qr, config) : "",
    showDlInTotals ? renderDownloadQrCardHtml(qr, config) : "",
  ].filter(Boolean).join("");

  const watermarkHtml =
    sale.status === "cancelled"
      ? `<div class="watermark">CANCELLED</div>`
      : config.showDuplicateWatermark
        ? `<div class="watermark watermark-muted">DUPLICATE COPY</div>`
        : "";

  const totalItemsCount = items.length;
  const totalQtyCount = items.reduce((s, it) => s + it.qty, 0);

  return `<div class="full-invoice-box" style="border:${outerBorderCss(config.borderStyle, config.primaryColor)};">
    ${watermarkHtml}
    <!-- Top 3-Column Store Header (Reference Style) -->
    <div class="inv-header ${logoLayoutClass}" style="background:${escapeHtml(config.headerBg)};border-bottom:1.5px solid ${escapeHtml(config.primaryColor)};">
      <div class="inv-brand-block ${headerAlignmentClass}">
        ${logoHtml}
        <div class="inv-store-text">
          <div class="inv-store-name" style="color:${escapeHtml(config.primaryColor)};">${escapeHtml(printer.storeName)}</div>
          ${config.subHeaderTagline ? `<div class="inv-tagline" style="color:${escapeHtml(config.secondaryColor)};">${escapeHtml(config.subHeaderTagline)}</div>` : ""}
        </div>
      </div>

      <div class="inv-header-mid">
        <div class="inv-store-addr">${escapeHtml(printer.storeAddress)}</div>
        <div class="inv-store-addr">Ph: <strong>${escapeHtml(printer.storePhone)}</strong></div>
      </div>

      <div class="inv-doc-badge">
        ${vf.showGstin && printer.gstin ? `<div class="inv-meta-line"><span>GSTIN:</span> <strong>${escapeHtml(printer.gstin)}</strong></div>` : ""}
        ${vf.showDrugLicense && printer.drugLicense ? `<div class="inv-meta-line"><span>DL No:</span> <strong>${escapeHtml(printer.drugLicense)}</strong></div>` : ""}
        <div class="inv-meta-line"><span>Invoice #:</span> <strong>${escapeHtml(sale.id)}</strong></div>
        <div class="inv-meta-line"><span>Date:</span> ${dateStr}</div>
        ${sale.cashierName ? `<div class="inv-meta-line"><span>Cashier:</span> ${escapeHtml(sale.cashierName)}</div>` : ""}
      </div>
    </div>

    <!-- Centered Navy Pill Title -->
    <div class="inv-pill-wrap">
      <span class="inv-title-pill" style="background:${escapeHtml(config.primaryColor)};color:#ffffff;">${escapeHtml(config.invoiceTitle || "TAX INVOICE")}</span>
    </div>

    ${vf.showCustomerDetails || vf.showDoctorName
      ? `<div class="inv-customer-bar">
            ${vf.showCustomerDetails
        ? `<div><strong>BILL TO :</strong> ${escapeHtml(sale.customerName || "Walk-in Customer")}${sale.phone ? ` &nbsp;|&nbsp; Mobile: ${escapeHtml(sale.phone)}` : ""}</div>`
        : "<div></div>"
      }
            ${vf.showDoctorName ? `<div><strong>Prescribed By :</strong> ${escapeHtml(sale.doctor || "Self")}</div>` : ""}
          </div>`
      : ""
    }

    <!-- Line Items Table -->
    <table class="inv-table">
      <thead>
        <tr style="background:${escapeHtml(config.tableHeaderBg)};color:${escapeHtml(config.tableHeaderText)};">
          ${headers
      .map(
        (h) =>
          `<th class="${h.align === "right" ? "tr" : h.align === "center" ? "tc" : "tl"}" style="padding:${densityPad};">${escapeHtml(h.label)}</th>`
      )
      .join("")}
        </tr>
      </thead>
      <tbody>
        ${items
      .map(
        (it) => `<tr class="item-row">
              ${headers.map((h) => renderCell(it, h.key).replace("<td", `<td style="padding:${densityPad};"`)).join("")}
            </tr>`
      )
      .join("")}
      </tbody>
    </table>

    <!-- GST Breakup, Item Count Box & Totals Section -->
    <div class="inv-summary-grid no-break">
      <div class="inv-left-summary">
        ${vf.showGstBreakup && gstBreakup.length > 0
      ? `<table class="gst-table">
                <thead>
                  <tr>
                    <th colspan="6" class="gst-hdr" style="color:${escapeHtml(config.primaryColor)};">GST SUMMARY</th>
                  </tr>
                  <tr>
                    <th>GST%</th>
                    <th class="tr">TAXABLE</th>
                    <th class="tr">CGST</th>
                    <th class="tr">SGST</th>
                    <th class="tr">IGST</th>
                    <th class="tr">TOTAL</th>
                  </tr>
                </thead>
                <tbody>
                  ${gstBreakup
        .map(
          (g) => `<tr>
                        <td>${g.rate}%</td>
                        <td class="tr">₹${g.taxable.toFixed(2)}</td>
                        <td class="tr">₹${g.cgst.toFixed(2)}</td>
                        <td class="tr">₹${g.sgst.toFixed(2)}</td>
                        <td class="tr">0.00</td>
                        <td class="tr">₹${(g.taxable + g.totalGst).toFixed(2)}</td>
                      </tr>`
        )
        .join("")}
                  <tr class="gst-total-row">
                    <td><strong>Total</strong></td>
                    <td class="tr"><strong>₹${totalTaxable.toFixed(2)}</strong></td>
                    <td class="tr"><strong>₹${totalCgst.toFixed(2)}</strong></td>
                    <td class="tr"><strong>₹${totalSgst.toFixed(2)}</strong></td>
                    <td class="tr"><strong>0.00</strong></td>
                    <td class="tr"><strong>₹${Number(sale.grand || 0).toFixed(2)}</strong></td>
                  </tr>
                </tbody>
              </table>`
      : ""
    }
        ${totalsSideQrs ? `<div class="qr-row" style="margin-top:6px;">${totalsSideQrs}</div>` : ""}
      </div>

      <div class="inv-counts-box">
        <div><span>Total Items :</span> <strong>${totalItemsCount}</strong></div>
        <div><span>Total Qty :</span> <strong>${totalQtyCount}</strong></div>
      </div>

      <div class="inv-totals-box" style="border-color:${escapeHtml(config.primaryColor)};">
        <div class="tot-line"><span>Taxable Value</span><span>₹${totalTaxable.toFixed(2)}</span></div>
        <div class="tot-line"><span>Sub Total</span><span>₹${Number(sale.sub || 0).toFixed(2)}</span></div>
        ${Number(sale.disc || 0) > 0 ? `<div class="tot-line disc-line"><span>Discount</span><span>-₹${Number(sale.disc).toFixed(2)}</span></div>` : ""}
        <div class="tot-line"><span>CGST + SGST</span><span>₹${(totalCgst + totalSgst).toFixed(2)}</span></div>
        ${vf.showRoundOff && Math.abs(roundOffRaw) > 0.001 ? `<div class="tot-line"><span>Round Off</span><span>${roundOffRaw >= 0 ? "+" : ""}${roundOffRaw.toFixed(2)}</span></div>` : ""}
        <div class="tot-grand" style="background:${escapeHtml(config.primaryColor)};color:#ffffff;">
          <span>GRAND TOTAL</span>
          <span>₹${Number(sale.grand || 0).toFixed(2)}</span>
        </div>
        ${credit > 0 ? `<div class="tot-due"><span>Payable Due</span><span>₹${payable.toFixed(2)}</span></div>` : ""}
      </div>
    </div>

    ${vf.showAmountInWords || vf.showPaymentMode
      ? `<div class="inv-words-strip no-break">
          ${vf.showAmountInWords ? `<div><strong>Amount in Words :</strong> ${escapeHtml(amountInWords(sale.grand))}</div>` : ""}
          ${vf.showPaymentMode ? `<div class="pay-mode-line"><strong>Payment Mode :</strong> ${escapeHtml(sale.payment)}${credit > 0 ? ` <span class="due-pill">Due: ₹${credit.toFixed(2)}</span>` : ""}</div>` : ""}
        </div>`
      : ""
    }

    <!-- Footer: Terms, QRs & Signatory -->
    <div class="inv-footer no-break">
      <div class="inv-footer-left">
        ${footerLeftQrs ? `<div class="qr-row" style="margin-bottom:6px;">${footerLeftQrs}</div>` : ""}
        ${config.termsText
      ? `<div class="terms-box"><strong>Terms &amp; Conditions:</strong><br/>${escapeHtml(config.termsText).replace(/\n/g, "<br/>")}</div>`
      : ""
    }
        <div class="thank-you" style="color:${escapeHtml(config.primaryColor)};">${escapeHtml(config.thankYouMessage || printer.footer || "Thank you! Get well soon.")}</div>
      </div>

      <div class="inv-footer-right">
        ${footerRightQrs ? `<div class="qr-row" style="justify-content:flex-end;margin-bottom:6px;">${footerRightQrs}</div>` : ""}
        ${vf.showAuthorisedSignatory
      ? `<div class="signatory-box">
                <div class="sig-for">For ${escapeHtml(printer.storeName)}</div>
                <div class="sig-line">${escapeHtml(config.signatoryLabel || "Authorised Signatory")}</div>
              </div>`
      : ""
    }
      </div>
    </div>
  </div>`;
}

// ─── Compact 58mm-Style Bill Renderer (Used for Dual Right Panel & 58/80mm) ───

function renderCompactBillHtml(opts: {
  sale: Sale;
  printer: PrinterSettings;
  config: InvoiceTemplateConfig;
  items: EnrichedItem[];
  qr: RenderedQrArtifacts;
  headingBadge?: string;
}): string {
  const { sale, printer, config, items, qr, headingBadge } = opts;
  const dateObj = new Date(sale.date);
  const dateStr = isNaN(dateObj.getTime())
    ? escapeHtml(sale.date)
    : `${dateObj.toLocaleDateString("en-IN")} ${dateObj.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`;
  const { credit } = parsePaymentAmounts(sale.payment, sale.grand);

  const payQrHtml = renderPaymentQrCardHtml(qr, config, true);
  const dlQrHtml = renderDownloadQrCardHtml(qr, config, true);

  return `<div class="compact-bill-box" style="border-color:${escapeHtml(config.primaryColor)};">
    ${headingBadge ? `<div class="compact-badge">${escapeHtml(headingBadge)}</div>` : ""}
    <div class="compact-header">
      <div class="compact-store" style="color:${escapeHtml(config.primaryColor)};">${escapeHtml(printer.storeName)}</div>
      <div class="compact-sub">Ph: ${escapeHtml(printer.storePhone)}</div>
    </div>

    <div class="compact-meta-grid">
      <div><span>Invoice No.</span><strong>: ${escapeHtml(sale.id)}</strong></div>
      <div><span>Date</span><strong>: ${dateStr}</strong></div>
      <div><span>Customer</span><strong>: ${escapeHtml(sale.customerName || "Walk-in Customer")}</strong></div>
    </div>

    <table class="compact-table">
      <thead>
        <tr style="background:${escapeHtml(config.primaryColor)};color:#ffffff;">
          <th class="tl">Medicine Name</th>
          <th class="tc">Qty</th>
          <th class="tr">Amount</th>
        </tr>
      </thead>
      <tbody>
        ${items
      .map(
        (it) => `<tr class="item-row">
              <td class="tl">${escapeHtml(it.name)}</td>
              <td class="tc">${it.qty}</td>
              <td class="tr">₹${it.total.toFixed(2)}</td>
            </tr>`
      )
      .join("")}
      </tbody>
    </table>

    <div class="compact-totals">
      <div class="ct-row"><span>Sub Total</span><span>₹${Number(sale.sub || 0).toFixed(2)}</span></div>
      ${Number(sale.disc || 0) > 0 ? `<div class="ct-row"><span>Discount</span><span>-₹${Number(sale.disc).toFixed(2)}</span></div>` : ""}
      <div class="ct-row"><span>GST</span><span>₹${Number(sale.gst || 0).toFixed(2)}</span></div>
      <div class="ct-grand" style="background:${escapeHtml(config.primaryColor)};color:#ffffff;">
        <span>GRAND TOTAL</span><span>₹${Number(sale.grand || 0).toFixed(2)}</span>
      </div>
      ${credit > 0 ? `<div class="ct-due"><span>Outstanding Due</span><span>₹${credit.toFixed(2)}</span></div>` : ""}
      <div class="ct-paymode"><strong>Payment:</strong> ${escapeHtml(sale.payment)}</div>
    </div>

    ${payQrHtml || dlQrHtml
      ? `<div class="compact-qrs">
            ${dlQrHtml}
            ${payQrHtml}
          </div>`
      : ""
    }

    <div class="compact-thankyou">${escapeHtml(config.thankYouMessage || printer.footer || "Thank you! Get well soon.")}</div>
  </div>`;
}

// ─── Shared Stylesheet for Print & Live Preview ───────────────────────────────

export function buildInvoiceStylesheet(config: InvoiceTemplateConfig): string {
  const pageSpec = getPageCssSpec(config.paperSize, config.marginMm);
  const ratio = panelRatioWidths(config.panelSplit);
  const divCss = dividerCss(config.panelDivider, config.primaryColor);
  const isThermal = pageSpec.isThermal;
  const font = fontCss(config.fontFamily);
  const baseFontSize = isThermal ? Math.min(config.fontSizePx, 10.5) : config.fontSizePx;

  return `
    * { box-sizing: border-box; margin: 0; padding: 0; }
    @page {
      size: ${pageSpec.pageSizeCss};
      margin: ${pageSpec.marginCss};
    }
    html, body {
      font-family: ${font};
      font-size: ${baseFontSize}px;
      color: #111827;
      background: #ffffff;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .invoice-page-sheet {
      width: 100%;
      max-width: ${pageSpec.widthCss};
      margin: 0 auto;
      background: #ffffff;
      position: relative;
      page-break-after: always;
      break-after: page;
    }
    .invoice-page-sheet:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .tl { text-align: left; }
    .tc { text-align: center; }
    .tr { text-align: right; }
    .no-break { break-inside: avoid; page-break-inside: avoid; }

    /* ── Dual Panel Grid (297x210 mm A4 Landscape — ~65:35 Proportions) ── */
    .dual-panel-wrapper {
      width: 100%;
    }
    .dual-panel-wrapper::after {
      content: "";
      display: table;
      clear: both;
    }
    .dual-panel-left {
      float: left;
      width: ${ratio.left};
      padding-right: 9px;
    }
    .dual-panel-right {
      float: right;
      width: ${ratio.right};
      padding-left: 9px;
      border-left: ${divCss};
      break-inside: avoid;
      page-break-inside: avoid;
    }

    /* ── Full Official Invoice Styles ── */
    .full-invoice-box {
      position: relative;
      padding: 8px 10px;
      border-radius: 3px;
      background: #fff;
    }
    .watermark {
      position: absolute;
      top: 42%;
      left: 50%;
      transform: translate(-50%, -50%) rotate(-28deg);
      font-size: 46px;
      font-weight: 900;
      letter-spacing: 4px;
      color: rgba(220, 38, 38, 0.14);
      pointer-events: none;
      z-index: 2;
      white-space: nowrap;
    }
    .watermark-muted { color: rgba(15, 23, 42, 0.08); }

    .inv-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      padding: 6px 8px;
      margin: -8px -10px 6px -10px;
      border-radius: 2px 2px 0 0;
    }
    .inv-brand-block {
      display: flex;
      align-items: center;
      gap: 7px;
      flex: 1.15;
      min-width: 0;
    }
    .inv-header-mid {
      flex: 1.1;
      border-left: 1px solid #cbd5e1;
      padding-left: 8px;
      font-size: 0.8em;
      line-height: 1.35;
      color: #334155;
    }
    .inv-pill-wrap {
      text-align: center;
      margin: -2px 0 6px 0;
    }
    .inv-title-pill {
      display: inline-block;
      padding: 2px 18px;
      border-radius: 4px;
      font-size: 1.05em;
      font-weight: 800;
      letter-spacing: 0.8px;
      text-transform: uppercase;
    }
    .logo-pos-right .inv-brand-block { flex-direction: row-reverse; }
    .logo-pos-center .inv-brand-block { flex-direction: column; align-items: center; }
    .align-center { text-align: center; justify-content: center; }
    .align-right { text-align: right; justify-content: flex-end; }
    .store-logo {
      max-height: 48px;
      max-width: 90px;
      object-fit: contain;
      border-radius: 4px;
      flex-shrink: 0;
    }
    .store-badge {
      width: 38px;
      height: 38px;
      border-radius: 8px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 800;
      font-size: 16px;
      flex-shrink: 0;
    }
    .inv-store-name {
      font-size: 1.55em;
      font-weight: 800;
      line-height: 1.15;
    }
    .inv-tagline {
      font-size: 0.82em;
      font-weight: 600;
      margin-top: 1px;
    }
    .inv-store-addr {
      font-size: 0.85em;
      color: #4b5563;
      margin-top: 2px;
    }
    .inv-store-meta {
      font-size: 0.82em;
      color: #374151;
      margin-top: 2px;
      display: flex;
      flex-wrap: wrap;
      gap: 4px 8px;
    }
    .inv-doc-badge {
      text-align: left;
      flex-shrink: 0;
      min-width: 128px;
      border-left: 1px solid #cbd5e1;
      padding-left: 8px;
    }
    .inv-title {
      font-size: 1.25em;
      font-weight: 800;
      letter-spacing: 0.6px;
      text-transform: uppercase;
      margin-bottom: 3px;
    }
    .inv-meta-line {
      font-size: 0.86em;
      color: #1f2937;
      line-height: 1.35;
    }

    .inv-customer-bar {
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 4px 12px;
      padding: 5px 8px;
      margin-bottom: 8px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 3px;
      font-size: 0.9em;
    }

    .inv-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 6px;
      font-size: 0.82em;
    }
    .inv-table thead { display: table-header-group; }
    .inv-table th {
      font-weight: 700;
      white-space: nowrap;
      border: 1px solid rgba(255,255,255,0.22);
      font-size: 0.88em;
    }
    .inv-table td {
      border: 1px solid #cbd5e1;
      vertical-align: top;
    }
    .inv-table tbody tr:nth-child(even) {
      background: #f8fafc;
    }
    .item-row { break-inside: avoid; page-break-inside: avoid; }
    .med-name { font-weight: 600; color: #111827; }

    .inv-summary-grid {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 8px;
      margin-top: 5px;
    }
    .inv-left-summary { flex: 1.25; min-width: 0; }
    .inv-counts-box {
      border: 1px solid #cbd5e1;
      border-radius: 3px;
      padding: 5px 8px;
      background: #f8fafc;
      font-size: 0.82em;
      line-height: 1.6;
      min-width: 96px;
      flex-shrink: 0;
    }
    .inv-counts-box div { display: flex; justify-content: space-between; gap: 6px; }
    .gst-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.78em;
    }
    .gst-table th, .gst-table td {
      border: 1px solid #cbd5e1;
      padding: 2px 4px;
    }
    .gst-table th { background: #eff6ff; font-weight: 700; text-align: left; }
    .gst-hdr { font-size: 0.95em; letter-spacing: 0.4px; }
    .gst-total-row { background: #f8fafc; }
    .inv-words-strip {
      border-top: 1px solid #cbd5e1;
      border-bottom: 1px solid #cbd5e1;
      padding: 4px 6px;
      margin-top: 6px;
      font-size: 0.82em;
      background: #f8fafc;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 4px 10px;
    }
    .amt-words {
      font-size: 0.85em;
      padding: 4px 0;
      color: #1f2937;
    }
    .pay-mode-line {
      font-size: 0.85em;
      color: #374151;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }
    .due-pill {
      display: inline-block;
      background: #fef2f2;
      color: #b91c1c;
      border: 1px solid #fecaca;
      border-radius: 3px;
      padding: 1px 6px;
      font-size: 0.88em;
      font-weight: 700;
    }

    .inv-totals-box {
      width: 215px;
      flex-shrink: 0;
      border: 1px solid #d1d5db;
      border-radius: 4px;
      overflow: visible;
    }
    .tot-line {
      display: flex;
      justify-content: space-between;
      padding: 3.5px 8px;
      font-size: 0.9em;
      border-bottom: 1px solid #f1f5f9;
    }
    .disc-line { color: #b91c1c; }
    .tot-grand {
      display: flex;
      justify-content: space-between;
      padding: 6px 8px;
      font-size: 1.12em;
      font-weight: 800;
    }
    .tot-due {
      display: flex;
      justify-content: space-between;
      padding: 4px 8px;
      font-size: 0.9em;
      font-weight: 700;
      background: #fef2f2;
      color: #b91c1c;
      border-top: 1px solid #fecaca;
    }

    .inv-footer {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 12px;
      margin-top: 10px;
      padding-top: 8px;
      border-top: 1px solid #e5e7eb;
    }
    .inv-footer-left { flex: 1; min-width: 0; }
    .inv-footer-right { min-width: 140px; text-align: right; }
    .terms-box {
      font-size: 0.78em;
      color: #4b5563;
      line-height: 1.35;
      margin-bottom: 4px;
    }
    .thank-you {
      font-size: 0.88em;
      font-weight: 700;
    }
    .signatory-box {
      display: inline-block;
      min-width: 135px;
      text-align: center;
    }
    .sig-for { font-size: 0.78em; font-weight: 600; color: #374151; }
    .sig-line {
      margin-top: 28px;
      padding-top: 3px;
      border-top: 1px solid #374151;
      font-size: 0.8em;
      font-weight: 600;
    }

    /* ── QR Cards ── */
    .qr-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: stretch;
    }
    .qr-card {
      display: inline-flex;
      flex-direction: column;
      align-items: center;
      padding: 5px 7px;
      border: 1px solid #cbd5e1;
      border-radius: 5px;
      background: #ffffff;
      text-align: center;
    }
    .qr-card-compact { padding: 4px 6px; }
    .qr-title {
      font-size: 0.78em;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.3px;
      margin-bottom: 3px;
    }
    .qr-svg-wrap { line-height: 0; }
    .qr-meta { font-size: 0.84em; margin-top: 3px; color: #111827; }
    .qr-upi {
      font-size: 0.72em;
      color: #4b5563;
      word-break: break-all;
      max-width: 118px;
      margin-top: 1px;
    }

    /* ── Compact Right Customer Bill (~35% Width & Thermal Paper) ── */
    .compact-bill-box {
      padding: 6px 7px;
      border: 1.5px solid #0f295c;
      border-radius: 3px;
      background: #ffffff;
      font-size: 0.88em;
    }
    .compact-badge {
      background: #15803d;
      color: #ffffff;
      text-align: center;
      font-size: 0.78em;
      font-weight: 800;
      letter-spacing: 0.4px;
      padding: 4px 6px;
      border-radius: 2px;
      margin: -6px -7px 6px -7px;
      text-transform: uppercase;
    }
    .compact-header { text-align: center; margin-bottom: 5px; padding-bottom: 4px; border-bottom: 1px solid #cbd5e1; }
    .compact-store { font-size: 1.15em; font-weight: 800; line-height: 1.2; }
    .compact-sub { font-size: 0.85em; color: #334155; }
    .compact-meta-grid {
      font-size: 0.82em;
      line-height: 1.45;
      color: #1f2937;
      margin-bottom: 6px;
    }
    .compact-meta-grid div {
      display: flex;
      gap: 4px;
    }
    .compact-meta-grid span {
      min-width: 58px;
      color: #475569;
    }
    .compact-table { width: 100%; border-collapse: collapse; font-size: 0.84em; margin-bottom: 6px; }
    .compact-table thead { display: table-header-group; }
    .compact-table th { border: 1px solid rgba(255,255,255,0.2); padding: 3px 4px; font-weight: 700; }
    .compact-table td { padding: 2.5px 4px; border: 1px solid #cbd5e1; }
    .compact-table tbody tr:nth-child(even) { background: #f8fafc; }
    .compact-totals { font-size: 0.85em; line-height: 1.45; border-top: 1px solid #cbd5e1; padding-top: 4px; }
    .ct-row { display: flex; justify-content: space-between; padding: 1px 2px; }
    .ct-grand {
      display: flex;
      justify-content: space-between;
      font-size: 1.05em;
      font-weight: 800;
      padding: 4px 6px;
      margin: 4px 0 3px 0;
      border-radius: 2px;
    }
    .ct-due { display: flex; justify-content: space-between; font-weight: 700; color: #b91c1c; padding: 1px 2px; }
    .ct-paymode { font-size: 0.82em; color: #334155; margin-top: 2px; }
    .compact-qrs {
      display: flex;
      justify-content: center;
      flex-wrap: wrap;
      gap: 6px;
      margin: 6px 0 4px 0;
    }
    .compact-thankyou {
      text-align: center;
      font-size: 0.82em;
      font-weight: 600;
      color: #15803d;
      margin-top: 5px;
      padding-top: 4px;
      border-top: 1px dashed #cbd5e1;
    }

    /* ── Thermal Overrides (80mm / 58mm) ── */
    ${isThermal
      ? `.compact-bill-box { border: none; padding: 2px; }
           .qr-upi { max-width: 140px; }`
      : ""
    }

    @media print {
      body { background: #fff !important; }
      .no-print { display: none !important; }
      .invoice-page-sheet { max-width: none !important; width: 100% !important; }
    }
  `;
}

// ─── Main Document & Body Builders ────────────────────────────────────────────

export type RenderInvoiceParams = {
  sale: Sale;
  printer: PrinterSettings;
  medicines: Medicine[];
  config?: InvoiceTemplateConfig;
  downloadUrl?: string | null;
};

/**
 * Render just the inner `.invoice-page-sheet` fragment + inline QRs for a single invoice.
 * Used both for single/bulk printing AND inside React Live Preview / Public View.
 */
export function buildInvoiceSheetFragment(params: RenderInvoiceParams): {
  sheetHtml: string;
  config: InvoiceTemplateConfig;
  qr: RenderedQrArtifacts;
} {
  const config = params.config ?? mergeInvoiceConfig(params.printer.invoiceConfig, params.printer);
  const items = enrichSaleItems(params.sale, params.medicines);
  const qr = buildInvoiceQrArtifacts(params.sale, config, params.printer, params.downloadUrl);
  const isThermal =
    config.paperSize === "80mm" ||
    config.paperSize === "58mm" ||
    config.templateId === "thermal_58mm" ||
    config.templateId === "thermal_80mm";
  const isDualPanel = config.templateId === "medical_dual_panel" && !isThermal;

  let innerHtml = "";

  if (isThermal) {
    innerHtml = renderCompactBillHtml({
      sale: params.sale,
      printer: params.printer,
      config,
      items,
      qr,
    });
  } else if (isDualPanel) {
    if (config.compactPanelEnabled) {
      const leftHtml = renderFullInvoiceSectionHtml({
        sale: params.sale,
        printer: params.printer,
        config,
        items,
        qr,
        hideQrsForCompactRight:
          config.paymentQrPosition === "compact_panel" || config.downloadQrPosition === "compact_panel",
      });
      const rightHtml = renderCompactBillHtml({
        sale: params.sale,
        printer: params.printer,
        config,
        items,
        qr,
        headingBadge: "CUSTOMER COPY – COMPACT BILL",
      });
      innerHtml = `<div class="dual-panel-wrapper">
        <div class="dual-panel-left">${leftHtml}</div>
        <div class="dual-panel-right">${rightHtml}</div>
      </div>`;
    } else {
      innerHtml = renderFullInvoiceSectionHtml({
        sale: params.sale,
        printer: params.printer,
        config,
        items,
        qr,
      });
    }
  } else {
    innerHtml = renderFullInvoiceSectionHtml({
      sale: params.sale,
      printer: params.printer,
      config,
      items,
      qr,
    });
  }

  return {
    sheetHtml: `<div class="invoice-page-sheet" data-template="${escapeHtml(config.templateId)}" data-paper="${escapeHtml(config.paperSize)}">${innerHtml}</div>`,
    config,
    qr,
  };
}

/**
 * Render a standalone full HTML5 print document for one or multiple invoices.
 */
export function buildInvoiceDocumentHTML(
  params: RenderInvoiceParams,
  options?: { title?: string; autoPrintScript?: boolean }
): string {
  const { sheetHtml, config } = buildInvoiceSheetFragment(params);
  const css = buildInvoiceStylesheet(config);
  const title = escapeHtml(options?.title || `Invoice ${params.sale.id} — ${params.printer.storeName}`);
  const printScript = options?.autoPrintScript
    ? `<script>window.onload=function(){setTimeout(function(){window.print();},260);}</script>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${title}</title>
<style>${css}</style>
</head>
<body>
${sheetHtml}
${printScript}
</body>
</html>`;
}

/**
 * Render a bulk multi-invoice HTML document where each invoice starts cleanly on a new page.
 */
export function buildBulkInvoicesDocumentHTML(
  items: RenderInvoiceParams[],
  options?: { title?: string; autoPrintScript?: boolean }
): string {
  if (items.length === 0) return "<!DOCTYPE html><html><body><p>No invoices selected.</p></body></html>";
  const firstConfig = items[0].config ?? mergeInvoiceConfig(items[0].printer.invoiceConfig, items[0].printer);
  const css = buildInvoiceStylesheet(firstConfig);
  const sheets = items.map((entry) => buildInvoiceSheetFragment(entry).sheetHtml).join("\n");
  const title = escapeHtml(options?.title || `Invoices (${items.length}) — ${items[0].printer.storeName}`);
  const printScript = options?.autoPrintScript
    ? `<script>window.onload=function(){setTimeout(function(){window.print();},320);}</script>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${title}</title>
<style>${css}</style>
</head>
<body>
${sheets}
${printScript}
</body>
</html>`;
}
