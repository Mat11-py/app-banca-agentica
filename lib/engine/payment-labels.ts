/** Etiquetas visibles al usuario (sin nombres de tools ni estados internos crudos). */
export function paymentStateLabel(state: string): string {
  switch (state) {
    case "QUOTED":
    case "READY":
      return "Listo para aprobar";
    case "NEEDS_EXCEPTION":
      return "Necesita tu permiso";
    case "BLOCKED":
      return "Bloqueado";
    case "USER_APPROVED":
    case "SUBMITTED":
    case "AWAITING_BELO_APPROVAL":
    case "PENDING":
    case "UNKNOWN":
      return "Esperando tu aprobación en Belo";
    case "SUCCESS":
      return "Enviado";
    case "FAILED":
    case "FAILED_PREVIEW":
      return "Falló: no se movió dinero";
    case "CANCELLED":
      return "Cancelado";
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
      return "Enviado";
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
