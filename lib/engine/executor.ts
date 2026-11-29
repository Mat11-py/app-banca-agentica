/**
 * Único módulo autorizado a importar beloWrite.
 *
 * Cadena de custodia de un pago:
 *   motor de reglas (decide) → cotización verificada → aprobación humana
 *   vinculada a la cotización exacta → reclamo atómico → Belo ejecuta.
 *
 * Ninguna función aquí recibe importes ni destinos del cliente: todo sale de
 * la base de datos y se contrasta con la cotización.
 */
import { beloWrite } from "@/lib/belo/tools";
import { readerFor } from "@/lib/belo/gateway";
import { toUserFacingError, type UserFacingError } from "@/lib/belo/errors";
import { demoWrite } from "@/lib/demo/adapter";
import {
  canConfirm,
  mapBeloStatus,
  type PaymentState,
} from "@/lib/engine/payments";
import {
  claimPaymentState,
  getCollaborator,
  getPayment,
  isDemoUser,
  listPaymentsForRun,
  updatePayment,
  writeAudit,
} from "@/lib/db/queries";
import { evaluateStoredPayment, loadCash } from "@/lib/engine/context";
import { isoFromBelo } from "@/lib/liquidity/currencies";
import { swapQuoteHash, verifySwapPreview, type SwapQuote } from "@/lib/liquidity/fx";
import {
  claimConversion,
  getConversion,
  getLiquiditySettings,
  getObligation,
  setObligationStatus,
} from "@/lib/liquidity/queries";
import { quoteHash, summarizeStoredQuote, verifyPreview } from "@/lib/engine/quote";
import { receiptExplanation } from "@/lib/llm/explain";
import { d, formatMoney } from "@/lib/money";

export { beloWrite };

type PaymentRow = Record<string, unknown>;

function asState(value: unknown): PaymentState {
  return String(value) as PaymentState;
}

/** Error de negocio con mensaje ya apto para el usuario. */
export class PaymentError extends Error implements UserFacingError {
  moneyMoved = false;
  userMessage: string;
  nextAction: string;
  constructor(message: string, nextAction = "Revisa el pago y prepáralo de nuevo.") {
    super(message);
    this.userMessage = message;
    this.nextAction = nextAction;
  }
}

async function writerFor(userId: string) {
  return (await isDemoUser(userId)) ? demoWrite : beloWrite;
}

async function audit(
  userId: string,
  actor: "user" | "agent" | "system",
  action: string,
  paymentId: string,
  payload: Record<string, unknown> = {},
) {
  await writeAudit({ userId, actor, action, entityId: paymentId, payload });
}

function currentQuote(payment: PaymentRow) {
  return summarizeStoredQuote({
    id: String(payment.id),
    address: String(payment.address),
    address_type: String(payment.address_type),
    amount: String(payment.amount),
    currency: String(payment.currency),
    preview: payment.preview,
  });
}

/** Cotización vigente de un pago, con el hash al que se vincula la aprobación. */
export function quoteOf(payment: PaymentRow) {
  const summary = currentQuote(payment);
  return summary ? { ...summary, hash: quoteHash(summary) } : null;
}

export async function previewTransferPayment(input: {
  userId: string;
  paymentId: string;
}) {
  const payment = await getPayment(input.userId, input.paymentId);
  if (!payment) throw new PaymentError("No encontré ese pago.");

  const state = asState(payment.state);
  if (state === "FAILED_PREVIEW") {
    const reopened = await claimPaymentState(
      input.userId,
      payment.id,
      "FAILED_PREVIEW",
      { state: "READY" },
    );
    if (!reopened) throw new PaymentError("El pago cambió mientras lo preparabas.");
  } else if (state !== "READY" && state !== "QUOTE_EXPIRED") {
    throw new PaymentError("El pago no está listo para cotizar.");
  }
  const from: PaymentState = state === "FAILED_PREVIEW" ? "READY" : state;

  const decision = String(payment.rule_decision ?? "");
  const exceptionOk = Boolean(payment.exception_approved_at);
  if (decision === "BLOCK" || (decision === "NEEDS_EXCEPTION" && !exceptionOk)) {
    throw new PaymentError("Este pago no cumple tus reglas; no se cotiza.");
  }

  let preview: unknown;
  try {
    const writer = await writerFor(input.userId);
    preview = await writer.previewTransfer(input.userId, {
      address: String(payment.address),
      addressType: String(payment.address_type) as never,
      quoteAmount: d(String(payment.amount)).toFixed(2),
      currency: String(payment.currency),
    });
  } catch (err) {
    await claimPaymentState(input.userId, payment.id, from, {
      state: "FAILED_PREVIEW",
    });
    await audit(input.userId, "system", "payment.quote_failed", payment.id);
    throw toUserFacingError(err, { operation: "preview" });
  }

  const check = verifyPreview(
    {
      id: payment.id,
      address: String(payment.address),
      address_type: String(payment.address_type),
      amount: String(payment.amount),
      currency: String(payment.currency),
    },
    preview,
  );
  if (!check.ok) {
    await claimPaymentState(input.userId, payment.id, from, {
      state: "FAILED_PREVIEW",
    });
    await audit(input.userId, "system", "payment.quote_rejected", payment.id, {
      reason: check.reason,
    });
    throw new PaymentError(
      `No usé la cotización de Belo: ${check.reason} No se movió dinero.`,
      "Prepara el pago de nuevo.",
    );
  }

  const summary = { paymentId: payment.id as string, ...check.summary };
  const hash = quoteHash(summary);
  const updated = await claimPaymentState(input.userId, payment.id, from, {
    state: "QUOTED",
    preview,
    quote_expires_at: summary.expiresAt,
    belo_transaction_id: summary.previewId,
    quote_hash: hash,
    approval_hash: null,
    user_approved_at: null,
  });
  if (!updated) {
    throw new PaymentError("El pago cambió mientras se cotizaba; vuelve a prepararlo.");
  }
  await audit(input.userId, "system", "payment.quoted", payment.id, {
    previewId: summary.previewId,
    quoteHash: hash,
    amount: summary.amount,
    currency: summary.currency,
    fee: summary.feeAmount,
    totalDebit: summary.totalDebit,
    simulated: await isDemoUser(input.userId),
  });
  return updated;
}

/**
 * Aprobación humana de una cotización exacta.
 * `quoteHashSeen` es el hash de lo que el usuario vio en pantalla.
 */
export async function approvePayment(input: {
  userId: string;
  paymentId: string;
  quoteHashSeen: string;
}) {
  const payment = await getPayment(input.userId, input.paymentId);
  if (!payment) throw new PaymentError("No encontré ese pago.");

  const state = asState(payment.state);
  if (state !== "QUOTED") {
    throw new PaymentError("Este pago no está cotizado para autorizar.");
  }

  const decision = String(payment.rule_decision ?? "");
  const exceptionOk = Boolean(payment.exception_approved_at);
  if (!(decision === "ALLOW" || (decision === "NEEDS_EXCEPTION" && exceptionOk))) {
    await audit(input.userId, "system", "payment.approval_refused", payment.id, {
      reason: "rules",
    });
    throw new PaymentError("Este pago no cumple tus reglas; no se puede autorizar.");
  }

  const expires = payment.quote_expires_at
    ? new Date(String(payment.quote_expires_at))
    : null;
  if (!expires || expires <= new Date()) {
    await claimPaymentState(input.userId, payment.id, "QUOTED", {
      state: "QUOTE_EXPIRED",
    });
    await audit(input.userId, "system", "payment.quote_expired", payment.id);
    throw new PaymentError(
      "La cotización venció y no se movió dinero.",
      "Prepara el pago de nuevo y vuelve a autorizarlo.",
    );
  }

  const quote = quoteOf(payment);
  if (
    !quote ||
    quote.hash !== String(payment.quote_hash ?? "") ||
    quote.hash !== input.quoteHashSeen
  ) {
    await audit(input.userId, "user", "payment.approval_invalidated", payment.id, {
      reason: "quote_changed",
    });
    throw new PaymentError(
      "La cotización cambió desde que la viste. No se movió dinero.",
      "Revisa los datos nuevos y autoriza de nuevo.",
    );
  }

  // Revalidación con datos frescos justo antes de dar el visto bueno.
  const fresh = await evaluateStoredPayment(input.userId, payment);
  const stillOk =
    fresh.decision === "ALLOW" ||
    (fresh.decision === "NEEDS_EXCEPTION" && exceptionOk);
  if (!stillOk) {
    await claimPaymentState(input.userId, payment.id, "QUOTED", {
      state: "BLOCKED",
      rule_decision: fresh.decision,
      rule_reasons: fresh.reasons,
    });
    await audit(input.userId, "system", "payment.blocked_on_approval", payment.id, {
      reasons: fresh.reasons,
    });
    throw new PaymentError(
      fresh.reasons[0] ?? "El pago ya no cumple tus reglas.",
      "No se movió dinero. Revisa tu presupuesto o tus reglas.",
    );
  }

  const approved = await claimPaymentState(input.userId, payment.id, "QUOTED", {
    state: "USER_APPROVED",
    user_approved_at: new Date().toISOString(),
    approval_hash: quote.hash,
  });
  if (!approved) {
    throw new PaymentError("El pago cambió mientras lo autorizabas; revísalo de nuevo.");
  }
  await audit(input.userId, "user", "payment.approved", payment.id, {
    quoteHash: quote.hash,
    previewId: quote.previewId,
    amount: quote.amount,
    currency: quote.currency,
    fee: quote.feeAmount,
    totalDebit: quote.totalDebit,
    recipient: quote.address,
  });
  return approved;
}

/** El usuario rechaza un pago antes de enviarlo. No se ejecuta nada. */
export async function rejectPayment(input: { userId: string; paymentId: string }) {
  const updated = await claimPaymentState(
    input.userId,
    input.paymentId,
    ["QUOTED", "READY", "NEEDS_EXCEPTION", "QUOTE_EXPIRED", "FAILED_PREVIEW"],
    { state: "CANCELLED", approval_hash: null, user_approved_at: null },
  );
  if (!updated) {
    throw new PaymentError(
      "Este pago ya no se puede rechazar desde aquí.",
      "Revisa su estado en Actividad.",
    );
  }
  await audit(input.userId, "user", "payment.rejected_by_user", input.paymentId);
  return updated;
}

/**
 * Confirma en Belo un pago aprobado. Solo una solicitud puede adquirir el
 * derecho de ejecutar: el reclamo `USER_APPROVED → CONFIRMING` es atómico.
 */
export async function confirmPayment(input: {
  userId: string;
  paymentId: string;
}) {
  const payment = await getPayment(input.userId, input.paymentId);
  if (!payment) throw new PaymentError("No encontré ese pago.");

  const gate = canConfirm({
    state: asState(payment.state),
    quoteExpiresAt: payment.quote_expires_at as string | null,
  });
  if (!gate.ok) {
    if (gate.reason?.includes("venció") && asState(payment.state) === "USER_APPROVED") {
      await claimPaymentState(input.userId, payment.id, "USER_APPROVED", {
        state: "QUOTE_EXPIRED",
        approval_hash: null,
      });
      await audit(input.userId, "system", "payment.quote_expired", payment.id);
    }
    throw new PaymentError(
      gate.reason === "El pago no está aprobado por el usuario."
        ? "Este pago no está autorizado."
        : "La cotización venció y no se movió dinero.",
      "Prepara el pago de nuevo y vuelve a autorizarlo.",
    );
  }

  // La aprobación vale solo para la cotización exacta que el usuario vio.
  const quote = quoteOf(payment);
  if (!quote || quote.hash !== String(payment.approval_hash ?? "")) {
    await claimPaymentState(input.userId, payment.id, "USER_APPROVED", {
      state: "QUOTED",
      approval_hash: null,
      user_approved_at: null,
    });
    await audit(input.userId, "system", "payment.approval_invalidated", payment.id, {
      reason: "quote_changed_after_approval",
    });
    throw new PaymentError(
      "Los datos del pago cambiaron después de autorizarlo. No se movió dinero.",
      "Revisa la cotización nueva y autoriza de nuevo.",
    );
  }

  // Derecho exclusivo de ejecutar (H6): solo una solicitud pasa de aquí.
  const claimed = await claimPaymentState(input.userId, payment.id, "USER_APPROVED", {
    state: "CONFIRMING",
    confirm_started_at: new Date().toISOString(),
  });
  if (!claimed) {
    await audit(input.userId, "system", "payment.confirm_conflict", payment.id);
    throw new PaymentError(
      "Este pago ya se está enviando o ya se envió.",
      "Espera unos segundos y revisa su estado en Actividad.",
    );
  }

  // Duplicado: se revisa DESPUÉS de reclamar, así dos solicitudes simultáneas
  // se ven entre sí y ninguna ejecuta (falla segura).
  const siblings = await listPaymentsForRun(input.userId, String(payment.run_id));
  const duplicate = siblings.some(
    (p) =>
      p.id !== payment.id &&
      String(p.collaborator_id) === String(payment.collaborator_id) &&
      String(p.kind ?? "payroll") === String(payment.kind ?? "payroll") &&
      (payment.kind !== "adhoc" ||
        d(String(p.amount)).eq(d(String(payment.amount)))) &&
      ["CONFIRMING", "SUBMITTED", "AWAITING_BELO_APPROVAL", "PENDING", "SUCCESS", "UNKNOWN"].includes(
        String(p.state),
      ),
  );
  if (duplicate) {
    await claimPaymentState(input.userId, payment.id, "CONFIRMING", {
      state: "BLOCKED",
      rule_reasons: ["Ya existe un pago igual enviado o en curso para esta persona."],
      approval_hash: null,
    });
    await audit(input.userId, "system", "payment.duplicate_refused", payment.id);
    throw new PaymentError(
      "Ya hay un pago igual enviado o en curso para esta persona.",
      "No se movió dinero. Revisa Actividad.",
    );
  }

  let result: Record<string, unknown>;
  try {
    const writer = await writerFor(input.userId);
    result = (await writer.confirmTransfer(input.userId, {
      transactionId: quote.previewId,
    })) as Record<string, unknown>;
  } catch (err) {
    // Resultado incierto: nunca se reintenta a ciegas; se consulta a Belo.
    await claimPaymentState(input.userId, payment.id, "CONFIRMING", {
      state: "UNKNOWN",
    });
    await audit(input.userId, "system", "payment.confirm_error", payment.id, {
      message: err instanceof Error ? err.message.slice(0, 200) : "error",
    });
    throw toUserFacingError(err, { operation: "confirm" });
  }

  await claimPaymentState(input.userId, payment.id, "CONFIRMING", {
    state: "SUBMITTED",
    belo_transaction_id: quote.previewId,
    belo_status: typeof result.status === "string" ? result.status : "pending",
  });
  await audit(input.userId, "user", "payment.submitted", payment.id, {
    previewId: quote.previewId,
    beloStatus: typeof result.status === "string" ? result.status : "pending",
    simulated: await isDemoUser(input.userId),
  });

  try {
    return await refreshPaymentStatus(input.userId, payment.id);
  } catch {
    // La lectura de estado puede fallar: el pago queda SUBMITTED y se resuelve luego.
    return getPayment(input.userId, payment.id);
  }
}

const POLLABLE: PaymentState[] = [
  "CONFIRMING",
  "SUBMITTED",
  "AWAITING_BELO_APPROVAL",
  "PENDING",
  "UNKNOWN",
];

/** Lee el estado real en Belo y lo refleja. Nunca reintenta un confirm. */
export async function refreshPaymentStatus(userId: string, paymentId: string) {
  const payment = await getPayment(userId, paymentId);
  if (!payment?.belo_transaction_id) return payment;

  const current = asState(payment.state);
  if (!POLLABLE.includes(current)) return payment;
  // Un CONFIRMING reciente pertenece a la solicitud que está llamando a Belo.
  if (current === "CONFIRMING") {
    const started = payment.confirm_started_at
      ? new Date(String(payment.confirm_started_at)).getTime()
      : 0;
    if (Date.now() - started < 120_000) return payment;
  }

  const reader = await readerFor(userId);
  const tx = (await reader.getTransaction(userId, {
    transactionId: String(payment.belo_transaction_id),
  })) as Record<string, unknown>;

  const approval =
    tx.approval && typeof tx.approval === "object"
      ? String((tx.approval as { status?: string }).status ?? "")
      : null;

  const mapped = mapBeloStatus({
    status: typeof tx.status === "string" ? tx.status : null,
    approval,
  });

  // Solo avanza si Belo dice algo reconocible; un CONFIRMING viejo sin
  // respuesta clara pasa a UNKNOWN (se sigue consultando, jamás se reenvía).
  let next: PaymentState = current;
  if (mapped !== "UNKNOWN") next = mapped;
  else if (current === "CONFIRMING") next = "UNKNOWN";

  const patch: Record<string, unknown> = {
    state: next,
    belo_status: typeof tx.status === "string" ? tx.status : payment.belo_status,
    belo_approval: approval,
    receipt: tx.receipt ?? payment.receipt,
  };

  const updated = await claimPaymentState(userId, paymentId, current, patch);
  if (!updated) return getPayment(userId, paymentId);

  if (next !== current) {
    if (next === "SUCCESS") {
      await audit(userId, "system", "payment.succeeded", paymentId, {
        beloStatus: tx.status,
      });
      const collaborator = payment.collaborator_id
        ? await getCollaborator(userId, String(payment.collaborator_id))
        : null;
      const collaboratorName = collaborator?.name ?? null;
      await updatePayment(userId, paymentId, {
        explanation: receiptExplanation({
          recipient: collaboratorName ?? String(payment.address),
          address: String(payment.address),
          amount: String(payment.amount),
          currency: String(payment.currency),
          concept: payment.concept ? String(payment.concept) : null,
          decision: String(payment.rule_decision ?? ""),
          exceptionApproved: Boolean(payment.exception_approved_at),
          approvedAt: payment.user_approved_at
            ? String(payment.user_approved_at)
            : null,
          simulated: await isDemoUser(userId),
        }),
      });
    } else if (next === "FAILED") {
      await audit(
        userId,
        "system",
        approval === "rejected" || approval === "expired"
          ? "payment.rejected_in_belo"
          : "payment.failed",
        paymentId,
        { approval, beloStatus: tx.status },
      );
    } else if (next === "AWAITING_BELO_APPROVAL" || next === "PENDING") {
      await audit(userId, "system", "payment.status_changed", paymentId, {
        to: next,
      });
    }
  }
  return getPayment(userId, paymentId);
}

// ============================================================================
// Conversiones FX (Liquidez). Misma cadena de custodia que los pagos:
// motor de reglas → cotización verificada → aprobación humana ligada a la
// cotización exacta → reclamo atómico → Belo ejecuta (y pide su aprobación).
// ============================================================================

type Row = Record<string, unknown>;

function quoteFromRow(c: Row): SwapQuote | null {
  if (!c.belo_transaction_id || !c.from_amount || !c.quote_expires_at) return null;
  return {
    previewId: String(c.belo_transaction_id),
    fromCurrency: String(c.from_currency),
    fromAmount: d(String(c.from_amount)).toFixed(2),
    toCurrency: String(c.to_currency),
    toAmount: d(String(c.to_amount)).toFixed(2),
    feeAmount: c.fee_amount === null || c.fee_amount === undefined ? null : d(String(c.fee_amount)).toFixed(2),
    feeCurrency: c.fee_currency ? String(c.fee_currency) : null,
    effectiveRate: c.effective_rate ? String(c.effective_rate) : "0",
    expiresAt: new Date(String(c.quote_expires_at)).toISOString(),
  };
}

/** Hash de la cotización vigente de una conversión (lo que la persona aprueba). */
export function conversionQuoteHash(c: Row): string | null {
  const q = quoteFromRow(c);
  return q ? swapQuoteHash(String(c.id), q) : null;
}

/** Decisiones de la persona; el resto lo registra el sistema. */
const FX_USER_ACTIONS = new Set(["fx.approved", "fx.rejected_by_user", "fx.submitted"]);

async function fxAudit(userId: string, action: string, conversionId: string, payload: Row = {}) {
  await writeAudit({
    userId,
    actor: FX_USER_ACTIONS.has(action) ? "user" : "system",
    action,
    entityId: conversionId,
    payload,
  });
}

/** Reglas que debe seguir cumpliendo una conversión cotizada. Devuelve el motivo si no cumple. */
async function fxRuleViolation(userId: string, c: Row, q: SwapQuote): Promise<string | null> {
  const iso = isoFromBelo(String(c.to_currency));
  const { fxRules } = await getLiquiditySettings(userId);
  const rule = fxRules.rules.find((r) => r.currency === iso);
  if (!rule) return "Ya no hay una regla FX para esta moneda.";
  if (rule.fundingCurrency !== q.fromCurrency) {
    return `Tu regla ahora usa ${rule.fundingCurrency}, no ${q.fromCurrency}.`;
  }
  if (d(q.fromAmount).gt(d(rule.maxCoverage))) {
    return `Supera tu máximo de cobertura (${formatMoney(rule.maxCoverage, q.fromCurrency)}).`;
  }
  if (!c.priority && d(q.effectiveRate).lt(d(rule.targetRate))) {
    return `La cotización de Belo da ${d(q.effectiveRate).toFixed(4)} por ${q.fromCurrency}, por debajo de tu objetivo de ${rule.targetRate}.`;
  }
  const obligation = await getObligation(userId, String(c.obligation_id));
  if (!obligation || String(obligation.status) !== "open") {
    return "La factura ya no está pendiente.";
  }
  return null;
}

/** Fondos libres para esta conversión: el disponible de Caja sin contar esta conversión. */
async function fxFundsViolation(userId: string, c: Row, q: SwapQuote): Promise<string | null> {
  const { cash } = await loadCash(userId, {
    currency: q.fromCurrency,
    excludeConversionId: String(c.id),
  });
  if (!cash) return "No pude verificar tu saldo; no se movió dinero.";
  if (d(q.fromAmount).gt(d(cash.disponibleTrasCorrida))) {
    return `No hay saldo libre suficiente: necesitas ${formatMoney(q.fromAmount, q.fromCurrency)} y tienes ${formatMoney(cash.disponibleTrasCorrida, q.fromCurrency)} sin comprometer.`;
  }
  return null;
}

export async function previewFxConversion(input: { userId: string; conversionId: string }) {
  const { userId, conversionId } = input;
  const c = await getConversion(userId, conversionId);
  if (!c) throw new PaymentError("No encontré esa conversión.");
  if (String(c.state) !== "READY") throw new PaymentError("Esta conversión no está lista para cotizar.");

  let preview: unknown;
  try {
    const writer = await writerFor(userId);
    preview = await writer.previewSwap(userId, {
      pairCode: String(c.pair_code),
      quoteAmount: d(String(c.to_amount)).toFixed(2),
      quoteCurrency: String(c.to_currency),
      type: "SELL",
    });
  } catch (err) {
    await claimConversion(userId, conversionId, "READY", { state: "FAILED_PREVIEW" });
    await fxAudit(userId, "fx.quote_failed", conversionId);
    throw toUserFacingError(err, { operation: "preview" });
  }

  const check = verifySwapPreview({
    preview,
    fromCurrency: String(c.from_currency),
    toCurrency: String(c.to_currency),
    toAmount: d(String(c.to_amount)).toFixed(2),
  });
  if (!check.ok) {
    await claimConversion(userId, conversionId, "READY", { state: "FAILED_PREVIEW", preview });
    await fxAudit(userId, "fx.quote_rejected", conversionId, { reason: check.reason });
    throw new PaymentError(`No usé la cotización de Belo: ${check.reason} No se movió dinero.`, "Pide una cotización nueva.");
  }
  const q = check.quote;
  const quoted = {
    preview,
    belo_transaction_id: q.previewId,
    from_amount: q.fromAmount,
    effective_rate: q.effectiveRate,
    fee_amount: q.feeAmount,
    fee_currency: q.feeCurrency,
    quote_expires_at: q.expiresAt,
  };

  const violation =
    (await fxRuleViolation(userId, c, q)) ?? (await fxFundsViolation(userId, c, q));
  if (violation) {
    await claimConversion(userId, conversionId, "READY", {
      ...quoted,
      state: "BLOCKED",
      rule_reasons: [violation],
    });
    await fxAudit(userId, "fx.blocked", conversionId, { reason: violation, effectiveRate: q.effectiveRate });
    throw new PaymentError(`${violation} No se convirtió nada.`, "Revisa tus reglas FX o espera otra cotización.");
  }

  const hash = swapQuoteHash(conversionId, q);
  const updated = await claimConversion(userId, conversionId, "READY", {
    ...quoted,
    state: "QUOTED",
    quote_hash: hash,
    approval_hash: null,
  });
  if (!updated) throw new PaymentError("La conversión cambió mientras se cotizaba.");
  await fxAudit(userId, "fx.quoted", conversionId, {
    previewId: q.previewId,
    from: `${q.fromAmount} ${q.fromCurrency}`,
    to: `${q.toAmount} ${q.toCurrency}`,
    effectiveRate: q.effectiveRate,
    simulated: await isDemoUser(userId),
  });
  return updated;
}

export async function approveFxConversion(input: {
  userId: string;
  conversionId: string;
  quoteHashSeen: string;
}) {
  const { userId, conversionId } = input;
  const c = await getConversion(userId, conversionId);
  if (!c) throw new PaymentError("No encontré esa conversión.");
  if (String(c.state) !== "QUOTED") throw new PaymentError("Esta conversión no está cotizada para aprobar.");

  const q = quoteFromRow(c);
  if (!q || new Date(q.expiresAt) <= new Date()) {
    await claimConversion(userId, conversionId, "QUOTED", { state: "QUOTE_EXPIRED" });
    await fxAudit(userId, "fx.quote_expired", conversionId);
    throw new PaymentError("La cotización venció y no se convirtió nada.", "Pide una cotización nueva y vuelve a aprobarla.");
  }
  const hash = swapQuoteHash(conversionId, q);
  if (hash !== String(c.quote_hash ?? "") || hash !== input.quoteHashSeen) {
    await fxAudit(userId, "fx.approval_invalidated", conversionId, { reason: "quote_changed" });
    throw new PaymentError("La cotización cambió desde que la viste. No se convirtió nada.", "Revisa los datos nuevos y aprueba de nuevo.");
  }

  // Se reclama primero y luego se revisan fondos: dos aprobaciones simultáneas
  // se ven entre sí y, si no alcanzan ambas, ninguna sigue (falla segura).
  const approved = await claimConversion(userId, conversionId, "QUOTED", {
    state: "USER_APPROVED",
    user_approved_at: new Date().toISOString(),
    approval_hash: hash,
  });
  if (!approved) throw new PaymentError("La conversión cambió mientras la aprobabas.");

  const violation =
    (await fxRuleViolation(userId, approved, q)) ?? (await fxFundsViolation(userId, approved, q));
  if (violation) {
    await claimConversion(userId, conversionId, "USER_APPROVED", {
      state: "BLOCKED",
      approval_hash: null,
      rule_reasons: [violation],
    });
    await fxAudit(userId, "fx.blocked_on_approval", conversionId, { reason: violation });
    throw new PaymentError(`${violation} No se convirtió nada.`, "Pide una cotización nueva cuando haya fondos libres.");
  }
  await fxAudit(userId, "fx.approved", conversionId, {
    quoteHash: hash,
    from: `${q.fromAmount} ${q.fromCurrency}`,
    to: `${q.toAmount} ${q.toCurrency}`,
    effectiveRate: q.effectiveRate,
  });
  return approved;
}

export async function rejectFxConversion(input: { userId: string; conversionId: string }) {
  const updated = await claimConversion(input.userId, input.conversionId, ["READY", "QUOTED"], {
    state: "CANCELLED",
    approval_hash: null,
  });
  if (!updated) throw new PaymentError("Esta conversión ya no se puede rechazar desde aquí.");
  await fxAudit(input.userId, "fx.rejected_by_user", input.conversionId);
  return updated;
}

export async function confirmFxConversion(input: { userId: string; conversionId: string }) {
  const { userId, conversionId } = input;
  const c = await getConversion(userId, conversionId);
  if (!c) throw new PaymentError("No encontré esa conversión.");
  const gate = canConfirm({
    state: String(c.state) as PaymentState,
    quoteExpiresAt: (c.quote_expires_at as string | null) ?? null,
  });
  if (!gate.ok) {
    if (String(c.state) === "USER_APPROVED") {
      await claimConversion(userId, conversionId, "USER_APPROVED", { state: "QUOTE_EXPIRED", approval_hash: null });
      await fxAudit(userId, "fx.quote_expired", conversionId);
    }
    throw new PaymentError(
      String(c.state) === "USER_APPROVED" ? "La cotización venció y no se convirtió nada." : "Esta conversión no está aprobada.",
      "Pide una cotización nueva y vuelve a aprobarla.",
    );
  }
  const q = quoteFromRow(c);
  if (!q || swapQuoteHash(conversionId, q) !== String(c.approval_hash ?? "")) {
    await claimConversion(userId, conversionId, "USER_APPROVED", { state: "QUOTED", approval_hash: null, user_approved_at: null });
    await fxAudit(userId, "fx.approval_invalidated", conversionId, { reason: "quote_changed_after_approval" });
    throw new PaymentError("Los datos cambiaron después de aprobar. No se convirtió nada.", "Revisa la cotización y aprueba de nuevo.");
  }

  // Derecho exclusivo de ejecutar: solo una solicitud pasa de aquí.
  const claimed = await claimConversion(userId, conversionId, "USER_APPROVED", {
    state: "CONFIRMING",
    confirm_started_at: new Date().toISOString(),
  });
  if (!claimed) {
    await fxAudit(userId, "fx.confirm_conflict", conversionId);
    throw new PaymentError("Esta conversión ya se está enviando o ya se envió.", "Espera y revisa su estado.");
  }

  let result: Row;
  try {
    const writer = await writerFor(userId);
    result = (await writer.confirmSwap(userId, { transactionId: q.previewId })) as Row;
  } catch (err) {
    // Resultado incierto: nunca se reintenta a ciegas; se consulta a Belo.
    await claimConversion(userId, conversionId, "CONFIRMING", { state: "UNKNOWN" });
    await fxAudit(userId, "fx.confirm_error", conversionId, {
      message: err instanceof Error ? err.message.slice(0, 200) : "error",
    });
    throw toUserFacingError(err, { operation: "confirm" });
  }
  await claimConversion(userId, conversionId, "CONFIRMING", {
    state: "SUBMITTED",
    belo_status: typeof result.status === "string" ? result.status : "pending",
  });
  await fxAudit(userId, "fx.submitted", conversionId, {
    previewId: q.previewId,
    simulated: await isDemoUser(userId),
  });
  try {
    return await refreshFxConversion(userId, conversionId);
  } catch {
    return getConversion(userId, conversionId);
  }
}

/** Lee el estado real en Belo. Nunca reintenta una confirmación. */
export async function refreshFxConversion(userId: string, conversionId: string) {
  const c = await getConversion(userId, conversionId);
  if (!c?.belo_transaction_id) return c;
  const current = String(c.state) as PaymentState;
  if (!POLLABLE.includes(current)) return c;
  if (current === "CONFIRMING") {
    const started = c.confirm_started_at ? new Date(String(c.confirm_started_at)).getTime() : 0;
    if (Date.now() - started < 120_000) return c;
  }
  const reader = await readerFor(userId);
  const tx = (await reader.getTransaction(userId, {
    transactionId: String(c.belo_transaction_id),
  })) as Row;
  const approval =
    tx.approval && typeof tx.approval === "object"
      ? String((tx.approval as { status?: string }).status ?? "")
      : null;
  const mapped = mapBeloStatus({ status: typeof tx.status === "string" ? tx.status : null, approval });
  let next: PaymentState = current;
  if (mapped !== "UNKNOWN") next = mapped;
  else if (current === "CONFIRMING") next = "UNKNOWN";

  const updated = await claimConversion(userId, conversionId, current, {
    state: next,
    belo_status: typeof tx.status === "string" ? tx.status : c.belo_status,
    belo_approval: approval,
    receipt: tx.receipt ?? c.receipt ?? null,
  });
  if (!updated) return getConversion(userId, conversionId);
  if (next !== current) {
    if (next === "SUCCESS") {
      await setObligationStatus(userId, String(c.obligation_id), ["open"], "covered");
      await fxAudit(userId, "fx.succeeded", conversionId, { beloStatus: tx.status });
    } else if (next === "FAILED") {
      await fxAudit(
        userId,
        approval === "rejected" || approval === "expired" ? "fx.rejected_in_belo" : "fx.failed",
        conversionId,
        { approval, beloStatus: tx.status },
      );
    }
  }
  return getConversion(userId, conversionId);
}
