import { d } from "@/lib/money";
import type { Rules } from "./rules.schema";

export type RuleDecision = "ALLOW" | "NEEDS_EXCEPTION" | "BLOCK";

export type PaymentCandidate = {
  amount: string;
  currency: string;
  address: string;
  addressType: string;
  kind: "payroll" | "outside";
  collaboratorId?: string | null;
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
  collaboratorId: string;
  state: string;
};

export type EvaluateContext = {
  collaborator: CollaboratorCtx | null;
  balances: BalanceCtx[];
  networks: NetworkCtx[];
  periodPayments: PeriodPaymentCtx[];
  /** Suma de egresos del mes en la moneda del pago (strings decimales). */
  monthlyOutflowSoFar?: string;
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

export function evaluatePayment(
  payment: PaymentCandidate,
  rules: Rules,
  ctx: EvaluateContext,
): EvaluateResult {
  const reasons: string[] = [];
  let decision: RuleDecision = "ALLOW";

  // 1. Destino registrado
  if (rules.destinations.onlyRegisteredCollaborators) {
    if (!ctx.collaborator || !ctx.collaborator.active) {
      reasons.push("El destino no es parte de tu equipo registrado.");
      decision = mergeDecision(decision, "BLOCK");
    }
  }

  // 2. Dirección coherente
  if (ctx.collaborator) {
    const sameAddress =
      ctx.collaborator.address === payment.address &&
      ctx.collaborator.addressType === payment.addressType;
    if (!sameAddress) {
      reasons.push(
        "La dirección no coincide con la registrada para ese colaborador.",
      );
      decision = mergeDecision(decision, "BLOCK");
    }
  }

  // 3. Monto vs. pactado
  if (ctx.collaborator && payment.kind === "payroll") {
    const agreed = d(ctx.collaborator.agreedAmount);
    const amount = d(payment.amount);
    const tolPct = d(rules.payroll.maxOverAgreedPct ?? "0");
    const maxAllowed = agreed.mul(d("1").plus(tolPct.div(100)));

    if (rules.payroll.payAgreedAmountOnly && amount.gt(maxAllowed)) {
      reasons.push(
        `El monto supera lo pactado (${ctx.collaborator.agreedAmount} ${ctx.collaborator.currency}).`,
      );
      decision = mergeDecision(decision, "NEEDS_EXCEPTION");
    } else if (amount.lt(agreed)) {
      reasons.push("El monto es menor a lo pactado; se permite con nota.");
    }
  }

  // 4. Duplicado
  if (payment.collaboratorId) {
    const sent = ctx.periodPayments.some(
      (p) =>
        p.collaboratorId === payment.collaboratorId &&
        ["SUBMITTED", "PENDING", "SUCCESS", "AWAITING_BELO_APPROVAL"].includes(
          p.state,
        ),
    );
    if (sent) {
      reasons.push("Ya existe un pago enviado o exitoso en este período.");
      decision = mergeDecision(decision, "BLOCK");
    }
  }

  // 5. Red disponible y montos
  const network = ctx.networks.find(
    (n) => n.addressType === payment.addressType,
  );
  if (!network) {
    reasons.push("Esa red no está disponible para la moneda.");
    decision = mergeDecision(decision, "BLOCK");
  } else if (!network.available) {
    reasons.push("La red elegida no está disponible ahora.");
    decision = mergeDecision(decision, "BLOCK");
  } else {
    const amount = d(payment.amount);
    if (amount.lt(d(network.minAmount))) {
      reasons.push(
        `El monto es menor al mínimo de la red (${network.minAmount}).`,
      );
      decision = mergeDecision(decision, "BLOCK");
    }
    if (amount.gt(d(network.maxAmount))) {
      reasons.push(
        `El monto supera el máximo de la red (${network.maxAmount}).`,
      );
      decision = mergeDecision(decision, "BLOCK");
    }
  }

  // 6. Saldo suficiente
  const bal = ctx.balances.find((b) => b.currency === payment.currency);
  const available = bal ? d(bal.amount) : d("0");
  if (available.lt(d(payment.amount))) {
    reasons.push("Falta saldo; no se movió dinero.");
    decision = mergeDecision(decision, "BLOCK");
  }

  // 7. Fuera de nómina sobre umbral
  if (payment.kind === "outside") {
    const threshold = rules.limits.outsidePayrollRequiresApprovalAbove;
    if (
      payment.currency === threshold.currency &&
      d(payment.amount).gt(d(threshold.amount))
    ) {
      reasons.push(
        `Fuera de nómina supera el umbral de ${threshold.amount} ${threshold.currency}.`,
      );
      decision = mergeDecision(decision, "NEEDS_EXCEPTION");
    }
  }

  // 8. Tope mensual
  const cap = rules.limits.monthlyOutflowCap;
  if (cap && payment.currency === cap.currency) {
    const soFar = d(ctx.monthlyOutflowSoFar ?? "0");
    if (soFar.plus(d(payment.amount)).gt(d(cap.amount))) {
      reasons.push(
        `Supera el tope mensual de egresos (${cap.amount} ${cap.currency}).`,
      );
      decision = mergeDecision(decision, "NEEDS_EXCEPTION");
    }
  }

  if (reasons.length === 0) {
    reasons.push("Cumple tus reglas.");
  }

  return { decision, reasons };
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
