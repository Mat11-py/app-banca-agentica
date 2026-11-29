/**
 * Caja: saldo, reservas, compromisos y dinero disponible para distribuir.
 *
 *   disponible = saldo - reservas - compromisos
 *
 * - reservas: sobres de impuestos y operación del mes (separación lógica).
 * - compromisos: obligaciones fijas del perfil + pagos ya aprobados o en curso
 *   que todavía no salieron del saldo.
 *
 * El saldo no es liquidez: nunca se muestra como dinero libre.
 */
import { add, d, sub } from "@/lib/money";

export type CashObligation = { name: string; amount: string; currency: string };

export type CashInput = {
  currency: string;
  balances: Array<{ currency: string; amount: string }>;
  /** Asignaciones del período ya aceptadas por el usuario. */
  allocations: Array<{ envelope: string; amount: string; currency: string }>;
  obligations: CashObligation[];
  /** Pagos aprobados o en curso (aún no reflejados en el saldo). */
  inFlight: Array<{ amount: string; currency: string }>;
  /** Pagos cotizados o listos que ya reservan dinero de esta corrida. */
  reserved: Array<{ amount: string; currency: string }>;
  income: Array<{ amount: string; currency: string }>;
};

export type CashSummary = {
  currency: string;
  saldo: string;
  ingresos: string;
  reservas: string;
  reservasDetalle: { taxes: string; operations: string };
  compromisos: string;
  compromisosDetalle: { obligaciones: string; pagosEnCurso: string };
  /** Disponible antes de reservar la corrida preparada. */
  disponible: string;
  /** Dinero de la corrida ya cotizada (todavía no enviado). */
  corridaReservada: string;
  /** Lo que queda para nuevos pagos después de la corrida preparada. */
  disponibleTrasCorrida: string;
};

function sumFor(
  rows: Array<{ amount: string; currency: string }>,
  currency: string,
): string {
  return rows
    .filter((r) => r.currency === currency)
    .reduce((acc, r) => add(acc, r.amount), "0.00");
}

function nonNegative(value: string): string {
  return d(value).isNegative() ? "0.00" : value;
}

export function computeCash(input: CashInput): CashSummary {
  const c = input.currency;
  const saldo = sumFor(input.balances, c);
  const taxes = sumFor(
    input.allocations.filter((a) => a.envelope === "taxes"),
    c,
  );
  const operations = sumFor(
    input.allocations.filter((a) => a.envelope === "operations"),
    c,
  );
  const reservas = add(taxes, operations);
  const obligaciones = sumFor(input.obligations, c);
  const pagosEnCurso = sumFor(input.inFlight, c);
  const compromisos = add(obligaciones, pagosEnCurso);
  const disponible = nonNegative(sub(sub(saldo, reservas), compromisos));
  const corridaReservada = sumFor(input.reserved, c);
  return {
    currency: c,
    saldo,
    ingresos: sumFor(input.income, c),
    reservas,
    reservasDetalle: { taxes, operations },
    compromisos,
    compromisosDetalle: { obligaciones, pagosEnCurso },
    disponible,
    corridaReservada,
    disponibleTrasCorrida: nonNegative(sub(disponible, corridaReservada)),
  };
}

/** Lee `agency_profile.fixed_obligations` sin confiar en su forma. */
export function parseObligations(raw: unknown): CashObligation[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const o = item as Record<string, unknown>;
    const amount = typeof o.amount === "string" ? o.amount : String(o.amount ?? "");
    if (!/^\d+(\.\d+)?$/.test(amount)) return [];
    return [
      {
        name: typeof o.name === "string" ? o.name.slice(0, 60) : "Compromiso",
        amount,
        currency: typeof o.currency === "string" ? o.currency : "USDT",
      },
    ];
  });
}
