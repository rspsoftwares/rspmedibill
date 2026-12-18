/**
 * Supabase + Secure Token Client Helpers for Invoice Templates & Customer Sharing
 *
 * Security notes:
 * - Generates 256-bit cryptographically random tokens in browser/Node via crypto.getRandomValues.
 * - Persists ONLY the SHA-256 hex hash in `invoice_share_links.token_hash` (raw token stays in URL).
 * - Public verification calls anon-safe RPC `fn_get_shared_invoice(p_token)` and never uses `service_role`.
 * - Snapshot excludes cost/purchase price, margins, customer ledger balance, and internal user UUIDs.
 */

import type { Medicine } from "@/data/medicines";
import type { PrinterSettings, Sale } from "./store";
import {
  computeInvoicePayableAmount,
  mergeInvoiceConfig,
  type InvoiceTemplateConfig,
} from "./invoice-templates";
import { buildUpiPaymentUri, isValidUpiId } from "./qr-svg";
import { supabase } from "./supabase";

export type PublicInvoiceSnapshot = {
  version: 1;
  sale: Sale;
  store: {
    storeName: string;
    storeAddress: string;
    storePhone: string;
    gstin: string;
    drugLicense: string;
    footer: string;
    showLogo: boolean;
  };
  medicineMeta: Array<{
    medId: string;
    name: string;
    company?: string;
    hsn?: string;
    units?: string;
    pack?: string;
    expiry?: string;
  }>;
  invoiceConfig: InvoiceTemplateConfig;
  payableAmount: number;
  upiPaymentUri: string | null;
};

export type SharedInvoiceFetchResult =
  | { valid: true; invoice: PublicInvoiceSnapshot; expiresAt?: string | null; createdAt?: string | null }
  | { valid: false; reason: "not_found" | "revoked" | "expired" | "error"; message?: string };

// ─── Cryptographic Token & SHA-256 Helpers ────────────────────────────────────

export function generateCryptographicToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    throw new Error("Secure crypto.getRandomValues is unavailable in this environment.");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  const b64 =
    typeof btoa === "function"
      ? btoa(binary)
      : Buffer.from(bytes).toString("base64");
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export async function sha256Hex(input: string): Promise<string> {
  const clean = input.trim();
  if (typeof globalThis.crypto !== "undefined" && globalThis.crypto.subtle) {
    const data = new TextEncoder().encode(clean);
    const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
    const arr = new Uint8Array(digest);
    return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  throw new Error("Web Crypto subtle.digest unavailable.");
}

export function getPublicAppOrigin(): string {
  if (typeof window !== "undefined" && window.location) {
    if (window.location.protocol === "http:" || window.location.protocol === "https:") {
      return window.location.origin;
    }
  }
  return "https://rspmedibill.com";
}

export function buildCustomerShareUrl(rawToken: string, origin?: string): string {
  const base = (origin || getPublicAppOrigin()).replace(/\/+$/g, "");
  return `${base}/invoice/${encodeURIComponent(rawToken)}`;
}

// ─── Sanitized Public Snapshot Builder ────────────────────────────────────────

export function buildSanitizedPublicSnapshot(params: {
  sale: Sale;
  printer: PrinterSettings;
  config?: InvoiceTemplateConfig;
  medicines: Medicine[];
}): PublicInvoiceSnapshot {
  const config = params.config ?? mergeInvoiceConfig(params.printer.invoiceConfig, params.printer);
  const payableAmount = computeInvoicePayableAmount(params.sale);

  // Strip phone from public snapshot or keep sale fields strictly to invoice display essentials
  const cleanSale: Sale = {
    id: params.sale.id,
    date: params.sale.date,
    customerId: null,
    customerName: params.sale.customerName || "Walk-in Customer",
    phone: "", // Do not expose customer personal mobile publicly in downloadable QR snapshot
    doctor: params.sale.doctor || "",
    payment: params.sale.payment,
    cashierName: params.sale.cashierName || "",
    status: params.sale.status,
    sub: Number(params.sale.sub || 0),
    disc: Number(params.sale.disc || 0),
    gst: Number(params.sale.gst || 0),
    grand: Number(params.sale.grand || 0),
    items: params.sale.items.map((it) => ({
      id: it.id,
      name: it.name,
      batch: it.batch,
      qty: Number(it.totalUnits ?? it.qty ?? 1),
      mrp: Number(it.unitMrp ?? it.mrp ?? 0),
      discount: Number(it.discount || 0),
      gst: Number(it.gst || 0),
      total: Number(it.total || 0),
    })),
  };

  // Pick ONLY non-sensitive display columns from matched medicines (NO purchaseRate, NO stock, NO margin)
  const medicineMeta = params.sale.items.map((it) => {
    const med = params.medicines.find((m) => m.id === it.id || m.name === it.name);
    return {
      medId: it.id,
      name: it.name,
      company: med?.company || "",
      hsn: med?.hsn || "",
      units: med?.units || "",
      pack: med?.pack || "",
      expiry: med?.expiry || "",
    };
  });

  const payeeName = config.upiDisplayName?.trim() || params.printer.storeName || "Medical Store";
  const upiPaymentUri =
    config.enablePaymentQr && isValidUpiId(config.upiId) && payableAmount > 0
      ? buildUpiPaymentUri({
          upiId: config.upiId,
          payeeName,
          amount: payableAmount,
          invoiceNo: params.sale.id,
        })
      : null;

  return {
    version: 1,
    sale: cleanSale,
    store: {
      storeName: params.printer.storeName,
      storeAddress: params.printer.storeAddress,
      storePhone: params.printer.storePhone,
      gstin: params.printer.gstin,
      drugLicense: params.printer.drugLicense,
      footer: params.printer.footer,
      showLogo: params.printer.showLogo,
    },
    medicineMeta,
    invoiceConfig: {
      ...config,
      // Keep Download QR hidden inside the already-downloaded digital view to avoid redundant recursion
      enableDownloadQr: false,
    },
    payableAmount,
    upiPaymentUri,
  };
}

// ─── Local Token Cache (Per Tenant + Sale, Stores Only Current Browser URL) ──

function localShareCacheKey(tenantId: string, saleId: string): string {
  return `medibill_inv_share_v1_${tenantId}_${saleId}`;
}

export function getCachedShareUrlForSale(tenantId: string, saleId: string): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(localShareCacheKey(tenantId, saleId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { url?: string; expiresAt?: string | null };
    if (!parsed.url) return null;
    if (parsed.expiresAt && new Date(parsed.expiresAt).getTime() <= Date.now()) {
      localStorage.removeItem(localShareCacheKey(tenantId, saleId));
      return null;
    }
    return parsed.url;
  } catch {
    return null;
  }
}

function setCachedShareUrlForSale(tenantId: string, saleId: string, url: string, expiresAt: string | null) {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(localShareCacheKey(tenantId, saleId), JSON.stringify({ url, expiresAt }));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearCachedShareUrlForSale(tenantId: string, saleId: string) {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.removeItem(localShareCacheKey(tenantId, saleId));
  } catch {
    // Ignore
  }
}

// ─── Supabase Per-Tenant Invoice Settings Sync ────────────────────────────────

let shopInvoiceSettingsUnavailable = false;

export async function fetchTenantInvoiceSettings(tenantId: string): Promise<Partial<InvoiceTemplateConfig> | null> {
  if (typeof tenantId !== "string" || !tenantId.trim() || shopInvoiceSettingsUnavailable) return null;
  try {
    const { data, error } = await supabase
      .from("shop_invoice_settings")
      .select("settings")
      .eq("tenant_id", tenantId.trim())
      .maybeSingle();

    if (error) {
      if (error.code === "PGRST205" || error.code === "42P01" || error.message?.includes("does not exist")) {
        shopInvoiceSettingsUnavailable = true;
      }
      return null;
    }
    if (!data?.settings) return null;
    return data.settings as Partial<InvoiceTemplateConfig>;
  } catch {
    return null;
  }
}

export async function saveTenantInvoiceSettings(
  tenantId: string,
  config: InvoiceTemplateConfig
): Promise<{ error?: string }> {
  if (typeof tenantId !== "string" || !tenantId.trim()) return { error: "Missing tenant ID" };
  if (shopInvoiceSettingsUnavailable) return { error: "Remote invoice settings table pending migration 036" };
  try {
    const { error } = await supabase.from("shop_invoice_settings").upsert(
      {
        tenant_id: tenantId.trim(),
        settings: config,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "tenant_id" }
    );
    if (error) {
      if (error.code === "PGRST205" || error.code === "42P01" || error.message?.includes("does not exist")) {
        shopInvoiceSettingsUnavailable = true;
      }
      return { error: error.message };
    }
    return {};
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Failed to save invoice settings" };
  }
}

// ─── Supabase Share Link Create / Revoke / Public Lookup ──────────────────────

export async function createInvoiceShareLink(params: {
  tenantId: string;
  sale: Sale;
  printer: PrinterSettings;
  config?: InvoiceTemplateConfig;
  medicines: Medicine[];
  expiresInDays?: number | null;
  forceNew?: boolean;
}): Promise<{ shareUrl: string; token: string; persistedRemote: boolean; error?: string }> {
  const { tenantId, sale, printer, config, medicines, expiresInDays = 30, forceNew = false } = params;

  if (!forceNew) {
    const cached = getCachedShareUrlForSale(tenantId, sale.id);
    if (cached) {
      const m = cached.match(/\/invoice\/([^/?#]+)/);
      if (m?.[1]) {
        return { shareUrl: cached, token: decodeURIComponent(m[1]), persistedRemote: true };
      }
    }
  }

  const rawToken = generateCryptographicToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt =
    typeof expiresInDays === "number" && expiresInDays > 0
      ? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000).toISOString()
      : null;

  const snapshot = buildSanitizedPublicSnapshot({ sale, printer, config, medicines });
  const shareUrl = buildCustomerShareUrl(rawToken);
  const linkId = `SH-${Date.now().toString(36).toUpperCase()}-${rawToken.slice(0, 8)}`;

  try {
    const { error } = await supabase.from("invoice_share_links").insert({
      id: linkId,
      tenant_id: tenantId,
      sale_id: sale.id,
      token_hash: tokenHash,
      invoice_snapshot: snapshot,
      expires_at: expiresAt,
      is_revoked: false,
    });

    if (error) {
      return { shareUrl, token: rawToken, persistedRemote: false, error: error.message };
    }

    setCachedShareUrlForSale(tenantId, sale.id, shareUrl, expiresAt);
    return { shareUrl, token: rawToken, persistedRemote: true };
  } catch (err) {
    return {
      shareUrl,
      token: rawToken,
      persistedRemote: false,
      error: err instanceof Error ? err.message : "Failed to create share link",
    };
  }
}

export async function revokeSaleShareLinks(
  tenantId: string,
  saleId: string
): Promise<{ count: number; error?: string }> {
  clearCachedShareUrlForSale(tenantId, saleId);
  try {
    const { data, error } = await supabase.rpc("fn_revoke_invoice_share_links", {
      p_tenant_id: tenantId,
      p_sale_id: saleId,
    });
    if (error) return { count: 0, error: error.message };
    return { count: Number(data || 0) };
  } catch (err) {
    return { count: 0, error: err instanceof Error ? err.message : "Failed to revoke links" };
  }
}

export async function fetchSharedInvoiceByToken(rawToken: string): Promise<SharedInvoiceFetchResult> {
  const clean = (rawToken || "").trim();
  if (clean.length < 20) {
    return { valid: false, reason: "not_found", message: "Invalid invoice share link." };
  }

  try {
    const { data, error } = await supabase.rpc("fn_get_shared_invoice", {
      p_token: clean,
    });

    if (error) {
      return { valid: false, reason: "error", message: error.message };
    }

    const res = data as {
      valid?: boolean;
      reason?: "not_found" | "revoked" | "expired";
      invoice?: PublicInvoiceSnapshot;
      expires_at?: string | null;
      created_at?: string | null;
    } | null;

    if (!res || !res.valid || !res.invoice) {
      const reason = res?.reason || "not_found";
      return {
        valid: false,
        reason,
        message:
          reason === "revoked"
            ? "This invoice share link has been revoked by the pharmacy."
            : reason === "expired"
              ? "This invoice share link has expired."
              : "Invoice link not found or no longer available.",
      };
    }

    return {
      valid: true,
      invoice: res.invoice,
      expiresAt: res.expires_at ?? null,
      createdAt: res.created_at ?? null,
    };
  } catch (err) {
    return {
      valid: false,
      reason: "error",
      message: err instanceof Error ? err.message : "Unable to load shared invoice.",
    };
  }
}

// ─── WhatsApp Invoice Share Message Formatter ─────────────────────────────────

export function buildWhatsAppShareMessage(params: {
  shopName: string;
  invoiceNo: string;
  grandTotal: number;
  payableAmount?: number;
  isCredit?: boolean;
  shareUrl?: string | null;
  customerName?: string;
}): string {
  const lines = [
    `*${params.shopName}*`,
    params.customerName && params.customerName !== "Walk-in Customer"
      ? `Hello ${params.customerName}, thank you for visiting!`
      : `Thank you for visiting!`,
    `Invoice No: *${params.invoiceNo}*`,
    `Invoice Amount: *₹${Number(params.grandTotal || 0).toFixed(2)}*`,
  ];

  if (params.isCredit && params.payableAmount && params.payableAmount > 0) {
    lines.push(`Pending Balance Due: *₹${params.payableAmount.toFixed(2)}*`);
  }

  if (params.shareUrl) {
    lines.push(`View / Download Invoice PDF: ${params.shareUrl}`);
  }

  return lines.join("\n");
}
