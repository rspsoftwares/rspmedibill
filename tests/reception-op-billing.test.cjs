const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

function readRel(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

// Import pure billing helpers via TypeScript-compatible dynamic or transpiled check?
// Node 22 supports running TS or we can load bun test / esbuild, OR test pure logic + file assertions.
// Let's check if `bun test` or `node` works; here we use node:test and verify both Migration 054 / UI / logic.

test("1. Migration 054 defines reception_services, reception_invoices, reception_invoice_items, reception_payments, and atomic RPCs with RLS", () => {
  const sql = readRel("supabase/migrations/portal/054_reception_op_billing_services.sql");
  assert.ok(sql.includes("CREATE TABLE IF NOT EXISTS public.reception_services"));
  assert.ok(sql.includes("CREATE TABLE IF NOT EXISTS public.reception_invoices"));
  assert.ok(sql.includes("CREATE TABLE IF NOT EXISTS public.reception_invoice_items"));
  assert.ok(sql.includes("CREATE TABLE IF NOT EXISTS public.reception_payments"));
  assert.ok(sql.includes("uq_reception_services_tenant_name"));
  assert.ok(sql.includes("uq_reception_invoices_tenant_idempotency"));
  assert.ok(sql.includes("CREATE OR REPLACE FUNCTION public.fn_reception_seed_default_services"));
  assert.ok(sql.includes("CREATE OR REPLACE FUNCTION public.fn_reception_next_invoice_no"));
  assert.ok(sql.includes("CREATE OR REPLACE FUNCTION public.fn_reception_register_with_billing"));
  assert.ok(sql.includes("CREATE OR REPLACE FUNCTION public.fn_reception_create_service_invoice"));
  assert.ok(sql.includes("public.is_authorized_tenant_user"));
  assert.ok(sql.includes("NOTIFY pgrst, 'reload schema';"));
});

test("2. Reception Desk UI includes fixed UHID/Token header, editable OP Fees, Services, Payment Mode, Save/Print actions, Additional Services tab, and 3 Reports", () => {
  const desk = readRel("src/routes/_app/reception-desk.tsx");
  assert.ok(!desk.includes("Registration Date &amp; Time"), "Registration Date & Time should be removed from main form");
  assert.ok(desk.includes("Enter Mobile Number"), "Mobile search step must exist at top of registration");
  assert.ok(desk.includes("Patient Found (Registered)"), "Patient Found badge must exist");
  assert.ok(desk.includes("OP Fees (₹)"), "Editable OP Fees field must exist");
  assert.ok(desk.includes("Services / Tests"), "Services / Tests section must exist");
  assert.ok(desk.includes("Payment Details"), "Payment Details card must exist");
  assert.ok(desk.includes("Bill Summary"), "Bill Summary card must exist");
  assert.ok(desk.includes("Save &amp; Print"));
  assert.ok(desk.includes("AdditionalServicesTab"));
  assert.ok(desk.includes("ReceptionReportsTab"));
  assert.ok(desk.includes("ReceptionVisitsSummaryCard"));
  assert.ok(desk.includes("printReceptionOPForm"));
  assert.ok(desk.includes('handleSaveRegistration("print_op")'));
  assert.ok(desk.includes("printReceipt(adaptedSale"));
  assert.ok(!desk.includes("ReceptionInvoicePrintSheet"), "Duplicate inline invoice portal should be removed from reception-desk");
  assert.ok(desk.includes("Patient Visit History"));
  assert.ok(desk.includes("LEFT-ALIGNED ACTION BUTTONS BAR (Clear, Save, Save & Print)"));

  const regSection = desk.slice(
    desk.indexOf("{/* TAB 1: PATIENT REGISTRATION"),
    desk.indexOf("{/* TAB 1B: ADDITIONAL SERVICES")
  );
  assert.ok(!regSection.includes("ReceptionVisitsSummaryCard"), "Bottom Visits summary must NOT appear inside Patient Registration");
  assert.ok(!regSection.includes("ReceptionReportsTab"), "Bottom Reports section must NOT appear inside Patient Registration");

  const tplSrc = readRel("src/lib/invoice-templates.ts");
  assert.ok(tplSrc.includes("String(med?.pack ?? \"\").trim()"), "Numeric pack values must not crash enrichSaleItems");

  const printSrc = readRel("src/lib/print.ts");
  assert.ok(printSrc.includes("Promise<{ ok: boolean; error?: string }>"));

  const posSrc = readRel("src/routes/_app/index.tsx");
  assert.ok(posSrc.includes("const printRes = await printInvoiceWithAutoShare"));
  assert.ok(posSrc.includes("if (printRes.ok)"));

  const addTab = readRel("src/components/reception/AdditionalServicesTab.tsx");
  assert.ok(addTab.includes("Select Existing Patient"));
  assert.ok(addTab.includes("Add New Service"));
  assert.ok(addTab.includes("Service Description"));
  assert.ok(addTab.includes("Split Payment"));

  const repTab = readRel("src/components/reception/ReceptionReportsTab.tsx");
  assert.ok(repTab.includes("Service-wise Revenue"));
  assert.ok(repTab.includes("OP Collection"));
  assert.ok(repTab.includes("Service Collection"));
  assert.ok(repTab.includes("Combined Revenue"));
  assert.ok(repTab.includes("Patient-wise Report"));
  assert.ok(repTab.includes("Doctor-wise Report"));
  assert.ok(repTab.includes("Export Excel"));
  assert.ok(repTab.includes("Export CSV"));
  assert.ok(repTab.includes("Print Report"));
});

test("3. Billing calculations: daily token reset, Cash/Online/Split payments, and 3 revenue reports without double-counting", async () => {
  const mod = await import("../src/lib/reception-billing.ts");

  // Daily token reset
  const visits = [
    { visit_date: "2026-12-22", op_type: "Registered", token_number: 1 },
    { visit_date: "2026-12-22", op_type: "Walk-in", token_number: 2 },
  ];
  assert.strictEqual(mod.computeNextDailyTokenPreview(visits, "2026-12-22"), 3);
  assert.strictEqual(mod.computeNextDailyTokenPreview(visits, "2026-12-23"), 1);

  // Payment breakdown: Cash, Online, Split, Partial, Unpaid, Overpay rejection
  const cashFull = mod.calculatePaymentBreakdown({
    totalAmount: 500,
    paymentMode: "Cash",
    cashAmount: 500,
    onlineAmount: 0,
  });
  assert.strictEqual(cashFull.valid, true);
  assert.strictEqual(cashFull.paymentStatus, "Paid");
  assert.strictEqual(cashFull.balanceAmount, 0);

  const splitFull = mod.calculatePaymentBreakdown({
    totalAmount: 500,
    paymentMode: "Split",
    cashAmount: 200,
    onlineAmount: 300,
  });
  assert.strictEqual(splitFull.valid, true);
  assert.strictEqual(splitFull.paidAmount, 500);
  assert.strictEqual(splitFull.paymentStatus, "Paid");

  const partial = mod.calculatePaymentBreakdown({
    totalAmount: 600,
    paymentMode: "Cash",
    cashAmount: 200,
    onlineAmount: 0,
  });
  assert.strictEqual(partial.valid, true);
  assert.strictEqual(partial.paymentStatus, "Partially Paid");
  assert.strictEqual(partial.balanceAmount, 400);

  const unpaid = mod.calculatePaymentBreakdown({
    totalAmount: 300,
    paymentMode: "Cash",
    cashAmount: 0,
    onlineAmount: 0,
  });
  assert.strictEqual(unpaid.valid, true);
  assert.strictEqual(unpaid.paymentStatus, "Unpaid");

  const overpay = mod.calculatePaymentBreakdown({
    totalAmount: 300,
    paymentMode: "Split",
    cashAmount: 200,
    onlineAmount: 200,
  });
  assert.strictEqual(overpay.valid, false);

  // Revenue reports: OP ₹300 + Sugar Test ₹100 + ECG ₹200 = ₹600 (Paid Split 200 Cash + 400 Online)
  // plus standalone Nebulization ₹200 (Unpaid)
  const invoices = [
    {
      id: "inv-1",
      tenant_id: "T1",
      invoice_number: "OPINV-1",
      invoice_date: "2026-12-23",
      invoice_type: "combined",
      patient_id: "p1",
      visit_id: "v1",
      op_fee: 300,
      services_total: 300,
      total_amount: 600,
      payment_mode: "Split",
      cash_amount: 200,
      online_amount: 400,
      paid_amount: 600,
      balance_amount: 0,
      payment_status: "Paid",
      created_at: "",
      updated_at: "",
    },
    {
      id: "inv-2",
      tenant_id: "T1",
      invoice_number: "OPINV-2",
      invoice_date: "2026-12-23",
      invoice_type: "services_only",
      patient_id: "p1",
      visit_id: null,
      op_fee: 0,
      services_total: 200,
      total_amount: 200,
      payment_mode: "Cash",
      cash_amount: 0,
      online_amount: 0,
      paid_amount: 0,
      balance_amount: 200,
      payment_status: "Unpaid",
      created_at: "",
      updated_at: "",
    },
  ];
  const items = [
    { id: "i1", tenant_id: "T1", invoice_id: "inv-1", item_type: "op_consultation", item_name: "OP Consultation", service_category: "op_consultation", unit_amount: 300, quantity: 1, line_total: 300, created_at: "" },
    { id: "i2", tenant_id: "T1", invoice_id: "inv-1", item_type: "additional_service", item_name: "Sugar Test", service_category: "sugar_test", unit_amount: 100, quantity: 1, line_total: 100, created_at: "" },
    { id: "i3", tenant_id: "T1", invoice_id: "inv-1", item_type: "additional_service", item_name: "ECG", service_category: "ecg", unit_amount: 200, quantity: 1, line_total: 200, created_at: "" },
    { id: "i4", tenant_id: "T1", invoice_id: "inv-2", item_type: "additional_service", item_name: "Nebulization", service_category: "general", unit_amount: 200, quantity: 1, line_total: 200, created_at: "" },
  ];

  const reports = mod.computeReceptionRevenueReports({
    visits: [{ visit_date: "2026-12-23", op_type: "Registered", op_fee: 300 }],
    invoices,
    invoiceItems: items,
    fromDate: "2026-12-23",
    toDate: "2026-12-23",
  });

  assert.strictEqual(reports.opReport.totalOpVisits, 1);
  assert.strictEqual(reports.opReport.totalOpFees, 300);
  assert.strictEqual(reports.opReport.cashCollection, 100);
  assert.strictEqual(reports.opReport.onlineCollection, 200);
  assert.strictEqual(reports.opReport.outstandingOpAmount, 0);

  assert.strictEqual(reports.servicesReport.totalServicesSold, 3);
  assert.strictEqual(reports.servicesReport.sugarTestCount, 1);
  assert.strictEqual(reports.servicesReport.ecgCount, 1);
  assert.strictEqual(reports.servicesReport.otherServicesCount, 1);
  assert.strictEqual(reports.servicesReport.totalServiceRevenue, 500);
  assert.strictEqual(reports.servicesReport.cashCollection, 100);
  assert.strictEqual(reports.servicesReport.onlineCollection, 200);
  assert.strictEqual(reports.servicesReport.outstandingServiceAmount, 200);

  assert.strictEqual(reports.combinedReport.totalRevenue, 800);
  assert.strictEqual(reports.combinedReport.totalCollected, 600);
  assert.strictEqual(reports.combinedReport.totalOutstanding, 200);

  // Dynamic service breakdown includes custom service ("Nebulization") automatically
  assert.ok(reports.serviceBreakdown.some((s) => s.serviceName === "Nebulization" && s.amount === 200));
  assert.ok(reports.serviceBreakdown.some((s) => s.serviceName === "Sugar Test" && s.amount === 100));
  assert.ok(reports.serviceBreakdown.some((s) => s.serviceName === "ECG" && s.amount === 200));

  // Period date ranges
  assert.deepStrictEqual(mod.getPeriodDateRange("today", "2026-12-23"), { fromDate: "2026-12-23", toDate: "2026-12-23" });
  assert.deepStrictEqual(mod.getPeriodDateRange("yesterday", "2026-12-23"), { fromDate: "2026-12-22", toDate: "2026-12-22" });
  assert.deepStrictEqual(mod.getPeriodDateRange("month", "2026-12-23"), { fromDate: "2026-12-01", toDate: "2026-12-23" });
  assert.deepStrictEqual(mod.getPeriodDateRange("year", "2026-12-23"), { fromDate: "2026-01-01", toDate: "2026-12-23" });
});

test("4. Settings Print Templates render both Billing/POS (numeric pack) and Reception OP invoices cleanly", async () => {
  const billingMod = await import("../src/lib/reception-billing.ts");
  const tplMod = await import("../src/lib/invoice-templates.ts");

  const basePrinter = {
    storeName: "Sai Medical Demo",
    storeAddress: "MG Road, Vijayawada",
    storePhone: "9876543210",
    gstin: "37ABCDE1234F1Z5",
    drugLicense: "DL-101, DL-102",
    footer: "Thank you!",
    paperSize: "A4_PORTRAIT",
    autoPrint: false,
    copies: 1,
  };

  // Billing / POS Sale with numeric pack on medicine
  const posSale = {
    id: "INV396603",
    date: "2026-12-23T09:00:00Z",
    customerName: "Ramesh",
    phone: "9876543210",
    doctor: "Dr. Suresh",
    payment: "Cash",
    items: [
      { id: "m1", name: "Dolo 650", batch: "B101", mrp: 30, unitMrp: 30, qty: 2, totalUnits: 2, gst: 12, discount: 0, total: 60 },
    ],
    sub: 60,
    disc: 0,
    gst: 6.43,
    grand: 60,
  };
  const medsWithNumericPack = [{ id: "m1", name: "Dolo 650", pack: 15, units: "Tab", company: "Micro", hsn: "3004", batch: "B101", expiry: "12/27" }];

  const posHtml = tplMod.buildInvoiceDocumentHTML({
    sale: posSale,
    printer: basePrinter,
    medicines: medsWithNumericPack,
    config: tplMod.applyTemplatePreset(tplMod.DEFAULT_INVOICE_CONFIG, "classic_professional"),
  });
  assert.ok(posHtml.includes("INV396603"));
  assert.ok(posHtml.includes("Dolo 650"));
  assert.ok(posHtml.includes("Ramesh"));

  // Reception OP Invoice via in-memory adapter across multiple Settings templates
  const adaptedOpSale = billingMod.buildReceptionSaleAdapter({
    invoice: {
      id: "inv-op-1",
      tenant_id: "T1",
      invoice_number: "OPINV-261223-0001",
      invoice_date: "2026-12-23",
      invoice_type: "combined",
      patient_id: "p1",
      visit_id: "v1",
      doctor_name: "Dr. Suresh",
      token_number: 12,
      op_fee: 300,
      services_total: 300,
      total_amount: 600,
      payment_mode: "Split",
      cash_amount: 300,
      online_amount: 300,
      paid_amount: 600,
      balance_amount: 0,
      payment_status: "Paid",
      created_at: "",
      updated_at: "",
    },
    items: [
      { id: "i1", tenant_id: "T1", invoice_id: "inv-op-1", item_type: "op_consultation", item_name: "OP Consultation", service_category: "op_consultation", unit_amount: 300, quantity: 1, line_total: 300, created_at: "" },
      { id: "i2", tenant_id: "T1", invoice_id: "inv-op-1", item_type: "additional_service", item_name: "Sugar Test", service_category: "sugar_test", unit_amount: 100, quantity: 1, line_total: 100, created_at: "" },
      { id: "i3", tenant_id: "T1", invoice_id: "inv-op-1", item_type: "additional_service", item_name: "ECG", service_category: "ecg", unit_amount: 200, quantity: 1, line_total: 200, created_at: "" },
    ],
    patient: { patient_name: "Ravi Kumar", uhid: "SA2627/000145", mobile_number: "9876543210" },
  });

  for (const tplId of ["classic_professional", "medical_dual_panel", "thermal_80mm"]) {
    const html = tplMod.buildInvoiceDocumentHTML({
      sale: adaptedOpSale,
      printer: basePrinter,
      medicines: [],
      config: tplMod.applyTemplatePreset(tplMod.DEFAULT_INVOICE_CONFIG, tplId),
    });
    assert.ok(html.includes("OPINV-261223-0001"), `Template ${tplId} must include invoice number`);
    assert.ok(html.includes("SA2627/000145"), `Template ${tplId} must include UHID`);
    assert.ok(html.includes("Token #12"), `Template ${tplId} must include Token #12`);
    assert.ok(html.includes("Sugar Test"), `Template ${tplId} must include Sugar Test`);
    assert.ok(html.includes("ECG"), `Template ${tplId} must include ECG`);
    assert.ok(html.includes(`data-template="${tplId}"`), `Template ${tplId} must apply selected templateId`);
  }
});

test("5. Dedicated Hospital OP Print Template uses Hospital Settings + Doctor Master dynamically with zero hardcoded hospital details", async () => {
  const opMod = await import("../src/components/reception/ReceptionOPPrintTemplate.tsx");
  const supMod = await import("../src/lib/reception-supabase.ts");

  const settings = supMod.createDefaultHospitalSettings("T1", "City Care Clinic");
  settings.tagline = "24x7 Care Unit";
  settings.address = "Main Road, Bengaluru";
  settings.phone_1 = "9900112233";
  settings.email = "care@cityclinic.in";
  settings.print_settings.header_alignment = "center";
  settings.print_settings.margin_mm = 12;

  const html = opMod.buildReceptionOPPrintHTML({
    settings,
    logoUrl: "https://example.com/logo.png",
    qrUrl: "https://example.com/qr.png",
    patient: {
      patient_name: "Gangamma",
      uhid: "CC2627/000023",
      age: 50,
      age_unit: "Years",
      gender: "Female",
      mobile_number: "9876543210",
    },
    visit: {
      token_number: 23,
      visit_date: "2026-12-19",
      op_type: "Registered",
      bp: "120/90",
    },
    doctor: {
      doctor_name: "Dr. Ananya Rao",
      qualification: "MBBS, MD",
      specialization: "General Physician",
      consultation_details: "KMC: 998877",
      mobile_number: "8877665544",
    },
  });

  assert.ok(html.includes("City Care Clinic"));
  assert.ok(html.includes("24x7 Care Unit"));
  assert.ok(html.includes("Main Road, Bengaluru"));
  assert.ok(html.includes("Dr. Ananya Rao"));
  assert.ok(html.includes("MBBS, MD"));
  assert.ok(html.includes("KMC: 998877"));
  assert.ok(html.includes("Gangamma"));
  assert.ok(html.includes("CC2627/000023"));
  assert.ok(html.includes("#23"));
  assert.ok(html.includes("120/90"));
  assert.ok(html.includes("Known Case of:"));
  assert.ok(html.includes("Thyroid Disorder"));
  assert.ok(html.includes("https://example.com/logo.png"));
  assert.ok(html.includes("https://example.com/qr.png"));
  assert.ok(!html.includes("SRI SAI"), "Must never hardcode reference hospital name");
  assert.ok(!html.includes("Srinivas J Gowda"), "Must never hardcode reference doctor name");
});
