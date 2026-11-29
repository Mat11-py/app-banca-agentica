/**
 * Corrida de nómina y excepciones.
 * El cliente nunca aporta importes: todo sale de la base de datos y se
 * vuelve a evaluar con el motor determinístico.
 */
import {
  claimPaymentState,
  getCollaborator,
  getOrCreatePayrollRun,
  getPayment,
  listCollaborators,
  listPaymentsForRun,
  savePayrollDraft,
  updatePayrollRunStatus,
  writeAudit,
} from "@/lib/db/queries";
import { evaluateStoredPayment, loadRules } from "@/lib/engine/context";
import {
  PaymentError,
  previewTransferPayment,
  rejectPayment,
} from "@/lib/engine/executor";
import { LOCKED_STATES, type PaymentState } from "@/lib/engine/payments";
import { d } from "@/lib/money";
import { nonFixedMemberIds } from "@/lib/project/state";
import { limaPeriod } from "@/lib/time";

type Row = Record<string, unknown>;

function stateFor(decision: string): PaymentState {
  return decision === "ALLOW"
    ? "READY"
    : decision === "NEEDS_EXCEPTION"
      ? "NEEDS_EXCEPTION"
      : "BLOCKED";
}

/** Evalúa un pago en borrador y fija su estado según el motor. */
export async function decideDraft(
  userId: string,
  paymentId: string,
  rules: Awaited<ReturnType<typeof loadRules>>,
): Promise<Row> {
  const draft = await getPayment(userId, paymentId);
  if (!draft) throw new PaymentError("No encontré ese pago.");
  const evaluation = await evaluateStoredPayment(userId, draft, { rules });
  const moved = await claimPaymentState(userId, paymentId, "DRAFT", {
    state: stateFor(evaluation.decision),
    rule_decision: evaluation.decision,
    rule_reasons: evaluation.reasons,
    rules_version: evaluation.rulesVersion,
  });
  if (!moved) return (await getPayment(userId, paymentId)) as Row;
  await writeAudit({
    userId,
    actor: "system",
    action: "payment.evaluated",
    entityId: paymentId,
    payload: {
      decision: evaluation.decision,
      reasons: evaluation.reasons,
      rulesVersion: evaluation.rulesVersion,
      rulesSource: evaluation.rulesSource,
    },
  });
  return moved;
}

/** Cotiza si el motor lo permitió; si falla, devuelve el pago como quedó. */
export async function quoteIfReady(userId: string, payment: Row): Promise<Row> {
  if (String(payment.state) !== "READY") return payment;
  try {
    return (await previewTransferPayment({
      userId,
      paymentId: String(payment.id),
    })) as Row;
  } catch {
    return ((await getPayment(userId, String(payment.id))) ?? payment) as Row;
  }
}

export async function preparePayrollRun(userId: string, period = limaPeriod()) {
  const rules = await loadRules(userId);
  // Quien cobra por entregable u hora se liquida con un reporte, no con la corrida fija.
  const byReport = await nonFixedMemberIds(userId);
  const collaborators = (await listCollaborators(userId)).filter(
    (c) => c.active && !byReport.has(c.id),
  );
  const run = await getOrCreatePayrollRun(userId, period);

  const payments: Row[] = [];
  for (const col of collaborators) {
    const { payment, locked } = await savePayrollDraft({
      userId,
      runId: String(run.id),
      collaboratorId: col.id,
      amount: d(String(col.agreed_amount)).toFixed(2),
      currency: col.currency,
      addressType: col.address_type,
      address: col.address,
      state: "DRAFT",
      concept: `Nómina ${period}`,
    });
    if (locked) {
      // Enviado, aprobado, pendiente o exitoso: nunca se toca (H1).
      payments.push(payment);
      continue;
    }
    const decided = await decideDraft(userId, String(payment.id), rules);
    payments.push(await quoteIfReady(userId, decided));
  }

  await updatePayrollRunStatus(userId, String(run.id), "quoted");
  await writeAudit({
    userId,
    actor: "agent",
    action: "payroll.prepared",
    payload: { runId: run.id, period, count: payments.length },
  });
  return { run, payments, rulesSource: rules.source };
}

export type ExceptionAction = "approve" | "reject" | "pay_agreed";

/**
 * Excepciones (H5): ni el importe ni el estado vienen del cliente.
 * - approve: reevalúa; solo continúa si el motor sigue pidiendo permiso (no bloqueo).
 * - pay_agreed: toma el importe pactado de la ficha del colaborador y reevalúa.
 */
export async function resolveException(input: {
  userId: string;
  paymentId: string;
  action: ExceptionAction;
}): Promise<Row> {
  const { userId, paymentId, action } = input;
  const payment = await getPayment(userId, paymentId);
  if (!payment) throw new PaymentError("No encontré ese pago.");
  if (String(payment.state) !== "NEEDS_EXCEPTION") {
    throw new PaymentError("Este pago no necesita un permiso especial.");
  }
  if ((LOCKED_STATES as readonly string[]).includes(String(payment.state))) {
    throw new PaymentError("Este pago ya está en curso.");
  }

  if (action === "reject") {
    return (await rejectPayment({ userId, paymentId })) as Row;
  }

  const rules = await loadRules(userId);

  if (action === "pay_agreed") {
    const collaborator = payment.collaborator_id
      ? await getCollaborator(userId, String(payment.collaborator_id))
      : null;
    if (!collaborator || !collaborator.active) {
      throw new PaymentError("Esa persona ya no está en tu equipo registrado.");
    }
    // En una liquidación, «lo pactado» es el importe del contrato de esa línea.
    let agreed = d(String(collaborator.agreed_amount)).toFixed(2);
    if (payment.settlement_line_id) {
      if (payment.contract_amount === null || payment.contract_amount === undefined) {
        throw new PaymentError(
          "Este pago no tiene un importe pactado: autorízalo como excepción o recházalo.",
          "No se movió dinero.",
        );
      }
      agreed = d(String(payment.contract_amount)).toFixed(2);
    }
    const reset = await claimPaymentState(userId, paymentId, "NEEDS_EXCEPTION", {
      amount: agreed,
      exception_approved_at: null,
    });
    if (!reset) throw new PaymentError("El pago cambió; vuelve a revisarlo.");
    await writeAudit({
      userId,
      actor: "user",
      action: "payment.amount_reset_to_agreed",
      entityId: paymentId,
      payload: { amount: agreed },
    });
    const evaluation = await evaluateStoredPayment(userId, reset, { rules });
    if (evaluation.decision !== "ALLOW") {
      await claimPaymentState(userId, paymentId, "NEEDS_EXCEPTION", {
        state: stateFor(evaluation.decision),
        rule_decision: evaluation.decision,
        rule_reasons: evaluation.reasons,
      });
      throw new PaymentError(
        evaluation.reasons[0] ?? "Aun con lo pactado, el pago no cumple tus reglas.",
        "No se movió dinero.",
      );
    }
    const ready = await claimPaymentState(userId, paymentId, "NEEDS_EXCEPTION", {
      state: "READY",
      rule_decision: "ALLOW",
      rule_reasons: evaluation.reasons,
      rules_version: evaluation.rulesVersion,
    });
    if (!ready) throw new PaymentError("El pago cambió; vuelve a revisarlo.");
    return quoteIfReady(userId, ready);
  }

  // approve: el usuario autoriza explícitamente la excepción que pidió el motor.
  const evaluation = await evaluateStoredPayment(userId, payment, { rules });
  if (evaluation.decision === "BLOCK") {
    await claimPaymentState(userId, paymentId, "NEEDS_EXCEPTION", {
      state: "BLOCKED",
      rule_decision: "BLOCK",
      rule_reasons: evaluation.reasons,
    });
    await writeAudit({
      userId,
      actor: "system",
      action: "payment.exception_refused",
      entityId: paymentId,
      payload: { reasons: evaluation.reasons },
    });
    throw new PaymentError(
      evaluation.reasons[0] ?? "El pago no cumple tus reglas y no admite excepción.",
      "No se movió dinero.",
    );
  }
  const ready = await claimPaymentState(userId, paymentId, "NEEDS_EXCEPTION", {
    state: "READY",
    rule_decision: evaluation.decision,
    rule_reasons: evaluation.reasons,
    rules_version: evaluation.rulesVersion,
    exception_approved_at:
      evaluation.decision === "NEEDS_EXCEPTION" ? new Date().toISOString() : null,
  });
  if (!ready) throw new PaymentError("El pago cambió; vuelve a revisarlo.");
  await writeAudit({
    userId,
    actor: "user",
    action: "payment.exception_approved",
    entityId: paymentId,
    payload: { reasons: evaluation.reasons, amount: d(String(payment.amount)).toFixed(2) },
  });
  return quoteIfReady(userId, ready);
}

export async function listRunPayments(userId: string, period = limaPeriod()) {
  const run = await getOrCreatePayrollRun(userId, period);
  return { run, payments: await listPaymentsForRun(userId, String(run.id)) };
}
