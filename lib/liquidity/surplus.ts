/**
 * Caja ociosa (funciones puras).
 *
 *   excedente = saldo − compromisos del horizonte − reservas − saldo protegido
 *
 * Todo dinero con un destino próximo se resta. Si falta un dato, quien llama
 * no debe calcular (el servicio devuelve "no disponible").
 */
import { add, d, sub } from "@/lib/money";

export type Commitment = {
  kind: "payroll" | "payments" | "fx" | "fixed" | "conversion";
  label: string;
  amount: string;
  /** Cuándo se necesita el dinero; null = ya comprometido, sin fecha. */
  dueAt: string | null;
};

export type SurplusInput = {
  currency: string;
  balance: string;
  commitments: Commitment[];
  /** Reservas fiscales y de operación (sobres) más las de ingresos sin distribuir. */
  reserves: string;
  minBalance: string;
  emergencyReserve: string;
  maxEligible: string;
  /** Fondos ya destinados a rendimiento (no forman parte del saldo). */
  invested: string;
};

export type SurplusResult = {
  currency: string;
  balance: string;
  committed: string;
  reserves: string;
  protectedAmount: string;
  /** Excedente potencial, nunca negativo. */
  surplus: string;
  /** Lo que podría destinarse a rendimiento con el tope de la regla. */
  eligible: string;
  /** Lo que falta si los compromisos superan el saldo (para planear rescates). */
  shortfall: string;
  invested: string;
  nextNeed: Commitment | null;
};

function nonNeg(v: string) {
  return d(v).isNegative() ? "0.00" : d(v).toFixed(2);
}

export function computeSurplus(input: SurplusInput): SurplusResult {
  const committed = input.commitments.reduce((acc, c) => add(acc, c.amount), "0.00");
  const protectedAmount = add(input.minBalance, input.emergencyReserve);
  const raw = sub(sub(sub(input.balance, committed), input.reserves), protectedAmount);
  const surplus = nonNeg(raw);
  // El tope de la regla cuenta lo que ya está invertido.
  const room = d(input.maxEligible).minus(d(input.invested));
  const cap = room.isNegative() ? d("0") : room;
  const eligible = d(surplus).gt(cap) ? cap.toFixed(2) : surplus;
  const dated = input.commitments
    .filter((c) => c.dueAt && d(c.amount).gt(0))
    .sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt)));
  return {
    currency: input.currency,
    balance: d(input.balance).toFixed(2),
    committed: d(committed).toFixed(2),
    reserves: d(input.reserves).toFixed(2),
    protectedAmount: d(protectedAmount).toFixed(2),
    surplus,
    eligible,
    shortfall: d(raw).isNegative() ? d(raw).neg().toFixed(2) : "0.00",
    invested: d(input.invested).toFixed(2),
    nextNeed: dated[0] ?? null,
  };
}

export type RedemptionTerms = {
  /** Plazo máximo de disponibilidad confirmado por el proveedor, en horas. null = no confirmado. */
  maxHours: number | null;
  source: string;
};

export type RescuePlan =
  | { status: "none" }
  | { status: "unknown_terms"; amount: string; message: string }
  | {
      status: "ok" | "insufficient_time";
      amount: string;
      /** No antes de esta fecha (plazo máximo del proveedor). */
      availableNoEarlierThan: string;
      /** Fecha límite para pedir el rescate con el margen de seguridad. */
      startBy: string | null;
      message: string;
    };

/**
 * Cuándo hay que pedir el rescate. Nunca promete una hora: informa el plazo
 * máximo del proveedor y, si no alcanza con el margen, lo dice.
 */
export function planRescue(input: {
  invested: string;
  shortfall: string;
  needAt: string | null;
  terms: RedemptionTerms;
  marginHours: number;
  now?: Date;
}): RescuePlan {
  const now = input.now ?? new Date();
  if (d(input.invested).lte(0) || d(input.shortfall).lte(0)) return { status: "none" };
  const amount = d(input.shortfall).gt(d(input.invested))
    ? d(input.invested).toFixed(2)
    : d(input.shortfall).toFixed(2);
  if (input.terms.maxHours === null) {
    return {
      status: "unknown_terms",
      amount,
      message: "El proveedor no confirma un plazo de rescate: no puedo prometer cuándo estará disponible.",
    };
  }
  const availableAt = new Date(now.getTime() + input.terms.maxHours * 3_600_000);
  if (!input.needAt) {
    return {
      status: "ok",
      amount,
      availableNoEarlierThan: availableAt.toISOString(),
      startBy: null,
      message: "Conviene pedir el rescate ahora.",
    };
  }
  const need = new Date(input.needAt);
  const startBy = new Date(need.getTime() - (input.terms.maxHours + input.marginHours) * 3_600_000);
  if (startBy < now) {
    return {
      status: "insufficient_time",
      amount,
      availableNoEarlierThan: availableAt.toISOString(),
      startBy: startBy.toISOString(),
      message:
        "El plazo de rescate más el margen ya no alcanza para el próximo pago: no puedo prometer que el dinero llegue a tiempo.",
    };
  }
  return {
    status: "ok",
    amount,
    availableNoEarlierThan: availableAt.toISOString(),
    startBy: startBy.toISOString(),
    message: "Pide el rescate antes de la fecha límite para llegar con margen.",
  };
}

/**
 * Solo se puede destinar dinero a un producto cuyo plazo de rescate esté
 * confirmado. El excedente ya excluye lo comprometido en el horizonte; el
 * margen de seguridad se aplica al planear rescates.
 */
export function redemptionConfirmed(terms: RedemptionTerms): boolean {
  return terms.maxHours !== null && terms.maxHours >= 0;
}
