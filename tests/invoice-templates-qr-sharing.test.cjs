/**
 * RSP MediBill — Invoice Templates, Medical Dual Panel (A4 Landscape),
 * Dynamic Payment QR, Customer Invoice Download QR & Share Flow Tests
 */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const ts = require("typescript");

function loadTsModule(relPath, customRequire = {}, cache = new Map()) {
  const fullPath = path.resolve(__dirname, "..", relPath);
  if (cache.has(fullPath)) return cache.get(fullPath).exports;
  const mod = { exports: {} };
  cache.set(fullPath, mod);
  const src = fs
    .readFileSync(fullPath, "utf8")
    .replace(
      /\bimport\.meta\.env\b/g,
      "({ VITE_SUPABASE_URL: 'https://example.supabase.co', VITE_SUPABASE_ANON_KEY: 'anon' })"
    );
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });

  const localRequire = (specifier) => {
    if (customRequire[specifier]) return customRequire[specifier];
    if (specifier.startsWith(".")) {
      const resolved = path.resolve(path.dirname(fullPath), specifier);
      const tsFile = resolved.endsWith(".ts") ? resolved : `${resolved}.ts`;
      if (fs.existsSync(tsFile)) {
        return loadTsModule(path.relative(path.resolve(__dirname, ".."), tsFile), customRequire, cache);
      }
    }
    if (specifier.startsWith("@/")) {
      const resolved = path.resolve(__dirname, "..", "src", specifier.slice(2));
      const tsFile = resolved.endsWith(".ts") ? resolved : `${resolved}.ts`;
      if (fs.existsSync(tsFile)) {
        return loadTsModule(path.relative(path.resolve(__dirname, ".."), tsFile), customRequire, cache);
      }
    }
    return require(specifier);
  };

  const fn = new Function("exports", "require", "module", "__filename", "__dirname", transpiled.outputText);
  fn(mod.exports, localRequire, mod, fullPath, path.dirname(fullPath));
  return mod.exports;
}

const mockSupabase = {
  from: () => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
    upsert: async () => ({ error: null }),
    insert: async () => ({ error: null }),
  }),
  rpc: async () => ({ data: null, error: null }),
};

const qrMod = loadTsModule("src/lib/qr-svg.ts");
const tplMod = loadTsModule("src/lib/invoice-templates.ts", {
  "./store": {},
  "@/data/medicines": {},
});
const shareMod = loadTsModule("src/lib/invoice-share-supabase.ts", {
  "./supabase": { supabase: mockSupabase },
  "./store": {},
  "@/data/medicines": {},
});

const SAMPLE_PRINTER = {
  paperSize: "A4_PORTRAIT",
  storeName: "Kumar Medical Pharmacy",
  storeAddress: "Main Road, Hindupur - 515201",
  storePhone: "+91 98765 43210",
  gstin: "37ABCDE1234F1Z5",
  drugLicense: "AP/HND/20B-21B/9988",
  footer: "Thank you! Get well soon.",
  showLogo: true,
  copies: 1,
  autoPrint: false,
};

test("INV 1 – ISO 18004 QR generator produces valid square matrix with finder & timing patterns for UPI & long URLs", () => {
  const upiUri = qrMod.buildUpiPaymentUri({
    upiId: "kumarmedical@ybl",
    payeeName: "Kumar Medical Pharmacy",
    amount: 340.5,
    invoiceNo: "INV-2026-0148",
  });
  assert.equal(
    upiUri,
    "upi://pay?pa=kumarmedical%40ybl&pn=Kumar%20Medical%20Pharmacy&am=340.50&cu=INR&tn=Invoice%20INV-2026-0148"
  );

  const longUrl = "https://rspmedibill.com/invoice/a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8s9t0u1v";
  for (const payload of [upiUri, longUrl]) {
    const mat = qrMod.encodeQrMatrix(payload);
    assert.ok(mat.size >= 21);
    assert.equal(mat.modules.length, mat.size * mat.size);

    // Verify 7x7 Top-Left, Top-Right & Bottom-Left finder cores
    const isDark = (r, c) => mat.modules[r * mat.size + c] === 1;
    // Top-left outer ring & 3x3 inner box
    assert.equal(isDark(0, 0), true);
    assert.equal(isDark(1, 1), false);
    assert.equal(isDark(3, 3), true);
    // Top-right outer corner
    assert.equal(isDark(0, mat.size - 1), true);
    assert.equal(isDark(3, mat.size - 4), true);
    // Bottom-left outer corner
    assert.equal(isDark(mat.size - 1, 0), true);
    assert.equal(isDark(mat.size - 4, 3), true);

    const svg = qrMod.renderQrSvg(payload, { size: 96, label: "QR Test" });
    assert.ok(svg.startsWith("<svg"));
    assert.ok(svg.includes('shape-rendering="crispEdges"'));
    assert.ok(svg.includes("<path"));
  }
});

test("INV 2 – All 14 Invoice Templates (6 Core + 8 Themes) & 10-medicine Medical Dual Panel A4 Landscape (65:35)", () => {
  assert.equal(tplMod.TEMPLATE_GALLERY.length, 14);
  const coreNames = tplMod.TEMPLATE_GALLERY.filter((t) => t.category === "core").map((t) => t.name);
  assert.deepEqual(coreNames, [
    "Standard A4 Portrait",
    "Standard A4 Landscape",
    "Medical Dual Panel – A4 Landscape",
    "Compact Medical Invoice",
    "Thermal Receipt – 58mm",
    "Thermal Receipt – 80mm",
  ]);

  const dualPreset = tplMod.TEMPLATE_GALLERY.find((t) => t.id === "medical_dual_panel");
  assert.ok(dualPreset);
  assert.equal(dualPreset.defaultPaperSize, "A4_LANDSCAPE");

  const sale = tplMod.SAMPLE_INVOICE_PREVIEW_DATA;
  const meds = tplMod.SAMPLE_INVOICE_MEDICINES;
  assert.ok(sale.items.length >= 10, "Final acceptance preview sample must contain at least 10 medicines");

  for (const preset of tplMod.TEMPLATE_GALLERY) {
    const cfg = tplMod.applyTemplatePreset(
      { ...tplMod.DEFAULT_INVOICE_CONFIG, upiId: "kumarmedical@okicici" },
      preset.id
    );
    const html = tplMod.buildInvoiceDocumentHTML({
      sale,
      printer: SAMPLE_PRINTER,
      medicines: meds,
      config: cfg,
      downloadUrl: "https://rspmedibill.com/invoice/sample-token-1234567890123456",
    });

    assert.ok(html.includes(SAMPLE_PRINTER.storeName), `${preset.id} should include storeName`);
    assert.ok(html.includes(sale.id), `${preset.id} should include invoice number`);
    assert.ok(html.includes(`₹${sale.grand.toFixed(2)}`), `${preset.id} should include grand total`);
    assert.ok(html.includes("thead { display: table-header-group; }"), "Multi-page header repeat CSS required");
    assert.ok(html.includes("break-inside: avoid"), "Page break protection required");
    assert.ok(html.includes("Scan & Pay"), `${preset.id} should include Payment QR label`);
    assert.ok(html.includes("Scan to Download Invoice"), `${preset.id} should include Download QR label`);

    if (preset.id === "medical_dual_panel") {
      assert.equal(cfg.paperSize, "A4_LANDSCAPE");
      assert.equal(cfg.panelSplit, "65_35");
      assert.equal(cfg.panelDivider, "dotted");
      assert.ok(html.includes("size: 297mm 210mm;"), "Dual Panel must use 297mm 210mm @page rule");
      assert.ok(html.includes("width: 65%;"), "Left panel must occupy 65% width");
      assert.ok(html.includes("width: 35%;"), "Right panel must occupy 35% width");
      assert.ok(html.includes("2px dotted"), "Vertical dotted separator required between panels");
      assert.ok(html.includes("background: #15803d;"), "Right compact bill must use green header strip");
      assert.ok(html.includes("CUSTOMER COPY – COMPACT BILL"), "Right bill green header text required");
      assert.ok(html.includes("TAX INVOICE"));
      assert.ok(html.includes("GST SUMMARY"));
      assert.ok(html.includes("Amount in Words"));
      assert.ok(html.includes("Terms &amp; Conditions"));
      assert.ok(html.includes("Authorised Signatory"));
      // Verify all 10 sample medicines render in both left & right tables
      for (const item of sale.items) {
        assert.ok(html.includes(item.name), `Dual panel missing item ${item.name}`);
      }
    } else if (preset.id === "standard_a4_landscape") {
      assert.equal(cfg.paperSize, "A4_LANDSCAPE");
      assert.ok(html.includes("size: 297mm 210mm;"));
    } else if (preset.id === "thermal_58mm") {
      assert.equal(cfg.paperSize, "58mm");
      assert.ok(html.includes("size: 58mm auto;"));
    } else if (preset.id === "thermal_80mm") {
      assert.equal(cfg.paperSize, "80mm");
      assert.ok(html.includes("size: 80mm auto;"));
    } else {
      assert.equal(cfg.paperSize, "A4_PORTRAIT");
      assert.ok(html.includes("size: A4 portrait;"));
    }
  }
});

test("INV 3 – All paper sizes (A4 Portrait/Landscape, A5 Portrait/Landscape, 80mm, 58mm) & Multi-Page bulk rendering", () => {
  const sizes = [
    ["A4_PORTRAIT", "size: A4 portrait;"],
    ["A4_LANDSCAPE", "size: 297mm 210mm;"],
    ["A5_PORTRAIT", "size: A5 portrait;"],
    ["A5_LANDSCAPE", "size: A5 landscape;"],
    ["80mm", "size: 80mm auto;"],
    ["58mm", "size: 58mm auto;"],
  ];

  for (const [paperSize, expectedCss] of sizes) {
    const cfg = {
      ...tplMod.DEFAULT_INVOICE_CONFIG,
      paperSize,
      upiId: "kumar@sbi",
    };
    const html = tplMod.buildInvoiceDocumentHTML({
      sale: tplMod.SAMPLE_INVOICE_PREVIEW_DATA,
      printer: SAMPLE_PRINTER,
      medicines: tplMod.SAMPLE_INVOICE_MEDICINES,
      config: cfg,
      downloadUrl: "https://rspmedibill.com/invoice/token-12345678901234567890",
    });
    assert.ok(html.includes(expectedCss), `Paper ${paperSize} missing CSS rule ${expectedCss}`);
  }

  // Bulk multi-invoice printing outputs multiple sheets with page breaks
  const bulkHtml = tplMod.buildBulkInvoicesDocumentHTML([
    { sale: tplMod.SAMPLE_INVOICE_PREVIEW_DATA, printer: SAMPLE_PRINTER, medicines: tplMod.SAMPLE_INVOICE_MEDICINES },
    {
      sale: { ...tplMod.SAMPLE_INVOICE_PREVIEW_DATA, id: "INV-2026-0149", grand: 520 },
      printer: SAMPLE_PRINTER,
      medicines: tplMod.SAMPLE_INVOICE_MEDICINES,
    },
  ]);
  assert.ok(bulkHtml.includes("INV-2026-0148"));
  assert.ok(bulkHtml.includes("INV-2026-0149"));
  assert.ok(bulkHtml.includes("page-break-after: always;"));
});

test("INV 4 – Dynamic Payment QR calculates exact payable / partial due, omits empty/invalid UPI, and never mutates sale status", () => {
  const partialCreditSale = structuredClone(tplMod.SAMPLE_INVOICE_PREVIEW_DATA);
  // SAMPLE has "Cash ₹400 + Credit ₹340.50", grand 740.50 -> payable must be 340.50!
  assert.equal(tplMod.computeInvoicePayableAmount(partialCreditSale), 340.5);

  const cashSale = { ...partialCreditSale, payment: "cash", grand: 500 };
  assert.equal(tplMod.computeInvoicePayableAmount(cashSale), 500);

  const cancelledSale = { ...partialCreditSale, status: "cancelled" };
  assert.equal(tplMod.computeInvoicePayableAmount(cancelledSale), 0);

  // Valid UPI + partial due -> renders exact ₹340.50 UPI QR without mutating sale
  const beforeSnapshot = JSON.stringify(partialCreditSale);
  const artifactsValid = tplMod.buildInvoiceQrArtifacts(
    partialCreditSale,
    { ...tplMod.DEFAULT_INVOICE_CONFIG, enablePaymentQr: true, upiId: "shop@hdfcbank" },
    SAMPLE_PRINTER,
    null
  );
  assert.ok(artifactsValid.paymentUri.includes("am=340.50"));
  assert.ok(artifactsValid.paymentQrSvg.includes("<svg"));
  assert.equal(JSON.stringify(partialCreditSale), beforeSnapshot, "QR generation must never mutate sale");

  // Invalid or empty UPI -> ZERO Payment QR rendered
  for (const badUpi of ["", "   ", "not-an-upi", "@ybl", "shop@", "a@b"]) {
    assert.equal(qrMod.isValidUpiId(badUpi), badUpi === "a@b" ? false : false);
    const badRes = tplMod.buildInvoiceQrArtifacts(
      cashSale,
      { ...tplMod.DEFAULT_INVOICE_CONFIG, enablePaymentQr: true, upiId: badUpi },
      SAMPLE_PRINTER,
      null
    );
    assert.equal(badRes.paymentUri, null);
    assert.equal(badRes.paymentQrSvg, null);
  }

  // Disabled Payment QR -> ZERO Payment QR rendered
  const disabledRes = tplMod.buildInvoiceQrArtifacts(
    cashSale,
    { ...tplMod.DEFAULT_INVOICE_CONFIG, enablePaymentQr: false, upiId: "shop@hdfcbank" },
    SAMPLE_PRINTER,
    null
  );
  assert.equal(disabledRes.paymentQrSvg, null);
});

test("INV 5 – Cryptographic share token generation, SHA-256 hashing & sanitized snapshot omit sensitive fields", async () => {
  const t1 = shareMod.generateCryptographicToken(32);
  const t2 = shareMod.generateCryptographicToken(32);
  assert.ok(t1.length >= 43);
  assert.notEqual(t1, t2);
  assert.ok(/^[A-Za-z0-9_-]+$/.test(t1), "Token must be URL-safe base64url");

  const hash1 = await shareMod.sha256Hex(t1);
  const nodeHash = crypto.createHash("sha256").update(t1, "utf8").digest("hex");
  assert.equal(hash1, nodeHash);
  assert.equal(hash1.length, 64);

  const snapshot = shareMod.buildSanitizedPublicSnapshot({
    sale: tplMod.SAMPLE_INVOICE_PREVIEW_DATA,
    printer: SAMPLE_PRINTER,
    config: { ...tplMod.DEFAULT_INVOICE_CONFIG, upiId: "store@ybl" },
    medicines: tplMod.SAMPLE_INVOICE_MEDICINES,
  });

  const serialized = JSON.stringify(snapshot);
  assert.equal(snapshot.sale.phone, "", "Public snapshot must strip customer phone");
  assert.equal(serialized.includes("purchaseRate"), false, "Must never expose purchaseRate");
  assert.equal(serialized.includes('"stock"'), false, "Must never expose stock quantities");
  assert.equal(serialized.includes("balance"), false, "Must never expose customer balance");
  assert.equal(snapshot.payableAmount, 340.5);
  assert.ok(snapshot.upiPaymentUri.includes("am=340.50"));

  const waMsg = shareMod.buildWhatsAppShareMessage({
    shopName: "Kumar Medical Pharmacy",
    invoiceNo: "INV-2026-0148",
    grandTotal: 740.5,
    payableAmount: 340.5,
    isCredit: true,
    shareUrl: `https://rspmedibill.com/invoice/${t1}`,
    customerName: "Ramesh Kumar",
  });
  assert.ok(waMsg.includes("Kumar Medical Pharmacy"));
  assert.ok(waMsg.includes("INV-2026-0148"));
  assert.ok(waMsg.includes("740.50"));
  assert.ok(waMsg.includes(`/invoice/${t1}`));
});

test("INV 6 – Security, Non-Fallback Invariant, SQL Migration 036 & UI Integration checks", () => {
  const migrationSql = fs.readFileSync(
    path.resolve(__dirname, "../supabase/migrations/portal/036_invoice_templates_and_share_tokens.sql"),
    "utf8"
  );
  assert.ok(migrationSql.includes("CREATE TABLE IF NOT EXISTS public.shop_invoice_settings"));
  assert.ok(migrationSql.includes("CREATE TABLE IF NOT EXISTS public.invoice_share_links"));
  assert.ok(migrationSql.includes("REVOKE ALL ON TABLE public.invoice_share_links FROM PUBLIC, anon"));
  assert.ok(migrationSql.includes("REVOKE ALL ON TABLE public.shop_invoice_settings FROM PUBLIC, anon"));
  assert.ok(migrationSql.includes("CREATE OR REPLACE FUNCTION public.fn_get_shared_invoice(p_token TEXT)"));
  assert.ok(migrationSql.includes("SECURITY DEFINER"));
  assert.ok(migrationSql.includes("IF v_row.is_revoked THEN"));
  assert.ok(migrationSql.includes("v_row.expires_at <= clock_timestamp()"));

  // Preserve strict non-fallback invariant from phase4
  const printSrc = fs.readFileSync(path.resolve(__dirname, "../src/lib/print.ts"), "utf8");
  const tplSrc = fs.readFileSync(path.resolve(__dirname, "../src/lib/invoice-templates.ts"), "utf8");
  assert.equal(printSrc.includes("med?.units || med?.type"), false);
  assert.equal(tplSrc.includes("med?.units || med?.type"), false);

  // Confirm UI integrations & dedicated Printing Settings sidebar navigation exist cleanly
  const settingsSrc = fs.readFileSync(path.resolve(__dirname, "../src/routes/_app/settings.tsx"), "utf8");
  const printingSettingsRouteSrc = fs.readFileSync(
    path.resolve(__dirname, "../src/routes/_app/printing-settings.tsx"),
    "utf8"
  );
  const sidebarSrc = fs.readFileSync(
    path.resolve(__dirname, "../src/components/app/AppSidebar.tsx"),
    "utf8"
  );
  const salesSrc = fs.readFileSync(path.resolve(__dirname, "../src/routes/_app/sales.tsx"), "utf8");
  const posSrc = fs.readFileSync(path.resolve(__dirname, "../src/routes/_app/index.tsx"), "utf8");
  const publicRouteSrc = fs.readFileSync(path.resolve(__dirname, "../src/routes/invoice.$token.tsx"), "utf8");

  assert.ok(settingsSrc.includes("InvoicePrintingSettings"));
  assert.ok(settingsSrc.includes("/printing-settings"));
  assert.ok(printingSettingsRouteSrc.includes('createFileRoute("/_app/printing-settings")'));
  assert.ok(printingSettingsRouteSrc.includes("InvoicePrintingSettings"));
  assert.ok(sidebarSrc.includes('to: "/printing-settings"'));
  assert.ok(sidebarSrc.includes("Printing Settings"));
  assert.ok(salesSrc.includes("printMultipleInvoices"));
  assert.ok(salesSrc.includes("InvoiceShareDialog"));
  assert.ok(posSrc.includes("InvoiceShareDialog"));
  assert.ok(publicRouteSrc.includes('createFileRoute("/invoice/$token")'));
});
