/**
 * Motor determinístico de cobertura FX (funciones puras).
 *
 * Cubrir una factura en moneda local exige tener esa moneda: la conversión es
 * de USDT/USDC (lo que la agencia tiene) a la moneda local (lo que debe).
 * Nada aquí predice el mercado: solo compara cotizaciones verificables con las
 * condiciones que fijó la persona.
 */
import { createHash } from "node:crypto";
import { add, d, sub } from "@/lib/money";
import type { FxRule } from "@/lib/liquidity/rules";

export type ReferencePrice = {
  pair: string;
  /** Moneda local que se recibe por 1 USDT/USDC al vender (precio de compra de Belo). */
  bid: string;
  ask: string;
  /** Spread en %, como lo publica Belo (o calculado de bid/ask). */
  spreadPct: string;
  source: "belo_public" | "synthetic";
  fetchedAt: string;
};

export type FxStatus =
  | "covered"
  | "unsupported"
  | "no_rule"
  | "monitoring"
  | "no_reference"
  | "spread_too_high"
  | "waiting_rate"
  | "ready"
  | "priority"
  | "overdue";

export type FxEvaluation = {
  status: FxStatus;
  /** Moneda local que falta para cubrir la obligación. */
  needed: string;
  daysToDue: number;
  /** USDT/USDC estimados con la referencia (sin cotizar). */
  estimatedFunding: string | null;
  meetsTarget: boolean | null;
  reasons: string[];
};

const DAY = 24 * 60 * 60_000;

/** Días calendario entre hoy y el vencimiento, en hora de Lima. */
export function daysUntil(dueDate: string, now = new Date()): number {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Lima",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const [ty, tm, td] = today.split("-").map(Number);
  const a = Date.UTC(ty, tm - 1, td);
  const [y, m, dd] = dueDate.slice(0, 10).split("-").map(Number);
  const b = Date.UTC(y, m - 1, dd);
  return Math.round((b - a) / DAY);
}

export function referenceFromPublic(
  pairs: Array<{ pair: string; bid: string | null; ask: string | null; spread: string | null }>,
  pairCode: string,
  fetchedAt: string,
): ReferencePrice | null {
  const row = pairs.find((p) => p.pair === pairCode);
  if (!row?.bid || !row.ask) return null;
  if (!/^\d+(\.\d+)?$/.test(row.bid) || !/^\d+(\.\d+)?$/.test(row.ask)) return null;
  if (d(row.bid).lte(0)) return null;
  const spread =
    row.spread && /^\d+(\.\d+)?$/.test(row.spread)
      ? row.spread
      : d(row.ask).minus(d(row.bid)).div(d(row.bid)).mul(100).toString();
  return {
    pair: pairCode,
    bid: row.bid,
    ask: row.ask,
    spreadPct: spread,
    source: "belo_public",
    fetchedAt,
  };
}

export function evaluateObligation(input: {
  amount: string;
  covered: string;
  dueDate: string;
  rule: FxRule | null;
  supported: boolean;
  reference: ReferencePrice | null;
  now?: Date;
}): FxEvaluation {
  const needed = sub(input.amount, input.covered);
  const daysToDue = daysUntil(input.dueDate, input.now);
  const base = { needed: d(needed).isNegative() ? "0.00" : needed, daysToDue };

  if (d(needed).lte(0)) {
    return { ...base, status: "covered", estimatedFunding: null, meetsTarget: null, reasons: ["La obligación ya está cubierta."] };
  }
  if (!input.supported) {
    return {
      ...base,
      status: "unsupported",
      estimatedFunding: null,
      meetsTarget: null,
      reasons: ["Belo no ofrece esta conversión ahora: no se puede cubrir desde aquí."],
    };
  }
  if (!input.rule) {
    return {
      ...base,
      status: "no_rule",
      estimatedFunding: null,
      meetsTarget: null,
      reasons: ["Define una regla FX para esta moneda antes de convertir."],
    };
  }
  if (daysToDue < 0) {
    return {
      ...base,
      status: "overdue",
      estimatedFunding: null,
      meetsTarget: null,
      reasons: ["La factura ya venció: conviértela solo si todavía debes pagarla."],
    };
  }
  if (daysToDue > input.rule.startDaysBefore) {
    return {
      ...base,
      status: "monitoring",
      estimatedFunding: null,
      meetsTarget: null,
      reasons: [`Se vigila desde ${input.rule.startDaysBefore} días antes del vencimiento.`],
    };
  }
  if (!input.reference) {
    return {
      ...base,
      status: "no_reference",
      estimatedFunding: null,
      meetsTarget: null,
      reasons: ["No pude leer la cotización de referencia; no se prepara nada."],
    };
  }

  const estimatedFunding = d(base.needed).div(d(input.reference.bid)).toFixed(2);
  if (input.rule.maxSpreadPct && d(input.reference.spreadPct).gt(d(input.rule.maxSpreadPct))) {
    return {
      ...base,
      status: "spread_too_high",
      estimatedFunding,
      meetsTarget: null,
      reasons: [
        `El spread de referencia (${d(input.reference.spreadPct).toFixed(2)}%) supera tu máximo de ${input.rule.maxSpreadPct}%.`,
      ],
    };
  }

  const meetsTarget = d(input.reference.bid).gte(d(input.rule.targetRate));
  if (daysToDue <= input.rule.deadlineDaysBefore) {
    return {
      ...base,
      status: "priority",
      estimatedFunding,
      meetsTarget,
      reasons: [
        meetsTarget
          ? "La cotización cumple tus condiciones y la factura vence pronto."
          : "La factura vence pronto: se prioriza cubrirla aunque la cotización no alcance tu objetivo.",
      ],
    };
  }
  if (!meetsTarget) {
    return {
      ...base,
      status: "waiting_rate",
      estimatedFunding,
      meetsTarget,
      reasons: ["La cotización todavía no alcanza tu tipo de cambio objetivo."],
    };
  }
  return {
    ...base,
    status: "ready",
    estimatedFunding,
    meetsTarget,
    reasons: ["La cotización cumple tus condiciones."],
  };
}

/** Reparte el saldo en moneda local entre las obligaciones, por fecha de vencimiento. */
export function coverageFromBalance(
  obligations: Array<{ id: string; currency: string; amount: string; dueDate: string }>,
  localBalances: Record<string, string>,
): Record<string, string> {
  const left = { ...localBalances };
  const out: Record<string, string> = {};
  for (const o of [...obligations].sort((a, b) => a.dueDate.localeCompare(b.dueDate))) {
    const available = d(left[o.currency] ?? "0");
    const used = available.gte(d(o.amount)) ? d(o.amount) : available;
    out[o.id] = used.toFixed(2);
    left[o.currency] = available.minus(used).toFixed(8);
  }
  return out;
}

// --- Verificación de la cotización de Belo ---------------------------------

type Leg = { amount: string; currency: string };

function str(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * La documentación de `belo_preview_swap` dice que devuelve "el id, el precio,
 * los montos de ambas patas y un vencimiento", sin fijar los nombres de campo.
 * Se buscan pares {amount, currency} en la respuesta; si no aparecen ambas patas
 * de forma inequívoca, la cotización se rechaza (falla cerrada).
 */
export function collectLegs(value: unknown, depth = 0, out: Leg[] = []): Leg[] {
  if (depth > 4 || !value || typeof value !== "object") return out;
  if (Array.isArray(value)) {
    value.forEach((v) => collectLegs(v, depth + 1, out));
    return out;
  }
  const o = value as Record<string, unknown>;
  const amount = str(o.amount);
  const currency = str(o.currency) ?? str(o.currencyCode);
  if (amount && currency && /^\d+(\.\d+)?$/.test(amount)) out.push({ amount, currency });
  for (const [k, v] of Object.entries(o)) {
    if (k === "fee" || k === "fees") continue;
    if (v && typeof v === "object") collectLegs(v, depth + 1, out);
  }
  // Variante plana: baseAmount/baseCurrency, quoteAmount/quoteCurrency.
  for (const prefix of ["base", "quote", "from", "to", "source", "target"]) {
    const a = str(o[`${prefix}Amount`]);
    const c = str(o[`${prefix}Currency`]);
    if (a && c && /^\d+(\.\d+)?$/.test(a)) out.push({ amount: a, currency: c });
  }
  return out;
}

export type SwapQuote = {
  previewId: string;
  fromCurrency: string;
  fromAmount: string;
  toCurrency: string;
  toAmount: string;
  feeAmount: string | null;
  feeCurrency: string | null;
  effectiveRate: string;
  expiresAt: string;
};

export type SwapCheck = { ok: true; quote: SwapQuote } | { ok: false; reason: string };

export function verifySwapPreview(input: {
  preview: unknown;
  fromCurrency: string;
  toCurrency: string;
  toAmount: string;
  now?: Date;
}): SwapCheck {
  const p = input.preview && typeof input.preview === "object" ? (input.preview as Record<string, unknown>) : null;
  if (!p) return { ok: false, reason: "Belo no devolvió una cotización legible." };
  const previewId = str(p.id);
  if (!previewId) return { ok: false, reason: "La cotización no trae identificador." };
  const expiresAt = str(p.expiresAt) ?? str(p.expires_at);
  if (!expiresAt || Number.isNaN(new Date(expiresAt).getTime())) {
    return { ok: false, reason: "La cotización no trae un vencimiento válido." };
  }
  if (new Date(expiresAt) <= (input.now ?? new Date())) {
    return { ok: false, reason: "La cotización ya venció." };
  }

  const legs = collectLegs(p);
  const toLegs = legs.filter((l) => l.currency === input.toCurrency);
  const fromLegs = legs.filter((l) => l.currency === input.fromCurrency);
  const toValues = new Set(toLegs.map((l) => d(l.amount).toFixed(8)));
  const fromValues = new Set(fromLegs.map((l) => d(l.amount).toFixed(8)));
  if (toValues.size !== 1) {
    return { ok: false, reason: "No pude verificar cuánto se recibe en moneda local." };
  }
  if (fromValues.size !== 1) {
    return { ok: false, reason: "No pude verificar cuánto USDT/USDC se debita." };
  }
  const toAmount = toLegs[0].amount;
  const fromAmount = fromLegs[0].amount;
  if (!d(toAmount).eq(d(input.toAmount))) {
    return { ok: false, reason: "La cotización no entrega el importe que necesita la factura." };
  }
  if (d(fromAmount).lte(0)) return { ok: false, reason: "El débito cotizado no es válido." };

  const fee = p.fee && typeof p.fee === "object" ? (p.fee as Record<string, unknown>) : null;
  const feeAmount = fee ? str(fee.amount) : str(p.fee);
  const feeCurrency = fee ? (str(fee.currency) ?? str(fee.currencyCode)) : null;
  if (feeAmount && !/^\d+(\.\d+)?$/.test(feeAmount)) {
    return { ok: false, reason: "No pude verificar la comisión de la cotización." };
  }

  return {
    ok: true,
    quote: {
      previewId,
      fromCurrency: input.fromCurrency,
      fromAmount: d(fromAmount).toFixed(2),
      toCurrency: input.toCurrency,
      toAmount: d(toAmount).toFixed(2),
      feeAmount: feeAmount ? d(feeAmount).toFixed(2) : null,
      feeCurrency: feeCurrency ?? (feeAmount ? input.fromCurrency : null),
      // Tipo de cambio efectivo, comisión incluida: lo que realmente da 1 USDT/USDC.
      effectiveRate: d(toAmount).div(d(fromAmount)).toFixed(6),
      expiresAt: new Date(expiresAt).toISOString(),
    },
  };
}

export function swapQuoteHash(conversionId: string, q: SwapQuote): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        conversionId,
        q.previewId,
        q.fromCurrency,
        d(q.fromAmount).toFixed(8),
        q.toCurrency,
        d(q.toAmount).toFixed(8),
        q.feeAmount ? d(q.feeAmount).toFixed(8) : null,
        q.expiresAt,
      ]),
    )
    .digest("hex");
}

export function sumStrings(values: string[]): string {
  return values.reduce((acc, v) => add(acc, v), "0.00");
}
