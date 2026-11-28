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
  NEEDS_EXCEPTION: ["READY", "CANCELLED"],
  READY: ["QUOTED", "FAILED_PREVIEW"],
  CANCELLED: [],
  QUOTED: ["QUOTE_EXPIRED", "USER_APPROVED"],
  FAILED_PREVIEW: ["READY"],
  QUOTE_EXPIRED: ["QUOTED"],
  USER_APPROVED: ["SUBMITTED"],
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
      (
        [
          "SUBMITTED",
          "PENDING",
          "SUCCESS",
          "AWAITING_BELO_APPROVAL",
        ] as PaymentState[]
      ).includes(p.state),
  );
}

/** Mapea estado de Belo a estado interno tras confirm / polling. */
export function mapBeloStatus(input: {
  status?: string | null;
  approval?: string | null;
}): PaymentState {
  const status = (input.status ?? "").toLowerCase();
  const approval = (input.approval ?? "").toLowerCase();

  if (status === "awaiting_approval") return "AWAITING_BELO_APPROVAL";
  if (status === "pending") return "PENDING";
  if (status === "success") return "SUCCESS";
  if (status === "failed") {
    if (approval === "rejected" || approval === "expired") return "FAILED";
    return "FAILED";
  }
  return "UNKNOWN";
}
