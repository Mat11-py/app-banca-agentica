import Decimal from "decimal.js";

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export function d(value: string | Decimal): Decimal {
  return value instanceof Decimal ? value : new Decimal(value);
}

/** Formato UI: "1.234,50 USDT". Montos como string decimal. */
const SIX_DECIMALS = new Set(["BTC", "ETH", "SOL"]);

export const CURRENCY_NAMES: Record<string, string> = {
  USDT: "Dólar digital",
  USDC: "Dólar digital",
  PERt: "Soles digitales",
  ARGt: "Pesos argentinos digitales",
  BRAt: "Reales digitales",
  COLt: "Pesos colombianos digitales",
  MEXt: "Pesos mexicanos digitales",
  CHLt: "Pesos chilenos digitales",
  BOLt: "Bolivianos digitales",
};

export function currencyName(code: string): string | null {
  return CURRENCY_NAMES[code] ?? null;
}

function groupedAmount(normalized: string): string {
  const neg = normalized.startsWith("-");
  const raw = neg ? normalized.slice(1) : normalized;
  const [intPart, frac] = raw.split(".");
  const withSep = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const body = frac != null && frac !== "" ? `${withSep},${frac}` : withSep;
  return neg ? `-${body}` : body;
}

export function formatMoney(amount: string, currency: string): string {
  if (typeof amount !== "string" || amount.length === 0) return "—";
  const code = typeof currency === "string" && currency.length > 0 ? currency : "";
  let normalized: string;
  try {
    const value = d(amount);
    if (SIX_DECIMALS.has(code)) {
      normalized = value.toFixed(6).replace(/\.?0+$/, "");
    } else {
      normalized = value.toFixed(2);
    }
  } catch {
    return "—";
  }
  const signed = groupedAmount(normalized);
  return code ? `${signed} ${code}` : signed;
}

export function sumAmounts(amounts: string[]): string {
  return amounts
    .reduce((acc, a) => acc.plus(d(a)), d("0"))
    .toFixed(2);
}

/** Porcentaje de un monto, redondeado a 2 decimales (string). */
export function percentOf(amount: string, percent: string): string {
  return d(amount).mul(d(percent).div(100)).toFixed(2);
}

export function add(a: string, b: string): string {
  return d(a).plus(d(b)).toFixed(2);
}

export function sub(a: string, b: string): string {
  return d(a).minus(d(b)).toFixed(2);
}

export function gte(a: string, b: string): boolean {
  return d(a).gte(d(b));
}

export function gt(a: string, b: string): boolean {
  return d(a).gt(d(b));
}

export function lt(a: string, b: string): boolean {
  return d(a).lt(d(b));
}
