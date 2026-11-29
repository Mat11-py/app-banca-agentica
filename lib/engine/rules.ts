import { d, formatMoney } from "@/lib/money";
import { SENT_STATES, type PaymentState } from "./payments";
import type { Rules } from "./rules.schema";

export type RuleDecision = "ALLOW" | "NEEDS_EXCEPTION" | "BLOCK";

export type PaymentCandidate = {
  amount: string;
  currency: string;
  address: string;
  addressType: string;
  /**
   * `settlement`: pago de una liquidación de proyecto. El monto frente a lo
   * pactado y el umbral fuera de nómina los decide la auditoría del plan
   * (revalidada en lib/project/guard.ts); el resto de las reglas aplica igual.
   */
  kind: "payroll" | "outside" | "settlement";
  collaboratorId?: string | null;
  /** Origen del pago: corrida de nómina o propuesta del agente. */
  origin?: "payroll" | "adhoc";
  /** Id del pago evaluado, para no compararlo consigo mismo. */
  paymentId?: string | null;
};

export type CollaboratorCtx = {
  id: string;
  active: boolean;
  agreedAmount: string;
  currency: string;
  address: string;
  addressType: string;
};

export type BalanceCtx = { currency: string; amount: string };

export type NetworkCtx = {
  addressType: string;
  available: boolean;
  minAmount: string;
  maxAmount: string;
  fee?: string;
};

export type PeriodPaymentCtx = {
  id?: string;
  collaboratorId: string;
  state: string;
  origin?: "payroll" | "adhoc";
  amount?: string;
  currency?: string;
};

export type EvaluateContext = {
  collaborator: CollaboratorCtx | null;
  /** `null` = no se pudo leer el saldo: se bloquea (nunca se asume). */
  balances: BalanceCtx[] | null;
  /** `null` = no se pudieron leer las redes de Belo: se bloquea. */
  networks: NetworkCtx[] | null;
  periodPayments: PeriodPaymentCtx[];
  /**
   * Dinero del mes ya comprometido en la moneda del tope: pagos reservados,
   * aprobados, enviados, pendientes o exitosos. `null`/ausente con tope activo = bloqueo.
   */
  monthlyOutflowSoFar?: string | null;
  /**
   * Saldo - reservas - compromisos - pagos ya reservados. `undefined` = sin
   * control (solo pruebas unitarias). `null` = no se pudo calcular: se bloquea.
   */
  availableToDistribute?: string | null;
};

export type EvaluateResult = {
  decision: RuleDecision;
  reasons: string[];
};

function mergeDecision(
  current: RuleDecision,
  next: RuleDecision,
): RuleDecision {
  if (current === "BLOCK" || next === "BLOCK") return "BLOCK";
  if (current === "NEEDS_EXCEPTION" || next === "NEEDS_EXCEPTION") {
    return "NEEDS_EXCEPTION";
  }
  return "ALLOW";
}

export const ALLOW_REASON = "Cumple tus reglas y está dentro del presupuesto.";

function isDec(value: string | null | undefined): value is string {
  return typeof value === "string" && /^\d+(\.\d+)?$/.test(value);
}

export function evaluatePayment(
  payment: PaymentCandidate,
  rules: Rules,
  ctx: EvaluateContext,
): EvaluateResult {
  const blocks: string[] = [];
  const permissions: string[] = [];
  const notes: string[] = [];
  let decision: RuleDecision = "ALLOW";
  const block = (reason: string) => {
    blocks.push(reason);
    decision = mergeDecision(decision, "BLOCK");
  };
  const needsPermission = (reason: string) => {
    permissions.push(reason);
    decision = mergeDecision(decision, "NEEDS_EXCEPTION");
  };
  // Primero lo que decide: bloqueos, luego permisos, luego notas.
  const finish = (): EvaluateResult => ({
    decision,
    reasons:
      decision === "ALLOW"
        ? [ALLOW_REASON, ...notes]
        : [...blocks, ...permissions, ...notes],
  });

  if (!isDec(payment.amount) || d(payment.amount).lte(0)) {
    block("El importe no es válido.");
    return finish();
  }
  const amount = d(payment.amount);

  // 1. Destino registrado
  if (rules.destinations.onlyRegisteredCollaborators) {
    if (!ctx.collaborator || !ctx.collaborator.active) {
      block("El destinatario no está en tu equipo registrado.");
    }
  }

  // 2. Dirección coherente y moneda del colaborador
  if (ctx.collaborator) {
    const sameAddress =
      ctx.collaborator.address === payment.address &&
      ctx.collaborator.addressType === payment.addressType;
    if (!sameAddress) {
      block("La dirección no coincide con la registrada para esa persona.");
    }
    if (ctx.collaborator.currency !== payment.currency) {
      block(
        `Esa persona cobra en ${ctx.collaborator.currency}, no en ${payment.currency}.`,
      );
    }
  }

  // 3. Monto vs. pactado
  if (ctx.collaborator && payment.kind === "payroll") {
    const agreed = d(ctx.collaborator.agreedAmount);
    const tolPct = d(rules.payroll.maxOverAgreedPct ?? "0");
    const maxAllowed = agreed.mul(d("1").plus(tolPct.div(100)));

    if (rules.payroll.payAgreedAmountOnly && amount.gt(maxAllowed)) {
      needsPermission(
        `El importe supera lo pactado (${formatMoney(ctx.collaborator.agreedAmount, ctx.collaborator.currency)}).`,
      );
    } else if (amount.lt(agreed)) {
      notes.push("El importe es menor a lo pactado.");
    }
  }

  // 4. Duplicado: mismo colaborador y mismo tipo de pago ya enviado o en curso
  if (payment.collaboratorId) {
    const origin = payment.origin ?? "payroll";
    const sent = ctx.periodPayments.some((p) => {
      if (payment.paymentId && p.id === payment.paymentId) return false;
      if (p.collaboratorId !== payment.collaboratorId) return false;
      if (!(SENT_STATES as readonly string[]).includes(p.state as PaymentState)) {
        return false;
      }
      const pOrigin = p.origin ?? "payroll";
      if (pOrigin !== origin) return false;
      if (origin === "adhoc") {
        return (
          isDec(p.amount) &&
          d(p.amount).eq(amount) &&
          (p.currency ?? payment.currency) === payment.currency
        );
      }
      return true;
    });
    if (sent) {
      block(
        origin === "adhoc"
          ? "Ya existe un pago igual enviado o en curso para esta persona."
          : "Ya existe un pago enviado o en curso para esta persona en el período.",
      );
    }
  }

  // 5. Red disponible y límites de red (sin datos de red, no se paga)
  if (ctx.networks === null) {
    block("No pude verificar las redes de Belo; no se movió dinero.");
  } else {
    const network = ctx.networks.find(
      (n) => n.addressType === payment.addressType,
    );
    if (!network) {
      block("Esa red no está disponible para la moneda.");
    } else if (!network.available) {
      block("La red elegida no está disponible ahora.");
    } else if (!isDec(network.minAmount) || !isDec(network.maxAmount)) {
      block("No pude verificar los límites de la red; no se movió dinero.");
    } else {
      if (amount.lt(d(network.minAmount))) {
        block(`El importe es menor al mínimo de la red (${network.minAmount}).`);
      }
      if (amount.gt(d(network.maxAmount))) {
        block(`El importe supera el máximo de la red (${network.maxAmount}).`);
      }
    }
  }

  // 6. Saldo suficiente (sin saldo verificable, no se paga)
  if (ctx.balances === null) {
    block("No pude verificar tu saldo; no se movió dinero.");
  } else {
    const bal = ctx.balances.find((b) => b.currency === payment.currency);
    const available = bal && isDec(bal.amount) ? d(bal.amount) : d("0");
    if (available.lt(amount)) {
      block("Falta saldo; no se movió dinero.");
    }
  }

  // 7. Dinero disponible para distribuir (saldo - reservas - compromisos)
  if (ctx.availableToDistribute === null) {
    block("No pude calcular el dinero disponible; no se movió dinero.");
  } else if (ctx.availableToDistribute !== undefined) {
    if (!isDec(ctx.availableToDistribute)) {
      block("No pude calcular el dinero disponible; no se movió dinero.");
    } else if (amount.gt(d(ctx.availableToDistribute))) {
      block(
        `Supera el dinero disponible para distribuir (${formatMoney(ctx.availableToDistribute, payment.currency)}).`,
      );
    }
  }

  // 8. Fuera de nómina sobre umbral
  if (payment.kind === "outside") {
    const threshold = rules.limits.outsidePayrollRequiresApprovalAbove;
    if (
      payment.currency === threshold.currency &&
      amount.gt(d(threshold.amount))
    ) {
      needsPermission(
        `Fuera de nómina supera el umbral de ${formatMoney(threshold.amount, threshold.currency)}.`,
      );
    }
  }

  // 9. Presupuesto mensual: un exceso se bloquea, no se pide permiso
  const cap = rules.limits.monthlyOutflowCap;
  if (cap && payment.currency === cap.currency) {
    if (!isDec(ctx.monthlyOutflowSoFar ?? null)) {
      block("No pude verificar el presupuesto mensual; no se movió dinero.");
    } else {
      const committed = d(ctx.monthlyOutflowSoFar as string);
      if (committed.plus(amount).gt(d(cap.amount))) {
        const left = d(cap.amount).minus(committed);
        block(
          `Supera el presupuesto mensual de ${formatMoney(cap.amount, cap.currency)}: quedan ${formatMoney(
            left.isNegative() ? "0" : left.toFixed(2),
            cap.currency,
          )}.`,
        );
      }
    }
  }

  return finish();
}

export type Allocation = {
  envelope: "payroll" | "taxes" | "operations" | "free";
  amount: string;
  currency: string;
};

/** Separa un cobro en sobres; el resto va a free. Redondeo a 2 decimales. */
export function allocateIncome(
  tx: { amount: string; currency: string },
  rules: Rules,
): Allocation[] {
  const total = d(tx.amount);
  const payroll = total.mul(d(rules.allocation.payroll).div(100)).toFixed(2);
  const taxes = total.mul(d(rules.allocation.taxes).div(100)).toFixed(2);
  const operations = total
    .mul(d(rules.allocation.operations).div(100))
    .toFixed(2);
  const used = d(payroll).plus(taxes).plus(operations);
  const free = total.minus(used).toFixed(2);

  return [
    { envelope: "payroll", amount: payroll, currency: tx.currency },
    { envelope: "taxes", amount: taxes, currency: tx.currency },
    { envelope: "operations", amount: operations, currency: tx.currency },
    { envelope: "free", amount: free, currency: tx.currency },
  ];
}
