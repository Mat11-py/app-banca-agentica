const LIMA = "America/Lima";

/** Período `YYYY-MM` en hora de Lima. */
export function limaPeriod(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: LIMA,
    year: "numeric",
    month: "2-digit",
  }).format(now);
  return parts.slice(0, 7);
}

export function isInLimaPeriod(value: unknown, period: string): boolean {
  const date = toDate(value);
  if (!date) return false;
  return limaPeriod(date) === period;
}

export function isWithinLastDays(
  value: unknown,
  days: number,
  now = new Date(),
): boolean {
  const date = toDate(value);
  if (!date) return false;
  const age = now.getTime() - date.getTime();
  return age >= 0 && age <= days * 24 * 60 * 60 * 1000;
}

function toDate(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === "string" && value.length > 0) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}
