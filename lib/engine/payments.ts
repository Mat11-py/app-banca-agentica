export const PaymentStates = [
  "DRAFT",
  "BLOCKED",
  "NEEDS_EXCEPTION",
  "READY",
  "CANCELLED",
  "QUOTED",
  "FAILED_PREVIEW",
  "QUOTE_EXPIRED",
  "USER_APPROVED",
  "CONFIRMING",
  "SUBMITTED",
  "AWAITING_BELO_APPROVAL",
  "PENDING",
  "SUCCESS",
  "FAILED",
  "UNKNOWN",
] as const;

export type PaymentState = (typeof PaymentStates)[number];

const TRANSITIONS: Record<PaymentState, readonly PaymentState[]> = {
  DRAFT: ["BLOCKED", "NEEDS_EXCEPTION", "READY"],
  BLOCKED: [],
  NEEDS_EXCEPTION: ["READY", "CANCELLED", "BLOCKED"],
  READY: ["QUOTED", "FAILED_PREVIEW", "CANCELLED", "BLOCKED"],
  CANCELLED: [],
  QUOTED: ["QUOTE_EXPIRED", "USER_APPROVED", "CANCELLED", "BLOCKED"],
  FAILED_PREVIEW: ["READY"],
  QUOTE_EXPIRED: ["QUOTED", "CANCELLED"],
  // Una aprobación se invalida volviendo a QUOTED (la cotización cambió).
  USER_APPROVED: ["CONFIRMING", "QUOTED", "QUOTE_EXPIRED"],
  // CONFIRMING: un único solicitante adquirió el derecho de llamar a Belo.
  CONFIRMING: ["SUBMITTED", "UNKNOWN", "BLOCKED"],
  SUBMITTED: [
    "AWAITING_BELO_APPROVAL",
    "PENDING",
    "SUCCESS",
    "FAILED",
    "UNKNOWN",
  ],
  AWAITING_BELO_APPROVAL: ["PENDING", "FAILED", "SUCCESS"],
  PENDING: ["SUCCESS", "FAILED"],
  SUCCESS: [],
  FAILED: [],
  UNKNOWN: [
    "AWAITING_BELO_APPROVAL",
    "PENDING",
    "SUCCESS",
    "FAILED",
    "UNKNOWN",
  ],
};

/**
 * Estados en los que el dinero se movió, puede moverse o ya se envió.
 * Un pago en estos estados nunca se sobrescribe ni se vuelve a preparar (H1).
 */
export const LOCKED_STATES: readonly PaymentState[] = [
  "USER_APPROVED",
  "CONFIRMING",
  "SUBMITTED",
  "AWAITING_BELO_APPROVAL",
  "PENDING",
  "SUCCESS",
  "UNKNOWN",
];

/** Estados que se pueden reescribir al volver a preparar la corrida. */
export const REWRITABLE_STATES: readonly PaymentState[] = [
  "DRAFT",
  "BLOCKED",
  "NEEDS_EXCEPTION",
  "READY",
  "QUOTED",
  "QUOTE_EXPIRED",
  "FAILED_PREVIEW",
  "FAILED",
  "CANCELLED",
];

/** Estados que ya comprometen dinero del presupuesto (enviados o reservados). */
export const BUDGET_STATES: readonly PaymentState[] = [
  "READY",
  "QUOTED",
  "QUOTE_EXPIRED",
  ...LOCKED_STATES,
];

/** Estados con dinero fuera de la cuenta o en camino, aún no reflejado en el saldo. */
export const IN_FLIGHT_STATES: readonly PaymentState[] = [
  "USER_APPROVED",
  "CONFIRMING",
  "SUBMITTED",
  "AWAITING_BELO_APPROVAL",
  "PENDING",
  "UNKNOWN",
];

/** Estados que bloquean un duplicado del mismo pago. */
export const SENT_STATES: readonly PaymentState[] = [
  "CONFIRMING",
  "SUBMITTED",
  "PENDING",
  "SUCCESS",
  "AWAITING_BELO_APPROVAL",
  "UNKNOWN",
  "USER_APPROVED",
];

export function canTransition(from: PaymentState, to: PaymentState): boolean {
  return TRANSITIONS[from].includes(to);
}

export function transition(
  from: PaymentState,
  to: PaymentState,
): PaymentState {
  if (!canTransition(from, to)) {
    throw new Error(`Transición inválida: ${from} → ${to}`);
  }
  return to;
}

export type ConfirmGate = {
  state: PaymentState;
  quoteExpiresAt: Date | string | null;
  now?: Date;
};

/** Solo se confirma desde USER_APPROVED y con cotización vigente. */
export function canConfirm(gate: ConfirmGate): {
  ok: boolean;
  reason?: string;
} {
  if (gate.state !== "USER_APPROVED") {
    return {
      ok: false,
      reason: "El pago no está aprobado por el usuario.",
    };
  }
  if (!gate.quoteExpiresAt) {
    return { ok: false, reason: "No hay cotización vigente." };
  }
  const expires = new Date(gate.quoteExpiresAt);
  const now = gate.now ?? new Date();
  if (now >= expires) {
    return {
      ok: false,
      reason: "La cotización venció; hay que re-cotizar.",
    };
  }
  return { ok: true };
}

export function hasDuplicateSentPayment(
  payments: Array<{ collaboratorId: string; state: PaymentState }>,
  collaboratorId: string,
): boolean {
  return payments.some(
    (p) =>
      p.collaboratorId === collaboratorId &&
      (SENT_STATES as readonly PaymentState[]).includes(p.state) &&
      p.state !== "USER_APPROVED",
  );
}

/** Mapea estado de Belo a estado interno tras confirm / polling. */
export function mapBeloStatus(input: {
  status?: string | null;
  approval?: string | null;
}): PaymentState {
  const status = (input.status ?? "").toLowerCase();

  if (status === "awaiting_approval") return "AWAITING_BELO_APPROVAL";
  if (status === "pending") return "PENDING";
  if (status === "success") return "SUCCESS";
  if (status === "failed") return "FAILED";
  return "UNKNOWN";
}
