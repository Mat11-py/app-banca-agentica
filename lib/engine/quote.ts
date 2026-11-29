/**
 * Cotización de Belo ↔ pago local.
 *
 * - `verifyPreview` contrasta la cotización con el pago que se pidió (H9).
 * - `quoteHash` vincula la aprobación del usuario a los datos exactos que vio.
 *
 * La forma exacta de la respuesta de `belo_preview_transfer` no se pudo
 * verificar contra la API real. Los extractores aceptan los nombres habituales
 * y, si un dato esencial (importe, moneda, débitos, vencimiento) no se puede
 * leer, la cotización se rechaza: se falla cerrado, nunca permisivo.
 */
import { createHash } from "node:crypto";
import { d, add } from "@/lib/money";

export type QuoteSummary = {
  paymentId: string;
  previewId: string;
  address: string;
  addressType: string;
  amount: string;
  currency: string;
  feeAmount: string;
  feeCurrency: string;
  /** Total que se debita, en la moneda del pago. */
  totalDebit: string;
  expiresAt: string;
  /** `true` si Belo devolvió el destino y coincide con el pedido. */
  destinationConfirmedByBelo: boolean;
};

type PaymentLike = {
  id: string;
  address: string;
  address_type: string;
  amount: string | number;
  currency: string;
};

const DEC = /^\d+(\.\d+)?$/;

function str(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return typeof v === "string" && v.length > 0 ? v : null;
}

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function moneyOf(
  v: unknown,
): { amount: string | null; currency: string | null } {
  const o = obj(v);
  if (o) {
    return {
      amount: str(o.amount),
      currency: str(o.currency) ?? str(o.currencyCode),
    };
  }
  return { amount: str(v), currency: null };
}

function norm(s: string): string {
  return s.trim().replace(/^@/, "").toLowerCase();
}

export type PreviewCheck =
  | { ok: true; summary: Omit<QuoteSummary, "paymentId"> }
  | { ok: false; reason: string };

export function verifyPreview(
  payment: PaymentLike,
  preview: unknown,
): PreviewCheck {
  const p = obj(preview);
  if (!p) return { ok: false, reason: "Belo no devolvió una cotización legible." };

  const previewId = str(p.id);
  if (!previewId) return { ok: false, reason: "La cotización no trae identificador." };

  const expiresAt = str(p.expiresAt) ?? str(p.expires_at);
  if (!expiresAt || Number.isNaN(new Date(expiresAt).getTime())) {
    return { ok: false, reason: "La cotización no trae un vencimiento válido." };
  }
  if (new Date(expiresAt) <= new Date()) {
    return { ok: false, reason: "La cotización ya venció." };
  }

  // Importe y moneda que recibe el destinatario
  const quoted = moneyOf(p.amount ?? p.quoteAmount);
  const quotedCurrency =
    quoted.currency ?? str(p.currency) ?? str(p.currencyCode) ?? str(p.quoteCurrency);
  if (!quoted.amount || !DEC.test(quoted.amount)) {
    return { ok: false, reason: "No pude verificar el importe de la cotización." };
  }
  if (!quotedCurrency) {
    return { ok: false, reason: "No pude verificar la moneda de la cotización." };
  }
  if (!d(quoted.amount).eq(d(String(payment.amount)))) {
    return {
      ok: false,
      reason: "El importe cotizado no coincide con el pago pedido.",
    };
  }
  if (quotedCurrency !== payment.currency) {
    return {
      ok: false,
      reason: "La moneda cotizada no coincide con el pago pedido.",
    };
  }

  // Destino y red: se comparan si Belo los devuelve
  const recipient = obj(p.recipient) ?? obj(p.destination);
  const echoedAddress =
    str(p.address) ??
    str(p.destination) ??
    str(recipient?.address) ??
    str(recipient?.belotag) ??
    str(p.to);
  let destinationConfirmedByBelo = false;
  if (echoedAddress) {
    if (norm(echoedAddress) !== norm(payment.address)) {
      return {
        ok: false,
        reason: "El destinatario cotizado no coincide con el pago pedido.",
      };
    }
    destinationConfirmedByBelo = true;
  }
  const echoedType = str(p.addressType) ?? str(p.network) ?? str(recipient?.addressType);
  if (echoedType && echoedType !== payment.address_type) {
    return { ok: false, reason: "La red cotizada no coincide con el pago pedido." };
  }

  // Comisión y débitos
  const fee = moneyOf(p.fee);
  const feeAmount = fee.amount ?? "0";
  if (!DEC.test(feeAmount)) {
    return { ok: false, reason: "No pude verificar la comisión de la cotización." };
  }
  const feeCurrency = fee.currency ?? payment.currency;

  const debits = Array.isArray(p.debits) ? p.debits : [];
  if (debits.length === 0) {
    return {
      ok: false,
      reason: "La cotización no indica de qué saldo se debita.",
    };
  }
  let totalDebit = "0";
  for (const entry of debits) {
    const m = moneyOf(entry);
    if (!m.amount || !DEC.test(m.amount)) {
      return { ok: false, reason: "No pude verificar los débitos de la cotización." };
    }
    if ((m.currency ?? payment.currency) !== payment.currency) {
      return {
        ok: false,
        reason: "La cotización debita en otra moneda; no se puede verificar.",
      };
    }
    totalDebit = add(totalDebit, m.amount);
  }
  if (d(totalDebit).lt(d(String(payment.amount)))) {
    return {
      ok: false,
      reason: "El débito cotizado es menor al importe del pago; no coincide.",
    };
  }

  return {
    ok: true,
    summary: {
      previewId,
      address: payment.address,
      addressType: payment.address_type,
      amount: d(String(payment.amount)).toFixed(2),
      currency: payment.currency,
      feeAmount: d(feeAmount).toFixed(2),
      feeCurrency,
      totalDebit: d(totalDebit).toFixed(2),
      expiresAt: new Date(expiresAt).toISOString(),
      destinationConfirmedByBelo,
    },
  };
}

/** Resumen de la cotización guardada de un pago, o `null` si no es válida. */
export function summarizeStoredQuote(payment: PaymentLike & {
  preview?: unknown;
}): QuoteSummary | null {
  if (!payment.preview) return null;
  const check = verifyPreviewIgnoringExpiry(payment, payment.preview);
  if (!check.ok) return null;
  return { paymentId: payment.id, ...check.summary };
}

function verifyPreviewIgnoringExpiry(
  payment: PaymentLike,
  preview: unknown,
): PreviewCheck {
  const p = obj(preview);
  if (!p) return { ok: false, reason: "sin cotización" };
  const expires = str(p.expiresAt) ?? str(p.expires_at);
  if (!expires) return { ok: false, reason: "sin vencimiento" };
  // Reutiliza la verificación completa con el vencimiento ya evaluado por quien llama.
  const future = new Date(Date.now() + 60_000).toISOString();
  const check = verifyPreview(payment, { ...p, expiresAt: future });
  if (!check.ok) return check;
  return {
    ok: true,
    summary: { ...check.summary, expiresAt: new Date(expires).toISOString() },
  };
}

export function quoteHash(summary: QuoteSummary): string {
  const canonical = JSON.stringify([
    summary.paymentId,
    summary.previewId,
    norm(summary.address),
    summary.addressType,
    d(summary.amount).toFixed(8),
    summary.currency,
    d(summary.feeAmount).toFixed(8),
    summary.feeCurrency,
    d(summary.totalDebit).toFixed(8),
    summary.expiresAt,
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}
