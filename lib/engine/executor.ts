/**
 * Único módulo autorizado a importar beloWrite.
 */
import { beloWrite } from "@/lib/belo/tools";
import { beloRead } from "@/lib/belo/tools";
import { toUserFacingError } from "@/lib/belo/errors";
import {
  canConfirm,
  canTransition,
  hasDuplicateSentPayment,
  mapBeloStatus,
  transition,
  type PaymentState,
} from "@/lib/engine/payments";
import {
  getPayment,
  listPaymentsForRun,
  updatePayment,
  writeAudit,
} from "@/lib/db/queries";

export { beloWrite };

function asState(value: string): PaymentState {
  return value as PaymentState;
}

function quoteExpiry(preview: Record<string, unknown>): string | null {
  const raw = preview.expiresAt ?? preview.expires_at;
  return typeof raw === "string" ? raw : null;
}

export async function previewTransferPayment(input: {
  userId: string;
  paymentId: string;
}) {
  const payment = await getPayment(input.userId, input.paymentId);
  if (!payment) throw new Error("Pago no encontrado");

  let state = asState(payment.state);
  if (state === "FAILED_PREVIEW") {
    state = transition("FAILED_PREVIEW", "READY");
    await updatePayment(input.userId, payment.id, { state });
  }
  if (state !== "READY" && state !== "QUOTE_EXPIRED") {
    throw new Error("El pago no está listo para cotizar");
  }

  try {
    const preview = (await beloWrite.previewTransfer(input.userId, {
      address: payment.address,
      addressType: payment.address_type as never,
      quoteAmount: String(payment.amount),
      currency: payment.currency,
    })) as Record<string, unknown>;

    const expiresAt = quoteExpiry(preview);
    const quoted = transition(state, "QUOTED");

    const updated = await updatePayment(input.userId, payment.id, {
      state: quoted,
      preview,
      quote_expires_at: expiresAt,
      belo_transaction_id:
        typeof preview.id === "string" ? preview.id : payment.belo_transaction_id,
    });

    await writeAudit({
      userId: input.userId,
      actor: "system",
      action: "payment.quoted",
      payload: { paymentId: payment.id },
    });

    return updated;
  } catch (err) {
    await updatePayment(input.userId, payment.id, {
      state: "FAILED_PREVIEW",
    });
    throw toUserFacingError(err, { operation: "preview" });
  }
}

export async function markUserApproved(input: {
  userId: string;
  paymentId: string;
  previewIdSeen: string;
}) {
  const payment = await getPayment(input.userId, input.paymentId);
  if (!payment) throw new Error("Pago no encontrado");

  if (asState(payment.state) === "QUOTED") {
    const expires = payment.quote_expires_at
      ? new Date(payment.quote_expires_at)
      : null;
    if (!expires || expires <= new Date()) {
      await updatePayment(input.userId, payment.id, {
        state: transition("QUOTED", "QUOTE_EXPIRED"),
      });
      throw new Error("La cotización venció; hay que re-cotizar.");
    }
  } else {
    throw new Error("El pago no está cotizado para aprobar.");
  }

  const preview = (payment.preview ?? {}) as Record<string, unknown>;
  const previewId =
    typeof preview.id === "string" ? preview.id : payment.belo_transaction_id;
  if (!previewId || previewId !== input.previewIdSeen) {
    throw new Error(
      "La cotización no coincide con la que viste; pedí una nueva.",
    );
  }

  return updatePayment(input.userId, payment.id, {
    state: transition("QUOTED", "USER_APPROVED"),
    user_approved_at: new Date().toISOString(),
  });
}

export async function confirmPayment(input: {
  userId: string;
  paymentId: string;
  previewIdSeen: string;
}) {
  const payment = await getPayment(input.userId, input.paymentId);
  if (!payment) throw new Error("Pago no encontrado");

  const gate = canConfirm({
    state: asState(payment.state),
    quoteExpiresAt: payment.quote_expires_at,
  });
  if (!gate.ok) {
    if (gate.reason?.includes("venció") && asState(payment.state) === "USER_APPROVED") {
      await updatePayment(input.userId, payment.id, {
        state: "QUOTE_EXPIRED",
      });
    }
    throw new Error(gate.reason ?? "No se puede confirmar");
  }

  const preview = (payment.preview ?? {}) as Record<string, unknown>;
  const previewId =
    typeof preview.id === "string" ? preview.id : payment.belo_transaction_id;
  if (!previewId || previewId !== input.previewIdSeen) {
    throw new Error(
      "La cotización no coincide con la que viste; pedí una nueva.",
    );
  }

  const siblings = await listPaymentsForRun(input.userId, payment.run_id);
  if (
    hasDuplicateSentPayment(
      siblings
        .filter((p) => p.id !== payment.id)
        .map((p) => ({
          collaboratorId: String(p.collaborator_id),
          state: asState(String(p.state)),
        })),
      String(payment.collaborator_id),
    )
  ) {
    throw new Error(
      "Ya hay un pago enviado para ese colaborador en este período.",
    );
  }

  try {
    const result = (await beloWrite.confirmTransfer(input.userId, {
      transactionId: previewId,
    })) as Record<string, unknown>;

    await updatePayment(input.userId, payment.id, {
      state: transition("USER_APPROVED", "SUBMITTED"),
      belo_transaction_id: previewId,
      belo_status:
        typeof result.status === "string" ? result.status : "pending",
    });

    await writeAudit({
      userId: input.userId,
      actor: "user",
      action: "payment.submitted",
      payload: { paymentId: payment.id },
    });

    return await refreshPaymentStatus(input.userId, payment.id);
  } catch (err) {
    await updatePayment(input.userId, payment.id, { state: "UNKNOWN" });
    throw toUserFacingError(err, { operation: "confirm" });
  }
}

export async function refreshPaymentStatus(userId: string, paymentId: string) {
  const payment = await getPayment(userId, paymentId);
  if (!payment?.belo_transaction_id) return payment;

  const tx = (await beloRead.getTransaction(userId, {
    transactionId: payment.belo_transaction_id,
  })) as Record<string, unknown>;

  const approval =
    tx.approval && typeof tx.approval === "object"
      ? String((tx.approval as { status?: string }).status ?? "")
      : null;

  const mapped = mapBeloStatus({
    status: typeof tx.status === "string" ? tx.status : null,
    approval,
  });

  const current = asState(String(payment.state));
  let next: PaymentState = current;
  if (canTransition(current, mapped)) {
    next = transition(current, mapped);
  } else if (
    ["SUBMITTED", "UNKNOWN", "AWAITING_BELO_APPROVAL", "PENDING"].includes(
      current,
    )
  ) {
    next = mapped;
  }

  const patch: Record<string, unknown> = {
    state: next,
    belo_status:
      typeof tx.status === "string" ? tx.status : payment.belo_status,
    belo_approval: approval,
    receipt: tx.receipt ?? payment.receipt,
  };

  if (next === "SUCCESS" && !payment.explanation) {
    const { deterministicReceiptExplanation, polishExplanation } = await import(
      "@/lib/llm/explain"
    );
    const template = deterministicReceiptExplanation({
      destination: String(payment.address),
      amount: String(payment.amount),
      currency: String(payment.currency),
      rule: payment.rule_decision ? String(payment.rule_decision) : undefined,
      approvedBy: "vos",
    });
    patch.explanation = await polishExplanation(template);
  }

  return updatePayment(userId, paymentId, patch);
}
