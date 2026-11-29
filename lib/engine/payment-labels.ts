/** Etiquetas visibles al usuario (sin nombres de tools ni estados internos crudos). */
export function paymentStateLabel(state: string, simulated = false): string {
  const belo = simulated ? "Esperando aprobación en Belo (simulada)" : "Esperando tu aprobación en Belo";
  switch (state) {
    case "QUOTED":
      return "Listo para autorizar";
    case "READY":
    case "DRAFT":
      return "Preparando";
    case "NEEDS_EXCEPTION":
      return "Necesita tu permiso";
    case "BLOCKED":
      return "Bloqueado";
    case "USER_APPROVED":
      return "Autorizado, falta enviar";
    case "CONFIRMING":
    case "SUBMITTED":
      return "Enviando a Belo";
    case "AWAITING_BELO_APPROVAL":
    case "PENDING":
      return belo;
    case "UNKNOWN":
      return "Verificando con Belo";
    case "SUCCESS":
      return simulated ? "Completado (simulado)" : "Completado";
    case "FAILED":
      return "Rechazado o fallido";
    case "FAILED_PREVIEW":
      return "No se pudo cotizar";
    case "CANCELLED":
      return "Rechazado por ti";
    case "QUOTE_EXPIRED":
      return "Cotización vencida";
    default:
      return state;
  }
}

export type StatusTone = "neutral" | "primary" | "ok" | "warn" | "danger";

export function paymentStateTone(state: string): StatusTone {
  switch (state) {
    case "QUOTED":
    case "READY":
      return "primary";
    case "NEEDS_EXCEPTION":
    case "QUOTE_EXPIRED":
    case "UNKNOWN":
      return "warn";
    case "BLOCKED":
    case "FAILED":
    case "FAILED_PREVIEW":
      return "danger";
    case "SUCCESS":
      return "ok";
    default:
      return "neutral";
  }
}

export function ruleDecisionLabel(decision: string | null | undefined): string {
  if (decision === "ALLOW") return "Cumple";
  if (decision === "NEEDS_EXCEPTION") return "Necesita tu permiso";
  if (decision === "BLOCK") return "Bloqueado";
  return "—";
}

export function ruleDecisionTone(
  decision: string | null | undefined,
): StatusTone {
  if (decision === "ALLOW") return "ok";
  if (decision === "NEEDS_EXCEPTION") return "warn";
  if (decision === "BLOCK") return "danger";
  return "neutral";
}

/** Estados en los que Belo (o la simulación) todavía puede cambiar el resultado. */
export const IN_FLIGHT_UI_STATES = [
  "CONFIRMING",
  "SUBMITTED",
  "AWAITING_BELO_APPROVAL",
  "PENDING",
  "UNKNOWN",
];

/** Tipo de movimiento de Belo en términos de producto. */
export function txTypeLabel(type: string | null | undefined): string {
  switch (type) {
    case "deposit":
      return "Cobro recibido";
    case "withdrawal":
      return "Retiro";
    case "swap":
      return "Conversión";
    case "transfer":
      return "Pago enviado";
    case "pix_payout":
      return "Retiro por Pix";
    default:
      return "Movimiento";
  }
}

export function txStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "success":
      return "Completado";
    case "pending":
    case "awaiting_approval":
      return "Pendiente";
    case "failed":
      return "Falló";
    default:
      return "Sin estado";
  }
}

export function txStatusTone(status: string | null | undefined): StatusTone {
  switch (status) {
    case "success":
      return "ok";
    case "pending":
    case "awaiting_approval":
      return "primary";
    case "failed":
      return "danger";
    default:
      return "neutral";
  }
}

const AUDIT_LABELS: Record<string, string> = {
  "payment.proposed": "El agente preparó el pago",
  "payment.evaluated": "Evaluado con tus reglas",
  "payment.quoted": "Cotización de Belo verificada",
  "payment.quote_failed": "No se pudo obtener la cotización",
  "payment.quote_rejected": "Cotización descartada por no coincidir",
  "payment.quote_expired": "La cotización venció",
  "payment.exception_approved": "Autorizaste la excepción",
  "payment.exception_refused": "Excepción rechazada por las reglas",
  "payment.amount_reset_to_agreed": "Importe fijado al monto pactado",
  "payment.approved": "Autorizaste el pago",
  "payment.approval_invalidated": "La aprobación se invalidó porque cambió la cotización",
  "payment.approval_refused": "Autorización rechazada por las reglas",
  "payment.blocked_on_approval": "Bloqueado al revisar de nuevo tus reglas",
  "payment.submitted": "Enviado a Belo",
  "payment.confirm_conflict": "Se evitó un segundo envío simultáneo",
  "payment.confirm_error": "Belo no respondió con claridad",
  "payment.duplicate_refused": "Se evitó un pago duplicado",
  "payment.status_changed": "Belo actualizó el estado",
  "payment.succeeded": "Completado",
  "payment.failed": "Falló en Belo",
  "payment.rejected_in_belo": "Rechazado o vencido en la app de Belo",
  "payment.rejected_by_user": "Lo rechazaste",
  "rules.activated": "Activaste una versión de tus reglas",
  "rules.suggestion_accepted": "Aceptaste una sugerencia de regla",
  "rules.suggestion_dismissed": "Descartaste una sugerencia de regla",
  "distribution.accepted": "Aceptaste una distribución",
  "distribution.dismissed": "Descartaste una distribución",
  "agent.proposal_blocked": "El sistema bloqueó una solicitud al agente",
  "agent.override_attempt": "Se intentó saltar tus reglas",
  "agent.injection_blocked": "Se bloqueó una instrucción que intentaba cambiar reglas o mover dinero",
  "settlement.injection_blocked": "Se bloqueó un reporte con instrucciones no autorizadas",
  "settlement.prepared": "El agente preparó un plan de liquidación",
  "settlement.accepted": "Aceptaste un plan de liquidación",
  "settlement.discarded": "Descartaste un plan de liquidación",
  "project.policy_activated": "Activaste una versión de la política del proyecto",
  "project.setup_saved": "Guardaste los datos del proyecto",
  "project.ledger_linked": "Un pago desde Reparto quedó vinculado al proyecto",
  "project.ledger_confirmed": "Asignaste un movimiento al proyecto",
  "project.ledger_dismissed": "Marcaste un movimiento como fuera del proyecto",
  "demo.started": "Empezó la demo",
  "fx.proposed": "El agente preparó una conversión",
  "fx.quoted": "Cotización de conversión verificada",
  "fx.quote_failed": "No se pudo cotizar la conversión",
  "fx.quote_rejected": "Cotización de conversión descartada por no coincidir",
  "fx.quote_expired": "La cotización de conversión venció",
  "fx.blocked": "Conversión bloqueada por tus reglas o tu saldo",
  "fx.blocked_on_approval": "Conversión bloqueada al revisar de nuevo",
  "fx.approval_invalidated": "La aprobación se invalidó porque cambió la cotización",
  "fx.approved": "Aprobaste una conversión",
  "fx.rejected_by_user": "Rechazaste una conversión",
  "fx.submitted": "Conversión enviada a Belo",
  "fx.confirm_conflict": "Se evitó una segunda conversión simultánea",
  "fx.confirm_error": "Belo no respondió con claridad a la conversión",
  "fx.succeeded": "Conversión completada",
  "fx.failed": "La conversión falló en Belo",
  "fx.rejected_in_belo": "Conversión rechazada o vencida en la app de Belo",
  "fx.obligation_created": "Registraste una factura en moneda local",
  "fx.obligation_cancelled": "Anulaste una factura en moneda local",
  "fx.rules_saved": "Guardaste tus reglas FX",
  "liquidity.rules_saved": "Guardaste tus reglas de liquidez",
  "yield.proposed": "El agente propuso destinar un excedente a rendimiento",
  "yield.redeem_proposed": "El agente propuso un rescate",
  "yield.allocated": "Aprobaste destinar fondos a rendimiento",
  "yield.redeem_requested": "Aprobaste un rescate",
  "yield.redeemed": "El rescate terminó",
  "yield.rejected": "Rechazaste una propuesta de liquidez",
  "yield.blocked": "Propuesta de liquidez bloqueada: el excedente cambió",
};

export function auditLabel(action: string): string {
  return AUDIT_LABELS[action] ?? action;
}
