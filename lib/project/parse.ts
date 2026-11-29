/** Utilidades de lectura de texto en español: números, importes y porcentajes. */
import Decimal from "decimal.js";
import { d } from "@/lib/money";

export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/** Palabras (≥ 2 letras) sin acentos ni signos. */
export function words(text: string): string[] {
  return fold(text)
    .replace(/[^a-z0-9ñ\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

/**
 * "500", "1.500", "1,500", "1500,50", "1.500,50" → "1500.00"/"1500.50".
 * Un separador seguido de 3 dígitos es de miles; de 1 o 2, decimal.
 * Devuelve `null` si no es un importe positivo legible.
 */
export function parseMoneyText(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const t = String(raw).trim().replace(/[.,]+$/, "");
  if (!/^\d[\d.,]*$/.test(t) || t.length > 18) return null;
  const lastSep = Math.max(t.lastIndexOf("."), t.lastIndexOf(","));
  let intPart = t;
  let frac = "";
  if (lastSep >= 0) {
    const after = t.slice(lastSep + 1);
    if (after.length >= 1 && after.length <= 2) {
      intPart = t.slice(0, lastSep);
      frac = after;
    } else if (after.length !== 3) {
      return null;
    }
  }
  if (/[.,]/.test(intPart) && !/^\d{1,3}([.,]\d{3})+$/.test(intPart)) return null;
  const digits = intPart.replace(/[.,]/g, "");
  if (!/^\d+$/.test(digits)) return null;
  const value = d(frac ? `${digits}.${frac}` : digits);
  return value.gt(0) ? value.toFixed(2) : null;
}

/** "40", "37,5", "37.5" → "40" / "37.5". `null` si no es un número ≥ 0. */
export function parseNumberText(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const t = String(raw).trim().replace(",", ".");
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(t)) return null;
  return d(t).toString();
}

/** Porcentaje con una decimal en formato local: 44.5 → "44,5". */
export function formatPct(value: Decimal | string): string {
  const v = d(value instanceof Decimal ? value : String(value));
  const fixed = v.toDecimalPlaces(1, Decimal.ROUND_HALF_UP).toFixed(1);
  return fixed.endsWith(".0") ? fixed.slice(0, -2) : fixed.replace(".", ",");
}

export function capitalize(text: string): string {
  const t = text.trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

const MONTHS = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

/** "2026-11" → "noviembre 2026". */
export function periodLabel(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return MONTHS[m - 1] ? `${MONTHS[m - 1]} ${y}` : period;
}

/** Fecha corta en hora de Lima: "23/11". */
export function shortDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("es-PE", {
    timeZone: "America/Lima",
    day: "2-digit",
    month: "2-digit",
  }).format(date);
}
