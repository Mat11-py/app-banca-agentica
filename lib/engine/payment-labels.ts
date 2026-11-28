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

export function ruleDecisionLabel(decision: string | null | undefined): string {
  if (decision === "ALLOW") return "Cumple";
  if (decision === "NEEDS_EXCEPTION") return "Necesita tu permiso";
  if (decision === "BLOCK") return "Bloqueado";
  return "—";
}
