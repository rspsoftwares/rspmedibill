import { useMemo, useState, type ChangeEvent } from "react";
import { toast } from "sonner";
import {
  Check,
  Columns2,
  Eye,
  FileText,
  ImagePlus,
  LayoutGrid,
  Palette,
  Printer,
  QrCode,
  RotateCcw,
  Save,
  Smartphone,
  Sparkles,
  Store,
  TestTube,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { saveTenantInvoiceSettings } from "@/lib/invoice-share-supabase";
import {
  applyTemplatePreset,
  buildInvoiceDocumentHTML,
  DEFAULT_INVOICE_CONFIG,
  mergeInvoiceConfig,
  SAMPLE_INVOICE_MEDICINES,
  SAMPLE_INVOICE_PREVIEW_DATA,
  TEMPLATE_GALLERY,
  type BorderStyleOption,
  type FontFamilyOption,
  type InvoicePaperSize,
  type InvoiceTemplateConfig,
  type InvoiceTemplateId,
  type InvoiceVisibleFields,
  type LogoPositionOption,
  type PanelDividerStyle,
  type PanelSplitRatio,
  type QrPositionOption,
  type QrSizeOption,
  type TemplatePreset,
} from "@/lib/invoice-templates";
import { printReceipt } from "@/lib/print";
import { isValidUpiId } from "@/lib/qr-svg";
import { actions, useStore, type PrinterSettings } from "@/lib/store";
import { getActiveTenant, useTenant } from "@/lib/tenant";

const VISIBLE_FIELD_LABELS: Array<{ key: keyof InvoiceVisibleFields; label: string }> = [
  { key: "showLogo", label: "Store Logo" },
  { key: "showGstin", label: "GSTIN Number" },
  { key: "showDrugLicense", label: "Drug License No." },
  { key: "showCustomerDetails", label: "Customer Name & Phone" },
  { key: "showDoctorName", label: "Prescribed By (Doctor)" },
  { key: "showManufacturer", label: "Manufacturer (MFR)" },
  { key: "showHsn", label: "HSN Code" },
  { key: "showBatch", label: "Batch Number" },
  { key: "showExpiry", label: "Expiry Date" },
  { key: "showPack", label: "Pack / Unit" },
  { key: "showMrp", label: "MRP Column" },
  { key: "showRate", label: "Rate Column" },
  { key: "showDiscount", label: "Discount Column" },
  { key: "showGstColumn", label: "GST % Column" },
  { key: "showGstAmt", label: "GST Amount Column" },
  { key: "showGstBreakup", label: "GST Summary Table (CGST/SGST)" },
  { key: "showAmountInWords", label: "Amount in Words" },
  { key: "showPaymentMode", label: "Payment Mode Details" },
  { key: "showRoundOff", label: "Round Off Line" },
  { key: "showAuthorisedSignatory", label: "Authorised Signatory" },
];

function TemplateMiniThumbnail({ preset, selected }: { preset: TemplatePreset; selected: boolean }) {
  const isThermal = preset.paperDisplay === "58mm" || preset.paperDisplay === "80mm";
  const isWideLandscape = preset.orientation === "Landscape" && !preset.isDualPanel;
  return (
    <div
      className={`w-full rounded border bg-white p-1.5 shadow-2xs transition-all ${
        selected ? "ring-2 ring-primary border-primary" : "border-slate-200"
      }`}
    >
      <div
        className={`mx-auto bg-white border rounded-xs overflow-hidden ${
          preset.isDualPanel
            ? "aspect-[1.41/1] w-full"
            : isWideLandscape
              ? "aspect-[1.41/1] w-24"
              : isThermal
                ? "aspect-[1/1.55] w-11 border-dashed"
                : "aspect-[1/1.28] w-16"
        }`}
        style={{ borderColor: preset.primaryColor }}
      >
        {preset.isDualPanel ? (
          <div className="h-full w-full grid grid-cols-12 gap-0.5 p-1">
            <div className="col-span-8 flex flex-col gap-0.5 pr-1 border-r-2 border-dotted border-slate-500">
              <div className="h-2 rounded-2xs" style={{ backgroundColor: preset.headerBg }} />
              <div className="h-1.5 rounded-2xs" style={{ backgroundColor: preset.tableHeaderBg }} />
              <div className="flex-1 space-y-0.5 pt-0.5">
                <div className="h-1 bg-slate-200 rounded-2xs" />
                <div className="h-1 bg-slate-100 rounded-2xs" />
                <div className="h-1 bg-slate-200 rounded-2xs" />
                <div className="h-1 bg-slate-100 rounded-2xs" />
              </div>
              <div className="h-1.5 w-1/2 ml-auto rounded-2xs" style={{ backgroundColor: preset.primaryColor }} />
            </div>
            <div className="col-span-4 flex flex-col items-center justify-between p-0.5 border border-slate-300 bg-white">
              <div className="w-full h-2 rounded-2xs bg-emerald-700" />
              <div className="w-full space-y-0.5">
                <div className="h-0.5 bg-slate-300" />
                <div className="h-0.5 bg-slate-200" />
                <div className="h-0.5 bg-slate-300" />
              </div>
              <div className="w-3.5 h-3.5 border border-slate-500 bg-white" />
            </div>
          </div>
        ) : (
          <div className="h-full w-full flex flex-col gap-1 p-1">
            <div
              className="h-2.5 rounded-2xs border-b"
              style={{ backgroundColor: preset.headerBg, borderColor: preset.primaryColor }}
            />
            <div className="h-1 w-2/3 bg-slate-200 rounded-2xs" />
            <div className="h-1.5 rounded-2xs" style={{ backgroundColor: preset.tableHeaderBg }} />
            <div className="flex-1 space-y-0.5">
              <div className="h-1 bg-slate-200 rounded-2xs" />
              <div className="h-1 bg-slate-100 rounded-2xs" />
              <div className="h-1 bg-slate-200 rounded-2xs" />
              <div className="h-1 bg-slate-100 rounded-2xs" />
            </div>
            <div className="flex justify-between items-end">
              <div className="w-2.5 h-2.5 border border-slate-400" />
              <div className="w-5 h-1.5 rounded-2xs" style={{ backgroundColor: preset.primaryColor }} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function InvoicePrintingSettings() {
  const printer = useStore((s) => s.printer);
  const fullPrinter: PrinterSettings = useMemo(() => ({ ...printer }), [printer]);
  const config = useMemo(
    () => mergeInvoiceConfig(printer.invoiceConfig, printer),
    [printer]
  );

  const [saving, setSaving] = useState(false);
  const [previewZoom, setPreviewZoom] = useState<"fit" | "full">("fit");
  const [previewWidth, setPreviewWidth] = useState<"desktop" | "mobile">("desktop");

  const updatePrinterFields = (patch: Partial<PrinterSettings>) => {
    actions.updatePrinter(patch);
  };

  const updateConfig = (patch: Partial<InvoiceTemplateConfig>) => {
    const nextConfig: InvoiceTemplateConfig = {
      ...config,
      ...patch,
      marginMm: patch.marginMm ? { ...config.marginMm, ...patch.marginMm } : config.marginMm,
      visibleFields: patch.visibleFields
        ? { ...config.visibleFields, ...patch.visibleFields }
        : config.visibleFields,
    };
    actions.updatePrinter({
      paperSize: nextConfig.paperSize,
      showLogo: nextConfig.visibleFields.showLogo,
      invoiceConfig: nextConfig,
    });
  };

  const handleSelectTemplate = (templateId: InvoiceTemplateId) => {
    const nextConfig = applyTemplatePreset(config, templateId);
    actions.updatePrinter({
      paperSize: nextConfig.paperSize,
      invoiceConfig: nextConfig,
    });
    const preset = TEMPLATE_GALLERY.find((t) => t.id === templateId);
    toast.success(`Selected "${preset?.name}" (${nextConfig.paperSize.replace("_", " ")})`);
  };

  const handleLogoUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1024 * 1024 * 2) {
      toast.error("Please select a logo image under 2 MB");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        const maxW = 240;
        const maxH = 120;
        const ratio = Math.min(maxW / img.width, maxH / img.height, 1);
        canvas.width = Math.max(1, Math.round(img.width * ratio));
        canvas.height = Math.max(1, Math.round(img.height * ratio));
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/png");
        updateConfig({
          logoDataUrl: dataUrl,
          visibleFields: { ...config.visibleFields, showLogo: true },
        });
        toast.success("Store logo updated");
      };
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  };

  const handleSaveSettings = async () => {
    setSaving(true);
    try {
      const tenantId = getActiveTenant().id;
      actions.updatePrinter({
        paperSize: config.paperSize,
        invoiceConfig: config,
      });
      if (tenantId) {
        const res = await saveTenantInvoiceSettings(tenantId, config);
        if (res.error) {
          toast.success("Saved locally (Supabase sync deferred until migration applied)");
          return;
        }
      }
      toast.success("Invoice template & printing settings saved");
    } finally {
      setSaving(false);
    }
  };

  const handleResetToDefault = () => {
    const resetConfig: InvoiceTemplateConfig = {
      ...DEFAULT_INVOICE_CONFIG,
      upiDisplayName: printer.storeName,
    };
    actions.updatePrinter({
      paperSize: resetConfig.paperSize,
      invoiceConfig: resetConfig,
    });
    toast.success("Invoice template settings reset to default");
  };

  const handleTestPrint = () => {
    printReceipt(SAMPLE_INVOICE_PREVIEW_DATA, fullPrinter, SAMPLE_INVOICE_MEDICINES, {
      config,
      downloadUrl: "https://rspmedibill.com/invoice/SAMPLE-PREVIEW-LINK",
      previewOnly: true,
    });
  };

  const livePreviewHtml = useMemo(() => {
    return buildInvoiceDocumentHTML({
      sale: SAMPLE_INVOICE_PREVIEW_DATA,
      printer,
      medicines: SAMPLE_INVOICE_MEDICINES,
      config,
      downloadUrl: config.enableDownloadQr
        ? "https://rspmedibill.com/invoice/SAMPLE-QR-TOKEN-PREVIEW"
        : null,
    });
  }, [printer, config]);

  const upiTrimmed = config.upiId.trim();
  const upiStatus =
    !upiTrimmed ? "empty" : isValidUpiId(upiTrimmed) ? "valid" : "invalid";
  const isLandscape = config.paperSize === "A4_LANDSCAPE" || config.paperSize === "A5_LANDSCAPE";

  const activePreset = TEMPLATE_GALLERY.find((t) => t.id === config.templateId) ?? TEMPLATE_GALLERY[0];
  const coreTemplates = TEMPLATE_GALLERY.filter((t) => t.category === "core");
  const extraTemplates = TEMPLATE_GALLERY.filter((t) => t.category === "additional");
  const activeTenant = useTenant();
  const activeTenantLabel = activeTenant?.name || activeTenant?.id || "Current Shop";

  return (
    <Card className="p-4 sm:p-5 space-y-5">
      {/* Section Header & D. Default Template Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-4">
        <div>
          <div className="flex items-center gap-2 font-semibold text-base">
            <FileText className="h-5 w-5 text-primary" />
            Printing Settings — Invoice Templates, Dual Panel &amp; QR Sharing
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            Active Default ({activeTenantLabel}): <strong>{activePreset.name}</strong> · {config.paperSize.replace("_", " ")} · Copies: {printer.copies}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={handleResetToDefault} className="gap-1.5">
            <RotateCcw className="h-3.5 w-3.5" /> Reset to Default
          </Button>
          <Button size="sm" variant="outline" onClick={handleTestPrint} className="gap-1.5">
            <TestTube className="h-3.5 w-3.5" /> Print Test Invoice
          </Button>
          <Button size="sm" onClick={handleSaveSettings} disabled={saving} className="gap-1.5">
            <Save className="h-3.5 w-3.5" /> {saving ? "Saving..." : "Save as Shop Default"}
          </Button>
        </div>
      </div>

      {/* Main Split: Left Configurator + Right Real-Time Live Preview */}
      <div className="grid gap-6 xl:grid-cols-12 items-start">
        {/* Left Configurator (7 cols on XL) */}
        <div className="xl:col-span-7 space-y-4">
          <Tabs defaultValue="gallery" className="w-full">
            <TabsList className="flex flex-wrap h-auto gap-1 bg-muted/60 p-1 justify-start">
              <TabsTrigger value="gallery" className="text-xs gap-1">
                <LayoutGrid className="h-3.5 w-3.5" /> A. Templates ({TEMPLATE_GALLERY.length})
              </TabsTrigger>
              <TabsTrigger value="layout" className="text-xs gap-1">
                <Columns2 className="h-3.5 w-3.5" /> Paper &amp; Dual Panel
              </TabsTrigger>
              <TabsTrigger value="shop" className="text-xs gap-1">
                <Store className="h-3.5 w-3.5" /> Shop &amp; Fields
              </TabsTrigger>
              <TabsTrigger value="style" className="text-xs gap-1">
                <Palette className="h-3.5 w-3.5" /> Colors &amp; Font
              </TabsTrigger>
              <TabsTrigger value="qr" className="text-xs gap-1">
                <QrCode className="h-3.5 w-3.5" /> QR Codes
              </TabsTrigger>
              <TabsTrigger value="footer" className="text-xs gap-1">
                <Printer className="h-3.5 w-3.5" /> Footer &amp; Default
              </TabsTrigger>
            </TabsList>

            {/* A. Invoice Template Selection (Core 6 + Additional Themes) */}
            <TabsContent value="gallery" className="pt-3 space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
                {coreTemplates.map((tpl) => {
                  const selected = config.templateId === tpl.id;
                  return (
                    <div
                      key={tpl.id}
                      className={`flex flex-col justify-between rounded-lg border p-2.5 transition-all ${
                        selected
                          ? "border-primary bg-primary/5 ring-1 ring-primary"
                          : "border-border bg-card hover:border-primary/40"
                      }`}
                    >
                      <div>
                        <TemplateMiniThumbnail preset={tpl} selected={selected} />
                        <div className="mt-2 flex items-start justify-between gap-1">
                          <div className="min-w-0">
                            <div className="text-xs font-semibold leading-tight flex items-center gap-1 flex-wrap">
                              {tpl.name}
                              {tpl.badge && (
                                <Badge className="h-4 px-1 text-[9px] bg-emerald-700 text-white">
                                  <Sparkles className="h-2.5 w-2.5 mr-0.5" />
                                  {tpl.badge}
                                </Badge>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-1 mt-1">
                              <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-4">
                                {tpl.paperDisplay}
                              </Badge>
                              <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4">
                                {tpl.orientation}
                              </Badge>
                            </div>
                          </div>
                        </div>
                        <p className="text-[10px] text-muted-foreground mt-1.5 line-clamp-2">
                          {tpl.description}
                        </p>
                      </div>

                      <Button
                        size="sm"
                        variant={selected ? "default" : "outline"}
                        onClick={() => handleSelectTemplate(tpl.id)}
                        className="w-full mt-2.5 h-7 text-xs gap-1"
                      >
                        {selected && <Check className="h-3 w-3" />}
                        {selected ? "Selected Template" : "Select Template"}
                      </Button>
                    </div>
                  );
                })}
              </div>

              <div className="space-y-2 pt-2 border-t">
                <div className="text-xs font-semibold text-muted-foreground">
                  Additional A4 Portrait Color Themes
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2 md:grid-cols-4">
                  {extraTemplates.map((tpl) => {
                    const selected = config.templateId === tpl.id;
                    return (
                      <div
                        key={tpl.id}
                        className={`flex flex-col justify-between rounded-lg border p-2 transition-all ${
                          selected
                            ? "border-primary bg-primary/5 ring-1 ring-primary"
                            : "border-border bg-card hover:border-primary/40"
                        }`}
                      >
                        <div>
                          <TemplateMiniThumbnail preset={tpl} selected={selected} />
                          <div className="mt-1.5 text-[11px] font-semibold leading-tight">{tpl.name}</div>
                          <div className="text-[10px] text-muted-foreground">
                            {tpl.paperDisplay} · {tpl.orientation}
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant={selected ? "default" : "outline"}
                          onClick={() => handleSelectTemplate(tpl.id)}
                          className="w-full mt-2 h-6 text-[11px]"
                        >
                          {selected ? "Selected" : "Select Template"}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </TabsContent>

            {/* 2. Paper Size & 3. Layout Settings */}
            <TabsContent value="layout" className="pt-3 space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs">Paper Size</Label>
                  <Select
                    value={config.paperSize}
                    onValueChange={(v) => updateConfig({ paperSize: v as InvoicePaperSize })}
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="A4_PORTRAIT">A4 Portrait (210 × 297 mm) — Default</SelectItem>
                      <SelectItem value="A4_LANDSCAPE">A4 Landscape (297 × 210 mm) — Dual Panel</SelectItem>
                      <SelectItem value="A5_PORTRAIT">A5 Portrait (148 × 210 mm)</SelectItem>
                      <SelectItem value="A5_LANDSCAPE">A5 Landscape (210 × 148 mm)</SelectItem>
                      <SelectItem value="80mm">80mm Thermal Receipt</SelectItem>
                      <SelectItem value="58mm">58mm Thermal Receipt</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Table Row Density</Label>
                  <Select
                    value={config.rowDensity}
                    onValueChange={(v) =>
                      updateConfig({ rowDensity: v as InvoiceTemplateConfig["rowDensity"] })
                    }
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="compact">Compact (more items per page)</SelectItem>
                      <SelectItem value="standard">Standard Balanced</SelectItem>
                      <SelectItem value="comfortable">Comfortable Spaced</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Dual Panel Specific Controls */}
              <div className="border rounded-lg p-3.5 bg-teal-50/40 dark:bg-teal-950/20 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold">Medical Dual Panel (A4 Landscape) Settings</div>
                    <div className="text-[11px] text-muted-foreground">
                      Shows Full Official GST Invoice on Left + Compact 58mm Duplicate Bill &amp; QRs on Right.
                    </div>
                  </div>
                  <Switch
                    checked={config.compactPanelEnabled}
                    onCheckedChange={(v) => updateConfig({ compactPanelEnabled: v })}
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Left / Right Panel Split Ratio</Label>
                    <Select
                      value={config.panelSplit}
                      onValueChange={(v) => updateConfig({ panelSplit: v as PanelSplitRatio })}
                    >
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="60_40">60% Full / 40% Compact</SelectItem>
                        <SelectItem value="65_35">65% Full / 35% Compact (Recommended)</SelectItem>
                        <SelectItem value="70_30">70% Full / 30% Compact</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">Panel Divider Line</Label>
                    <Select
                      value={config.panelDivider}
                      onValueChange={(v) => updateConfig({ panelDivider: v as PanelDividerStyle })}
                    >
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="dotted">Vertical Dotted Line (···)</SelectItem>
                        <SelectItem value="dashed">Dashed Tear Line (---)</SelectItem>
                        <SelectItem value="solid">Solid Line</SelectItem>
                        <SelectItem value="double">Double Rule</SelectItem>
                        <SelectItem value="none">No Divider</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>

              {/* Page Margins (mm) */}
              <div className="space-y-2">
                <Label className="text-xs">Page Margins (mm)</Label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(["top", "right", "bottom", "left"] as const).map((side) => (
                    <div key={side} className="space-y-1">
                      <Label className="text-[11px] capitalize text-muted-foreground">{side}</Label>
                      <Input
                        type="number"
                        min={2}
                        max={25}
                        value={config.marginMm[side]}
                        onChange={(e) =>
                          updateConfig({
                            marginMm: {
                              ...config.marginMm,
                              [side]: Math.max(2, Math.min(25, Number(e.target.value) || 8)),
                            },
                          })
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>
            </TabsContent>

            {/* 4. Shop Information & 5. Visible Fields */}
            <TabsContent value="shop" className="pt-3 space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs">Store Name</Label>
                  <Input
                    value={printer.storeName}
                    onChange={(e) => updatePrinterFields({ storeName: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Phone</Label>
                  <Input
                    value={printer.storePhone}
                    onChange={(e) => updatePrinterFields({ storePhone: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label className="text-xs">Store Address</Label>
                  <Input
                    value={printer.storeAddress}
                    onChange={(e) => updatePrinterFields({ storeAddress: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">GSTIN</Label>
                  <Input
                    value={printer.gstin}
                    onChange={(e) => updatePrinterFields({ gstin: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Drug License Number</Label>
                  <Input
                    value={printer.drugLicense}
                    onChange={(e) => updatePrinterFields({ drugLicense: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Invoice Title Heading</Label>
                  <Input
                    value={config.invoiceTitle}
                    onChange={(e) => updateConfig({ invoiceTitle: e.target.value })}
                    placeholder="TAX INVOICE"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Header Subtitle / Tagline</Label>
                  <Input
                    value={config.subHeaderTagline}
                    onChange={(e) => updateConfig({ subHeaderTagline: e.target.value })}
                    placeholder="Chemist & Druggist"
                  />
                </div>
              </div>

              {/* Logo Upload & Alignment */}
              <div className="border rounded-lg p-3 space-y-3 bg-muted/20">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold">Store Logo &amp; Alignment</div>
                  <div className="flex items-center gap-2">
                    <label className="cursor-pointer inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded border bg-background hover:bg-muted">
                      <ImagePlus className="h-3.5 w-3.5" /> Upload Logo
                      <input type="file" accept="image/*" className="hidden" onChange={handleLogoUpload} />
                    </label>
                    {config.logoDataUrl && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => updateConfig({ logoDataUrl: "" })}
                        className="h-7 px-2 text-xs text-rose-600 gap-1"
                      >
                        <Trash2 className="h-3 w-3" /> Remove
                      </Button>
                    )}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Logo Position</Label>
                    <Select
                      value={config.logoPosition}
                      onValueChange={(v) => updateConfig({ logoPosition: v as LogoPositionOption })}
                    >
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="left">Left of Store Name</SelectItem>
                        <SelectItem value="center">Above Centered Name</SelectItem>
                        <SelectItem value="right">Right of Store Name</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Store Name Alignment</Label>
                    <Select
                      value={config.storeNameAlignment}
                      onValueChange={(v) =>
                        updateConfig({ storeNameAlignment: v as LogoPositionOption })
                      }
                    >
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="left">Left Aligned</SelectItem>
                        <SelectItem value="center">Center Aligned</SelectItem>
                        <SelectItem value="right">Right Aligned</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>

              {/* 5. Visible Fields Checklist */}
              <div className="space-y-2">
                <Label className="text-xs font-semibold">Visible Invoice Columns &amp; Sections</Label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {VISIBLE_FIELD_LABELS.map(({ key, label }) => (
                    <label
                      key={key}
                      className="flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-xs bg-background cursor-pointer hover:bg-muted/30"
                    >
                      <span className="truncate">{label}</span>
                      <Switch
                        checked={config.visibleFields[key]}
                        onCheckedChange={(checked) =>
                          updateConfig({
                            visibleFields: { ...config.visibleFields, [key]: checked },
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
              </div>
            </TabsContent>

            {/* 6. Colors & Typography */}
            <TabsContent value="style" className="pt-3 space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    ["primaryColor", "Primary Accent Color"],
                    ["secondaryColor", "Secondary Color"],
                    ["headerBg", "Header Background"],
                    ["tableHeaderBg", "Table Header Background"],
                    ["tableHeaderText", "Table Header Text Color"],
                  ] as const
                ).map(([field, label]) => (
                  <div key={field} className="space-y-1.5">
                    <Label className="text-xs">{label}</Label>
                    <div className="flex gap-2 items-center">
                      <input
                        type="color"
                        value={config[field]}
                        onChange={(e) => updateConfig({ [field]: e.target.value })}
                        className="h-9 w-12 rounded border p-0.5 cursor-pointer bg-background"
                      />
                      <Input
                        value={config[field]}
                        onChange={(e) => updateConfig({ [field]: e.target.value })}
                        className="font-mono text-xs"
                      />
                    </div>
                  </div>
                ))}

                <div className="space-y-1.5">
                  <Label className="text-xs">Outer Border Style</Label>
                  <Select
                    value={config.borderStyle}
                    onValueChange={(v) => updateConfig({ borderStyle: v as BorderStyleOption })}
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="solid">Crisp Solid Frame</SelectItem>
                      <SelectItem value="subtle">Soft Hairline Frame</SelectItem>
                      <SelectItem value="double">Classic Double Border</SelectItem>
                      <SelectItem value="none">Borderless Minimal</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Font Family</Label>
                  <Select
                    value={config.fontFamily}
                    onValueChange={(v) => updateConfig({ fontFamily: v as FontFamilyOption })}
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="inter">Modern Sans (Inter / Segoe)</SelectItem>
                      <SelectItem value="system">System Clean Sans</SelectItem>
                      <SelectItem value="serif">Traditional Classic Serif</SelectItem>
                      <SelectItem value="mono">Receipt Monospace</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Base Font Size ({config.fontSizePx}px)</Label>
                  <Input
                    type="number"
                    min={9}
                    max={14}
                    step={0.5}
                    value={config.fontSizePx}
                    onChange={(e) =>
                      updateConfig({
                        fontSizePx: Math.max(9, Math.min(14, Number(e.target.value) || 11)),
                      })
                    }
                  />
                </div>
              </div>
            </TabsContent>

            {/* 7. Payment QR & 8. Invoice Download QR */}
            <TabsContent value="qr" className="pt-3 space-y-4">
              {/* Dynamic UPI Payment QR */}
              <div className="border rounded-lg p-3.5 space-y-3 bg-muted/20">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold flex items-center gap-1.5">
                      <Smartphone className="h-3.5 w-3.5 text-teal-600" /> Dynamic UPI Payment QR Code
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Encodes shop UPI ID, exact payable or outstanding amount &amp; invoice number (`upi://pay?...`). Never renders if UPI ID is empty or invalid.
                    </p>
                  </div>
                  <Switch
                    checked={config.enablePaymentQr}
                    onCheckedChange={(v) => updateConfig({ enablePaymentQr: v })}
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label className="text-xs flex items-center justify-between">
                      <span>Shop UPI ID</span>
                      {upiStatus === "valid" && (
                        <span className="text-[10px] font-semibold text-emerald-600">Valid UPI ID</span>
                      )}
                      {upiStatus === "invalid" && (
                        <span className="text-[10px] font-semibold text-rose-600">Invalid UPI format</span>
                      )}
                    </Label>
                    <Input
                      value={config.upiId}
                      onChange={(e) => updateConfig({ upiId: e.target.value })}
                      placeholder="e.g. kumarmedical@ybl"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">UPI Display Name (Payee)</Label>
                    <Input
                      value={config.upiDisplayName}
                      onChange={(e) => updateConfig({ upiDisplayName: e.target.value })}
                      placeholder={printer.storeName}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">QR Placement</Label>
                    <Select
                      value={config.paymentQrPosition}
                      onValueChange={(v) =>
                        updateConfig({ paymentQrPosition: v as QrPositionOption })
                      }
                    >
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="compact_panel">Compact Panel (Dual Panel Right)</SelectItem>
                        <SelectItem value="totals_side">Beside Totals Summary</SelectItem>
                        <SelectItem value="footer_left">Footer Left</SelectItem>
                        <SelectItem value="footer_right">Footer Right</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">QR Size &amp; Label</Label>
                    <div className="flex gap-2">
                      <Select
                        value={config.paymentQrSize}
                        onValueChange={(v) => updateConfig({ paymentQrSize: v as QrSizeOption })}
                      >
                        <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="sm">Small</SelectItem>
                          <SelectItem value="md">Medium</SelectItem>
                          <SelectItem value="lg">Large</SelectItem>
                        </SelectContent>
                      </Select>
                      <Input
                        value={config.paymentQrLabel}
                        onChange={(e) => updateConfig({ paymentQrLabel: e.target.value })}
                        placeholder="Scan & Pay"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Customer Invoice Download QR */}
              <div className="border rounded-lg p-3.5 space-y-3 bg-muted/20">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold flex items-center gap-1.5">
                      <QrCode className="h-3.5 w-3.5 text-primary" /> Customer Invoice Download QR
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Generates a unique cryptographically hashed share token (`/invoice/&lt;token&gt;`) so customers can view, print, or download their PDF bill anytime.
                    </p>
                  </div>
                  <Switch
                    checked={config.enableDownloadQr}
                    onCheckedChange={(v) => updateConfig({ enableDownloadQr: v })}
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs">QR Placement</Label>
                    <Select
                      value={config.downloadQrPosition}
                      onValueChange={(v) =>
                        updateConfig({ downloadQrPosition: v as QrPositionOption })
                      }
                    >
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="footer_right">Footer Right</SelectItem>
                        <SelectItem value="footer_left">Footer Left</SelectItem>
                        <SelectItem value="totals_side">Beside Totals Summary</SelectItem>
                        <SelectItem value="compact_panel">Compact Panel (Dual Right)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">QR Size</Label>
                    <Select
                      value={config.downloadQrSize}
                      onValueChange={(v) => updateConfig({ downloadQrSize: v as QrSizeOption })}
                    >
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="sm">Small</SelectItem>
                        <SelectItem value="md">Medium</SelectItem>
                        <SelectItem value="lg">Large</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">QR Caption</Label>
                    <Input
                      value={config.downloadQrLabel}
                      onChange={(e) => updateConfig({ downloadQrLabel: e.target.value })}
                      placeholder="Scan to Download Invoice"
                    />
                  </div>
                </div>
              </div>
            </TabsContent>

            {/* 9. Footer Settings & 10. Print Settings */}
            <TabsContent value="footer" className="pt-3 space-y-4">
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">Thank You Footer Note</Label>
                  <Input
                    value={config.thankYouMessage}
                    onChange={(e) => {
                      updateConfig({ thankYouMessage: e.target.value });
                      updatePrinterFields({ footer: e.target.value });
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Terms &amp; Conditions</Label>
                  <Textarea
                    rows={3}
                    value={config.termsText}
                    onChange={(e) => updateConfig({ termsText: e.target.value })}
                    className="text-xs"
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Authorised Signatory Caption</Label>
                    <Input
                      value={config.signatoryLabel}
                      onChange={(e) => updateConfig({ signatoryLabel: e.target.value })}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">Default Print Copies</Label>
                    <Input
                      type="number"
                      min={1}
                      max={5}
                      value={printer.copies}
                      onChange={(e) =>
                        updatePrinterFields({
                          copies: Math.max(1, Math.min(5, Number(e.target.value) || 1)),
                        })
                      }
                    />
                  </div>
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-2 pt-1">
                <label className="flex items-center justify-between rounded-lg border p-3 text-xs cursor-pointer">
                  <div>
                    <div className="font-semibold">Auto-Print After Save Bill</div>
                    <div className="text-muted-foreground text-[11px]">
                      Opens print dialog automatically on POS checkout
                    </div>
                  </div>
                  <Switch
                    checked={printer.autoPrint}
                    onCheckedChange={(v) => updatePrinterFields({ autoPrint: v })}
                  />
                </label>

                <label className="flex items-center justify-between rounded-lg border p-3 text-xs cursor-pointer">
                  <div>
                    <div className="font-semibold">Duplicate Copy Watermark</div>
                    <div className="text-muted-foreground text-[11px]">
                      Shows subtle DUPLICATE COPY stamp across bill
                    </div>
                  </div>
                  <Switch
                    checked={config.showDuplicateWatermark}
                    onCheckedChange={(v) => updateConfig({ showDuplicateWatermark: v })}
                  />
                </label>
              </div>
            </TabsContent>
          </Tabs>
        </div>

        {/* Right Real-Time Live Preview Panel (5 cols on XL) */}
        <div className="xl:col-span-5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-muted/50 px-3 py-2 rounded-lg border">
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <Eye className="h-4 w-4 text-primary" />
              Live Preview
              <Badge variant="outline" className="text-[10px]">
                {config.paperSize.replace("_", " ")}
              </Badge>
            </div>
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant={previewZoom === "fit" ? "secondary" : "ghost"}
                onClick={() => setPreviewZoom("fit")}
                className="h-6 px-2 text-[11px]"
              >
                Fit
              </Button>
              <Button
                size="sm"
                variant={previewZoom === "full" ? "secondary" : "ghost"}
                onClick={() => setPreviewZoom("full")}
                className="h-6 px-2 text-[11px]"
              >
                100%
              </Button>
              <Button
                size="sm"
                variant={previewWidth === "mobile" ? "secondary" : "ghost"}
                onClick={() => setPreviewWidth((w) => (w === "desktop" ? "mobile" : "desktop"))}
                className="h-6 px-2 text-[11px]"
                title="Toggle width"
              >
                {previewWidth === "desktop" ? "Narrow" : "Wide"}
              </Button>
            </div>
          </div>

          <div className="border rounded-lg bg-slate-200/70 p-2 overflow-auto max-h-[680px]">
            <div
              className="mx-auto bg-white shadow-md rounded overflow-hidden transition-all max-w-full"
              style={{
                width:
                  previewWidth === "mobile"
                    ? "min(360px, 100%)"
                    : config.paperSize === "80mm" || config.paperSize === "58mm"
                      ? "min(340px, 100%)"
                      : "100%",
              }}
            >
              <iframe
                title="Invoice Template Live Preview"
                srcDoc={livePreviewHtml}
                className="w-full border-0 bg-white block"
                style={{
                  height: isLandscape ? "500px" : "600px",
                  transform:
                    previewZoom === "fit" && isLandscape ? "scale(0.86)" : undefined,
                  transformOrigin: "top left",
                  width: previewZoom === "fit" && isLandscape ? "116%" : "100%",
                }}
              />
            </div>
          </div>

          <p className="text-[11px] text-muted-foreground text-center">
            Preview uses sample items only ({SAMPLE_INVOICE_PREVIEW_DATA.id}) — zero sales or payment records modified.
          </p>
        </div>
      </div>
    </Card>
  );
}
