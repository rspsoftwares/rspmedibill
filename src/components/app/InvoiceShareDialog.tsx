import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Loader2,
  MessageCircle,
  Printer,
  QrCode,
  RefreshCw,
  ShieldOff,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  buildWhatsAppShareMessage,
  createInvoiceShareLink,
  revokeSaleShareLinks,
} from "@/lib/invoice-share-supabase";
import {
  buildInvoiceDocumentHTML,
  computeInvoicePayableAmount,
  mergeInvoiceConfig,
} from "@/lib/invoice-templates";
import { openPrintHtml, printReceipt } from "@/lib/print";
import { buildUpiPaymentUri, isValidUpiId, renderQrSvg } from "@/lib/qr-svg";
import { parsePaymentAmounts } from "@/lib/payment-utils";
import type { Medicine } from "@/data/medicines";
import type { PrinterSettings, Sale } from "@/lib/store";

type InvoiceShareDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sale: Sale | null;
  printer: PrinterSettings;
  medicines: Medicine[];
  tenantId: string;
  heading?: string;
};

export function InvoiceShareDialog({
  open,
  onOpenChange,
  sale,
  printer,
  medicines,
  tenantId,
  heading,
}: InvoiceShareDialogProps) {
  const [shareUrl, setShareUrl] = useState<string>("");
  const [loadingLink, setLoadingLink] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [phoneInput, setPhoneInput] = useState("");
  const [showLivePreview, setShowLivePreview] = useState(false);

  const config = useMemo(
    () => mergeInvoiceConfig(printer.invoiceConfig, printer),
    [printer]
  );

  useEffect(() => {
    if (!open || !sale) return;
    setPhoneInput((sale.phone || "").replace(/\D/g, ""));
    setShowLivePreview(false);

    let active = true;
    setLoadingLink(true);
    createInvoiceShareLink({
      tenantId,
      sale,
      printer,
      config,
      medicines,
      expiresInDays: 30,
    })
      .then((res) => {
        if (!active) return;
        setShareUrl(res.shareUrl);
        if (!res.persistedRemote && res.error) {
          console.warn("[InvoiceShare] Share link persisted locally only:", res.error);
        }
      })
      .finally(() => {
        if (active) setLoadingLink(false);
      });

    return () => {
      active = false;
    };
  }, [open, sale?.id, tenantId]);

  const payableAmount = useMemo(
    () => (sale ? computeInvoicePayableAmount(sale) : 0),
    [sale]
  );

  const creditDue = useMemo(() => {
    if (!sale) return 0;
    return parsePaymentAmounts(sale.payment, sale.grand).credit;
  }, [sale]);

  const upiUri = useMemo(() => {
    if (!sale || !config.enablePaymentQr || !isValidUpiId(config.upiId) || payableAmount <= 0) {
      return null;
    }
    return buildUpiPaymentUri({
      upiId: config.upiId,
      payeeName: config.upiDisplayName?.trim() || printer.storeName,
      amount: payableAmount,
      invoiceNo: sale.id,
    });
  }, [sale, config, printer.storeName, payableAmount]);

  const paymentQrSvg = useMemo(() => {
    if (!upiUri) return null;
    try {
      return renderQrSvg(upiUri, { size: 120, label: "Scan & Pay UPI" });
    } catch {
      return null;
    }
  }, [upiUri]);

  const downloadQrSvg = useMemo(() => {
    if (!shareUrl) return null;
    try {
      return renderQrSvg(shareUrl, { size: 120, label: "Scan to Download Invoice" });
    } catch {
      return null;
    }
  }, [shareUrl]);

  const previewHtml = useMemo(() => {
    if (!showLivePreview || !sale) return "";
    return buildInvoiceDocumentHTML({
      sale,
      printer,
      medicines,
      config,
      downloadUrl: shareUrl || null,
    });
  }, [showLivePreview, sale, printer, medicines, config, shareUrl]);

  if (!sale) return null;

  const waMessage = buildWhatsAppShareMessage({
    shopName: printer.storeName,
    invoiceNo: sale.id,
    grandTotal: sale.grand,
    payableAmount: creditDue,
    isCredit: creditDue > 0,
    shareUrl: shareUrl || null,
    customerName: sale.customerName,
  });

  const handleCopy = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      toast.success("Secure invoice link copied");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Unable to copy link");
    }
  };

  const handleWhatsAppShare = () => {
    const cleanPhone = phoneInput.replace(/\D/g, "");
    const waPhone = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
    const base = waPhone ? `https://wa.me/${waPhone}` : `https://wa.me/`;
    window.open(`${base}?text=${encodeURIComponent(waMessage)}`, "_blank");
  };

  const handleRegenerate = async () => {
    setLoadingLink(true);
    try {
      const res = await createInvoiceShareLink({
        tenantId,
        sale,
        printer,
        config,
        medicines,
        expiresInDays: 30,
        forceNew: true,
      });
      setShareUrl(res.shareUrl);
      toast.success("New secure share link generated");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to regenerate link");
    } finally {
      setLoadingLink(false);
    }
  };

  const handleRevoke = async () => {
    setRevoking(true);
    try {
      await revokeSaleShareLinks(tenantId, sale.id);
      setShareUrl("");
      toast.success("Public share link revoked");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to revoke link");
    } finally {
      setRevoking(false);
    }
  };

  const handlePrint = (previewOnly = false) => {
    printReceipt(sale, printer, medicines, {
      config,
      downloadUrl: shareUrl || null,
      previewOnly,
      autoPrint: !previewOnly,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center justify-between gap-2 pr-6">
            <div>
              <DialogTitle className="flex items-center gap-2">
                {heading || `Invoice ${sale.id}`}
                <Badge variant="outline" className="font-mono text-xs">
                  ₹{Number(sale.grand || 0).toFixed(2)}
                </Badge>
              </DialogTitle>
              <DialogDescription>
                {sale.customerName || "Walk-in Customer"} · {new Date(sale.date).toLocaleString("en-IN")}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {/* Primary Action Strip */}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => handlePrint(false)} className="gap-1.5">
            <Printer className="h-4 w-4" /> Print Invoice
          </Button>
          <Button size="sm" variant="secondary" onClick={() => handlePrint(false)} className="gap-1.5">
            <Download className="h-4 w-4" /> Download PDF
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setShowLivePreview((v) => !v)}
            className="gap-1.5"
          >
            <Eye className="h-4 w-4" /> {showLivePreview ? "Hide Preview" : "Preview Template"}
          </Button>
          {shareUrl && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => window.open(shareUrl, "_blank")}
              className="gap-1.5"
            >
              <ExternalLink className="h-4 w-4" /> Open Public Bill
            </Button>
          )}
        </div>

        {showLivePreview && (
          <div className="border rounded-lg bg-slate-100 p-2 overflow-hidden">
            <iframe
              title={`Invoice Preview ${sale.id}`}
              srcDoc={previewHtml}
              className="w-full h-[380px] bg-white rounded border"
            />
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          {/* WhatsApp & Secure Link Controls */}
          <div className="space-y-3 border rounded-lg p-4 bg-muted/20">
            <div className="text-sm font-semibold flex items-center gap-2">
              <MessageCircle className="h-4 w-4 text-emerald-600" /> Share with Customer
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Customer WhatsApp Number</Label>
              <div className="flex gap-2">
                <Input
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  placeholder="10-digit mobile number"
                  className="h-8 text-sm"
                />
                <Button
                  size="sm"
                  onClick={handleWhatsAppShare}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white shrink-0 gap-1.5"
                >
                  <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Opens WhatsApp with shop name, invoice number, amount, and secure link (confirm before sending).
              </p>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Secure Customer Invoice Link</Label>
              <div className="flex gap-1.5">
                <Input
                  readOnly
                  value={loadingLink ? "Generating secure token..." : shareUrl || "Link revoked / inactive"}
                  className="h-8 text-xs font-mono"
                />
                <Button size="sm" variant="outline" onClick={handleCopy} disabled={!shareUrl || loadingLink}>
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                </Button>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={handleRegenerate}
                  disabled={loadingLink}
                  className="h-7 px-2 text-xs gap-1"
                >
                  {loadingLink ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                  {shareUrl ? "Regenerate Link" : "Create Link"}
                </Button>
                {shareUrl && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={handleRevoke}
                    disabled={revoking}
                    className="h-7 px-2 text-xs text-rose-600 hover:text-rose-700 gap-1"
                  >
                    <ShieldOff className="h-3 w-3" /> Revoke Link
                  </Button>
                )}
              </div>
            </div>
          </div>

          {/* QR Codes Card (Customer Download QR + Dynamic UPI Payment QR) */}
          <div className="border rounded-lg p-4 bg-muted/20 space-y-3">
            <div className="text-sm font-semibold flex items-center gap-2">
              <QrCode className="h-4 w-4 text-primary" /> Customer QR Codes
            </div>

            <div className="grid grid-cols-2 gap-3">
              {/* Customer Invoice Download QR */}
              <div className="border rounded-md p-2.5 bg-white text-center flex flex-col items-center justify-between">
                <div className="text-[11px] font-bold uppercase text-slate-700 mb-1.5">
                  {config.downloadQrLabel || "Scan to Download Invoice"}
                </div>
                {downloadQrSvg ? (
                  <div dangerouslySetInnerHTML={{ __html: downloadQrSvg }} />
                ) : (
                  <div className="h-[100px] flex items-center justify-center text-[11px] text-slate-400 px-2">
                    {loadingLink ? "Generating..." : "Link inactive"}
                  </div>
                )}
                <div className="text-[10px] text-slate-500 mt-1">Mobile Web + PDF</div>
              </div>

              {/* Dynamic UPI Payment QR */}
              <div className="border rounded-md p-2.5 bg-white text-center flex flex-col items-center justify-between">
                <div className="text-[11px] font-bold uppercase text-teal-700 mb-1.5">
                  {config.paymentQrLabel || "Scan & Pay"}
                </div>
                {paymentQrSvg ? (
                  <>
                    <div dangerouslySetInnerHTML={{ __html: paymentQrSvg }} />
                    <div className="text-[11px] font-bold text-slate-900 mt-1">
                      ₹{payableAmount.toFixed(2)}
                    </div>
                    <div className="text-[10px] text-slate-500 truncate max-w-full">
                      {config.upiId}
                    </div>
                  </>
                ) : (
                  <div className="h-[110px] flex items-center justify-center text-[11px] text-slate-400 px-2">
                    {!config.enablePaymentQr
                      ? "Payment QR disabled in Settings"
                      : payableAmount <= 0
                        ? "No payable due"
                        : "Set valid UPI ID in Settings → Invoice & Printing"}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function openPrintablePreview(
  sale: Sale,
  printer: PrinterSettings,
  medicines: Medicine[]
) {
  const config = mergeInvoiceConfig(printer.invoiceConfig, printer);
  const html = buildInvoiceDocumentHTML({
    sale,
    printer,
    medicines,
    config,
  });
  openPrintHtml(html, { showToolbar: true, autoPrint: false });
}
