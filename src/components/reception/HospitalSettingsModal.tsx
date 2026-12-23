import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Settings, Building2, Printer, Upload } from "lucide-react";
import {
  type ReceptionHospitalSettings,
  saveReceptionHospitalSettings,
  uploadReceptionAsset,
  getReceptionAssetSignedUrl,
} from "@/lib/reception-supabase";

interface HospitalSettingsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: ReceptionHospitalSettings;
  onSaved: (updated: ReceptionHospitalSettings) => void;
}

export function HospitalSettingsModal({
  open,
  onOpenChange,
  settings,
  onSaved,
}: HospitalSettingsModalProps) {
  const [tab, setTab] = useState<"details" | "print">("details");
  const [draft, setDraft] = useState<ReceptionHospitalSettings>(settings);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [qrPreview, setQrPreview] = useState<string | null>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingQr, setUploadingQr] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(settings);
    setTab("details");
    getReceptionAssetSignedUrl(settings.logo_path).then(setLogoPreview).catch(() => setLogoPreview(null));
    getReceptionAssetSignedUrl(settings.qr_code_path).then(setQrPreview).catch(() => setQrPreview(null));
  }, [open, settings]);

  const handleUpload = async (kind: "logo" | "qr", file?: File) => {
    if (!file) return;
    if (kind === "logo") setUploadingLogo(true);
    else setUploadingQr(true);

    try {
      const path = await uploadReceptionAsset(draft.tenant_id, kind, file);
      const signed = await getReceptionAssetSignedUrl(path);
      if (kind === "logo") {
        setDraft((prev) => ({ ...prev, logo_path: path }));
        setLogoPreview(signed);
      } else {
        setDraft((prev) => ({ ...prev, qr_code_path: path }));
        setQrPreview(signed);
      }
      toast.success(`${kind === "logo" ? "Hospital logo" : "QR code"} uploaded.`);
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      if (kind === "logo") setUploadingLogo(false);
      else setUploadingQr(false);
    }
  };

  const handleSave = async () => {
    if (!draft.hospital_name.trim()) {
      toast.error("Hospital / Clinic Name is required.");
      setTab("details");
      return;
    }
    setSaving(true);
    try {
      const saved = await saveReceptionHospitalSettings(draft);
      toast.success("Hospital settings saved.");
      onSaved(saved);
      onOpenChange(false);
    } catch (err: any) {
      toast.error(`Failed to save settings: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-bold text-[#0B2545]">
            <Settings className="h-5 w-5 text-blue-600" />
            Hospital Settings
          </DialogTitle>
          <DialogDescription className="text-xs">
            Configure hospital header details, logo, location QR code, and A4 OP form print preferences.
          </DialogDescription>
        </DialogHeader>

        {/* Tabs */}
        <div className="flex gap-2 border-b border-slate-200 pb-2">
          <button
            type="button"
            onClick={() => setTab("details")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              tab === "details"
                ? "bg-blue-50 text-blue-700 border border-blue-200"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <Building2 className="h-3.5 w-3.5" />
            Hospital Details
          </button>
          <button
            type="button"
            onClick={() => setTab("print")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              tab === "print"
                ? "bg-blue-50 text-blue-700 border border-blue-200"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <Printer className="h-3.5 w-3.5" />
            Print Setup
          </button>
        </div>

        {tab === "details" ? (
          <div className="space-y-3 text-xs py-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs font-semibold">Hospital / Clinic Name *</Label>
                <Input
                  value={draft.hospital_name}
                  onChange={(e) => setDraft({ ...draft, hospital_name: e.target.value })}
                  placeholder="e.g. A. R. Multi Speciality Hospital"
                  className="text-xs mt-1"
                />
              </div>
              <div>
                <Label className="text-xs font-semibold">Tagline / Unit Name</Label>
                <Input
                  value={draft.tagline}
                  onChange={(e) => setDraft({ ...draft, tagline: e.target.value })}
                  placeholder="e.g. (A Unit of RSP Health Care Pvt. Ltd.)"
                  className="text-xs mt-1"
                />
              </div>
            </div>

            <div>
              <Label className="text-xs font-semibold">Specialties</Label>
              <Input
                value={draft.specialties}
                onChange={(e) => setDraft({ ...draft, specialties: e.target.value })}
                placeholder="General Medicine | Orthopedic | Cardiology | Gynecology"
                className="text-xs mt-1"
              />
            </div>

            <div>
              <Label className="text-xs font-semibold">Address</Label>
              <Input
                value={draft.address}
                onChange={(e) => setDraft({ ...draft, address: e.target.value })}
                placeholder="Door No., Street, City, PIN Code"
                className="text-xs mt-1"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label className="text-xs font-semibold">Phone Number 1</Label>
                <Input
                  value={draft.phone_1}
                  onChange={(e) => setDraft({ ...draft, phone_1: e.target.value })}
                  placeholder="+91 83319 36380"
                  className="text-xs mt-1"
                />
              </div>
              <div>
                <Label className="text-xs font-semibold">Phone Number 2</Label>
                <Input
                  value={draft.phone_2}
                  onChange={(e) => setDraft({ ...draft, phone_2: e.target.value })}
                  placeholder="+91 94431 86981"
                  className="text-xs mt-1"
                />
              </div>
              <div>
                <Label className="text-xs font-semibold">Email</Label>
                <Input
                  type="email"
                  value={draft.email}
                  onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                  placeholder="arhospital@gmail.com"
                  className="text-xs mt-1"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2">
                <Label className="text-xs font-semibold">Hospital Logo (PNG / JPG / WEBP)</Label>
                <div className="flex items-center gap-3">
                  <div className="w-14 h-14 rounded border border-slate-200 bg-white flex items-center justify-center overflow-hidden">
                    {logoPreview ? (
                      <img src={logoPreview} alt="Logo" className="max-h-14 object-contain" />
                    ) : (
                      <span className="text-[10px] text-slate-400">No Logo</span>
                    )}
                  </div>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 cursor-pointer font-medium">
                    <Upload className="h-3.5 w-3.5" />
                    <span>{uploadingLogo ? "Uploading..." : "Upload Logo"}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      disabled={uploadingLogo}
                      onChange={(e) => handleUpload("logo", e.target.files?.[0])}
                    />
                  </label>
                </div>
              </div>

              <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2">
                <Label className="text-xs font-semibold">QR Code / Location QR</Label>
                <div className="flex items-center gap-3">
                  <div className="w-14 h-14 rounded border border-slate-200 bg-white flex items-center justify-center overflow-hidden">
                    {qrPreview ? (
                      <img src={qrPreview} alt="QR" className="max-h-14 object-contain" />
                    ) : (
                      <span className="text-[10px] text-slate-400">No QR</span>
                    )}
                  </div>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 cursor-pointer font-medium">
                    <Upload className="h-3.5 w-3.5" />
                    <span>{uploadingQr ? "Uploading..." : "Upload QR"}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      disabled={uploadingQr}
                      onChange={(e) => handleUpload("qr", e.target.files?.[0])}
                    />
                  </label>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3 text-xs py-1">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div>
                <span className="text-slate-400 block text-[10px]">Paper Size</span>
                <strong>A4 (210 × 297 mm)</strong>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">Orientation</span>
                <strong>Portrait</strong>
              </div>
              <div>
                <Label className="text-[10px] text-slate-500">Header Alignment</Label>
                <select
                  value={draft.print_settings.header_alignment || "left"}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      print_settings: {
                        ...draft.print_settings,
                        header_alignment: e.target.value as "left" | "center" | "right",
                      },
                    })
                  }
                  className="w-full h-7 px-2 border border-slate-200 rounded bg-white text-xs mt-0.5"
                >
                  <option value="left">Left</option>
                  <option value="center">Center</option>
                  <option value="right">Right</option>
                </select>
              </div>
              <div>
                <Label className="text-[10px] text-slate-500">Margins (mm)</Label>
                <Input
                  type="number"
                  min={5}
                  max={25}
                  value={draft.print_settings.margin_mm ?? 10}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      print_settings: {
                        ...draft.print_settings,
                        margin_mm: Math.max(5, Math.min(25, Number(e.target.value) || 10)),
                      },
                    })
                  }
                  className="h-7 text-xs mt-0.5 bg-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {(
                [
                  ["show_logo", "Show Hospital Logo"],
                  ["show_qr", "Show Location QR Code"],
                  ["show_doctor_details", "Show Doctor Details"],
                  ["show_clinical_fields", "Show Clinical Fields (Vitals & Known Case)"],
                  ["show_visiting_hours", "Show Visiting Hours"],
                  ["show_clinical_notes", "Show Clinical Notes"],
                  ["show_vitals", "Show Vitals Values"],
                  ["show_disclaimer", "Show Medicolegal Disclaimer"],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center gap-2 p-2 rounded-md border border-slate-200 cursor-pointer hover:bg-slate-50"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(draft.print_settings[key])}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        print_settings: { ...draft.print_settings, [key]: e.target.checked },
                      })
                    }
                  />
                  <span className="font-medium text-slate-700">{label}</span>
                </label>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
              <div>
                <Label className="text-xs font-semibold">Morning Hours</Label>
                <Input
                  value={draft.visiting_hours.morning}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      visiting_hours: { ...draft.visiting_hours, morning: e.target.value },
                    })
                  }
                  className="text-xs mt-1"
                />
              </div>
              <div>
                <Label className="text-xs font-semibold">Evening Hours</Label>
                <Input
                  value={draft.visiting_hours.evening}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      visiting_hours: { ...draft.visiting_hours, evening: e.target.value },
                    })
                  }
                  className="text-xs mt-1"
                />
              </div>
              <div>
                <Label className="text-xs font-semibold">Sunday Hours</Label>
                <Input
                  value={draft.visiting_hours.sunday}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      visiting_hours: { ...draft.visiting_hours, sunday: e.target.value },
                    })
                  }
                  className="text-xs mt-1"
                />
              </div>
            </div>

            <div>
              <Label className="text-xs font-semibold">Medicolegal Footer Disclaimer</Label>
              <Input
                value={draft.footer_text}
                onChange={(e) => setDraft({ ...draft, footer_text: e.target.value })}
                className="text-xs mt-1"
              />
            </div>
          </div>
        )}

        <DialogFooter className="gap-2">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button
            size="sm"
            className="bg-blue-600 hover:bg-blue-700 text-white"
            onClick={handleSave}
            disabled={saving}
          >
            {saving ? "Saving..." : "Save Settings"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
