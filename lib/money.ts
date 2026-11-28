import Decimal from "decimal.js";

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export function d(value: string | Decimal): Decimal {
  return value instanceof Decimal ? value : new Decimal(value);
}

/** Formato UI: "USD 4.800" / "400 USDT" — montos como string decimal. */
export function formatMoney(amount: string, currency: string): string {
  const neg = amount.startsWith("-");
  const raw = neg ? amount.slice(1) : amount;
  const [intPart, frac] = raw.split(".");
  const withSep = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const body = frac != null && frac !== "" ? `${withSep},${frac}` : withSep;
  const signed = neg ? `-${body}` : body;
  if (currency === "USD" || currency === "USDT" || currency === "USDC") {
    return `${currency} ${signed}`;
  }
  return `${signed} ${currency}`;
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
