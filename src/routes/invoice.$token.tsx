import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileWarning,
  Loader2,
  Printer,
  Share2,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  fetchSharedInvoiceByToken,
  type PublicInvoiceSnapshot,
  type SharedInvoiceFetchResult,
} from "@/lib/invoice-share-supabase";
import {
  amountInWords,
  buildGSTBreakup,
  buildInvoiceDocumentHTML,
} from "@/lib/invoice-templates";
import { openPrintHtml } from "@/lib/print";
import { renderQrSvg } from "@/lib/qr-svg";
import type { Medicine } from "@/data/medicines";
import type { PrinterSettings } from "@/lib/store";

export const Route = createFileRoute("/invoice/$token")({
  component: PublicInvoicePage,
});

function snapshotToPrinterAndMedicines(snapshot: PublicInvoiceSnapshot): {
  printer: PrinterSettings;
  medicines: Medicine[];
} {
  const printer: PrinterSettings = {
    paperSize: snapshot.invoiceConfig.paperSize,
    storeName: snapshot.store.storeName,
    storeAddress: snapshot.store.storeAddress,
    storePhone: snapshot.store.storePhone,
    gstin: snapshot.store.gstin,
    drugLicense: snapshot.store.drugLicense,
    footer: snapshot.store.footer,
    showLogo: snapshot.store.showLogo,
    copies: 1,
    autoPrint: false,
    invoiceConfig: snapshot.invoiceConfig,
  };
  const medicines: Medicine[] = snapshot.medicineMeta.map((m) => ({
    id: m.medId,
    name: m.name,
    company: m.company || "",
    salt: "",
    category: "",
    type: "",
    units: m.units || "",
    pack: m.pack || "",
    rack: "",
    hsn: m.hsn || "",
    gst: 0,
    barcode: "",
    batch: "",
    expiry: m.expiry || "",
    mrp: 0,
    rate: 0,
    purchaseRate: 0,
    stock: 0,
    minStock: 0,
  }));
  return { printer, medicines };
}

function PublicInvoicePage() {
  const { token } = Route.useParams();
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<SharedInvoiceFetchResult | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchSharedInvoiceByToken(token).then((res) => {
      if (!active) return;
      setResult(res);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [token]);

  const upiQrSvg = useMemo(() => {
    if (!result || !result.valid || !result.invoice.upiPaymentUri) return null;
    try {
      return renderQrSvg(result.invoice.upiPaymentUri, {
        size: 132,
        label: "Scan & Pay UPI",
      });
    } catch {
      return null;
    }
  }, [result]);

  const handlePrintOrPdf = () => {
    if (!result || !result.valid) return;
    const { printer, medicines } = snapshotToPrinterAndMedicines(result.invoice);
    const html = buildInvoiceDocumentHTML(
      {
        sale: result.invoice.sale,
        printer,
        medicines,
        config: result.invoice.invoiceConfig,
        downloadUrl: null,
      },
      { autoPrintScript: true }
    );
    openPrintHtml(html, {
      width: 960,
      height: 760,
      showToolbar: true,
      autoPrint: true,
    });
  };

  const handleShare = async () => {
    const url = typeof window !== "undefined" ? window.location.href : "";
    if (!url) return;
    if (typeof navigator !== "undefined" && navigator.share && result?.valid) {
      try {
        await navigator.share({
          title: `Invoice ${result.invoice.sale.id} — ${result.invoice.store.storeName}`,
          text: `Invoice ${result.invoice.sale.id} for ₹${result.invoice.sale.grand.toFixed(2)}`,
          url,
        });
        return;
      } catch {
        // Fall through to copy
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard deny
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <Card className="p-8 max-w-md w-full text-center space-y-3">
          <Loader2 className="h-8 w-8 animate-spin text-teal-600 mx-auto" />
          <div className="text-sm font-medium text-slate-700">Verifying secure invoice link…</div>
        </Card>
      </div>
    );
  }

  if (!result || !result.valid) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <Card className="p-7 max-w-md w-full text-center space-y-3 border-red-200">
          <div className="h-12 w-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
            <FileWarning className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-bold text-slate-900">Invoice Link Unavailable</h1>
          <p className="text-sm text-slate-600">
            {result?.message || "This invoice link may have expired, been revoked, or does not exist."}
          </p>
          <p className="text-xs text-slate-400">
            Please contact the pharmacy to request a fresh invoice share link.
          </p>
        </Card>
      </div>
    );
  }

  const { invoice, expiresAt } = result;
  const { sale, store, invoiceConfig, payableAmount, upiPaymentUri } = invoice;
  const gstBreakup = buildGSTBreakup(sale);
  const dateObj = new Date(sale.date);
  const formattedDate = isNaN(dateObj.getTime())
    ? sale.date
    : `${dateObj.toLocaleDateString("en-IN")} · ${dateObj.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`;

  return (
    <div className="min-h-screen bg-slate-100 pb-12">
      {/* Top Action Bar */}
      <div className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200 px-4 py-3 no-print">
        <div className="max-w-3xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="h-5 w-5 text-teal-600 shrink-0" />
            <div className="truncate">
              <div className="text-sm font-bold text-slate-900 truncate">{store.storeName}</div>
              <div className="text-xs text-slate-500">Invoice #{sale.id}</div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={handleShare} className="gap-1.5">
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Share2 className="h-3.5 w-3.5" />}
              {copied ? "Copied" : "Share"}
            </Button>
            <Button size="sm" variant="outline" onClick={handlePrintOrPdf} className="gap-1.5">
              <Printer className="h-3.5 w-3.5" /> Print
            </Button>
            <Button
              size="sm"
              onClick={handlePrintOrPdf}
              className="gap-1.5 text-white"
              style={{ backgroundColor: invoiceConfig.primaryColor || "#0f766e" }}
            >
              <Download className="h-3.5 w-3.5" /> Download PDF
            </Button>
          </div>
        </div>
      </div>

      {/* Responsive Digital Invoice Card */}
      <div className="max-w-3xl mx-auto px-3 sm:px-4 pt-5 space-y-4">
        <Card
          className="overflow-hidden border shadow-sm bg-white"
          style={{ borderTopWidth: "4px", borderTopColor: invoiceConfig.primaryColor || "#0f766e" }}
        >
          {/* Store Header */}
          <div
            className="p-4 sm:p-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-start justify-between gap-4"
            style={{ backgroundColor: invoiceConfig.headerBg || "#f0fdfa" }}
          >
            <div className="space-y-1">
              {invoiceConfig.visibleFields?.showLogo && invoiceConfig.logoDataUrl && (
                <img
                  src={invoiceConfig.logoDataUrl}
                  alt={store.storeName}
                  className="h-10 w-auto object-contain mb-2"
                />
              )}
              <h1
                className="text-xl font-extrabold tracking-tight"
                style={{ color: invoiceConfig.primaryColor || "#0f766e" }}
              >
                {store.storeName}
              </h1>
              <p className="text-xs sm:text-sm text-slate-600">{store.storeAddress}</p>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600 pt-0.5">
                <span>Ph: {store.storePhone}</span>
                {store.gstin && <span>GSTIN: <strong>{store.gstin}</strong></span>}
                {store.drugLicense && <span>DL: <strong>{store.drugLicense}</strong></span>}
              </div>
            </div>

            <div className="sm:text-right space-y-1 shrink-0">
              <Badge
                className="text-xs font-bold uppercase tracking-wider text-white"
                style={{ backgroundColor: invoiceConfig.primaryColor || "#0f766e" }}
              >
                {invoiceConfig.invoiceTitle || "TAX INVOICE"}
              </Badge>
              <div className="text-sm font-bold text-slate-900 pt-1">#{sale.id}</div>
              <div className="text-xs text-slate-500">{formattedDate}</div>
            </div>
          </div>

          {/* Customer Info */}
          <div className="px-4 sm:px-6 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap justify-between gap-2 text-xs sm:text-sm">
            <div>
              <span className="text-slate-500">Customer:</span>{" "}
              <strong className="text-slate-900">{sale.customerName || "Walk-in Customer"}</strong>
            </div>
            {sale.doctor && (
              <div>
                <span className="text-slate-500">Prescribed By:</span>{" "}
                <strong className="text-slate-900">{sale.doctor}</strong>
              </div>
            )}
          </div>

          {/* Items Table (horizontal scroll safe on narrow phones) */}
          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm border-collapse">
              <thead>
                <tr
                  style={{
                    backgroundColor: invoiceConfig.tableHeaderBg || "#0f766e",
                    color: invoiceConfig.tableHeaderText || "#ffffff",
                  }}
                >
                  <th className="py-2.5 px-3 text-left font-semibold">#</th>
                  <th className="py-2.5 px-3 text-left font-semibold">Medicine</th>
                  <th className="py-2.5 px-3 text-center font-semibold">Batch</th>
                  <th className="py-2.5 px-3 text-center font-semibold">Qty</th>
                  <th className="py-2.5 px-3 text-right font-semibold">MRP</th>
                  <th className="py-2.5 px-3 text-right font-semibold">GST%</th>
                  <th className="py-2.5 px-3 text-right font-semibold">Amount</th>
                </tr>
              </thead>
              <tbody>
                {sale.items.map((item, idx) => (
                  <tr key={`${item.id}-${idx}`} className="border-b border-slate-100 even:bg-slate-50/50">
                    <td className="py-2.5 px-3 text-slate-500">{idx + 1}</td>
                    <td className="py-2.5 px-3 font-medium text-slate-900">{item.name}</td>
                    <td className="py-2.5 px-3 text-center text-slate-600">{item.batch || "—"}</td>
                    <td className="py-2.5 px-3 text-center font-semibold">{item.qty}</td>
                    <td className="py-2.5 px-3 text-right text-slate-600">₹{Number(item.mrp || 0).toFixed(2)}</td>
                    <td className="py-2.5 px-3 text-right text-slate-600">{Number(item.gst || 0)}%</td>
                    <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                      ₹{Number(item.total || 0).toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Summary & Payment QR */}
          <div className="p-4 sm:p-6 grid gap-5 sm:grid-cols-2 items-start border-t border-slate-200">
            <div className="space-y-3 text-xs">
              {gstBreakup.length > 0 && (
                <div className="border border-slate-200 rounded-md overflow-hidden">
                  <div className="bg-slate-50 px-3 py-1.5 font-semibold text-slate-700 border-b border-slate-200">
                    GST Summary
                  </div>
                  <div className="divide-y divide-slate-100">
                    {gstBreakup.map((g) => (
                      <div key={g.rate} className="px-3 py-1.5 flex justify-between text-slate-600">
                        <span>GST {g.rate}%</span>
                        <span>Taxable ₹{g.taxable.toFixed(2)} · Tax ₹{g.totalGst.toFixed(2)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="text-slate-600 leading-relaxed">
                <strong className="text-slate-800">In Words:</strong> {amountInWords(sale.grand)}
              </div>
              <div className="text-slate-600">
                <strong className="text-slate-800">Payment Mode:</strong> {sale.payment}
              </div>
            </div>

            <div className="space-y-3">
              <div className="border border-slate-200 rounded-lg overflow-hidden text-sm">
                <div className="flex justify-between px-3.5 py-2 border-b border-slate-100 text-slate-600">
                  <span>Subtotal</span>
                  <span>₹{Number(sale.sub || 0).toFixed(2)}</span>
                </div>
                {Number(sale.disc || 0) > 0 && (
                  <div className="flex justify-between px-3.5 py-2 border-b border-slate-100 text-rose-600">
                    <span>Discount</span>
                    <span>-₹{Number(sale.disc).toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between px-3.5 py-2 border-b border-slate-100 text-slate-600">
                  <span>GST</span>
                  <span>₹{Number(sale.gst || 0).toFixed(2)}</span>
                </div>
                <div
                  className="flex justify-between px-3.5 py-2.5 text-base font-extrabold"
                  style={{
                    backgroundColor: invoiceConfig.headerBg || "#f0fdfa",
                    color: invoiceConfig.primaryColor || "#0f766e",
                  }}
                >
                  <span>Grand Total</span>
                  <span>₹{Number(sale.grand || 0).toFixed(2)}</span>
                </div>
              </div>

              {upiPaymentUri && payableAmount > 0 && upiQrSvg && (
                <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50 flex items-center gap-3.5">
                  <div
                    className="bg-white p-1.5 rounded border border-slate-200 shrink-0"
                    dangerouslySetInnerHTML={{ __html: upiQrSvg }}
                  />
                  <div className="min-w-0 space-y-1.5">
                    <div className="text-xs font-bold uppercase tracking-wide text-teal-700">
                      {invoiceConfig.paymentQrLabel || "Scan & Pay"}
                    </div>
                    <div className="text-sm font-extrabold text-slate-900">
                      ₹{payableAmount.toFixed(2)}
                    </div>
                    <div className="text-[11px] text-slate-500 break-all">
                      {invoiceConfig.upiId}
                    </div>
                    <a
                      href={upiPaymentUri}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 px-3 py-1.5 rounded-md transition-colors"
                    >
                      <Smartphone className="h-3.5 w-3.5" /> Pay in UPI App
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Terms & Thank You */}
          <div className="px-4 sm:px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500">
            <div>
              {invoiceConfig.thankYouMessage || store.footer || "Thank you! Get well soon."}
            </div>
            <div className="flex items-center gap-1 text-[11px]">
              <Copy className="h-3 w-3" /> Verified Digital Invoice
              {expiresAt ? ` · Valid till ${new Date(expiresAt).toLocaleDateString("en-IN")}` : ""}
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
