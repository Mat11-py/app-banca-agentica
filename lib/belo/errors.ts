export type UserFacingError = {
  moneyMoved: boolean;
  userMessage: string;
  nextAction: string;
};

type BeloLikeError = {
  code?: string;
  hint?: string;
  message?: string;
  type?: string;
};

export function toUserFacingError(
  err: unknown,
  ctx: { operation: "read" | "preview" | "confirm" },
): UserFacingError {
  const raw = (err ?? {}) as BeloLikeError;
  const code = typeof raw.code === "string" ? raw.code : "";
  const message =
    typeof raw.message === "string"
      ? raw.message
      : err instanceof Error
        ? err.message
        : "Algo falló al hablar con tu cuenta";

  if (
    /permission|scope|forbidden|unauthorized|not.?authorized/i.test(
      `${code} ${message}`,
    )
  ) {
    return {
      moneyMoved: false,
      userMessage:
        "No tenemos permiso suficiente en tu cuenta de Belo para esta acción.",
      nextAction: "Reconecta con Belo y marca los permisos necesarios.",
    };
  }

  if (/expired|quote/i.test(`${code} ${message}`)) {
    return {
      moneyMoved: false,
      userMessage: "La cotización venció y no se movió dinero.",
      nextAction: "Pide una cotización nueva y vuelve a aprobarla.",
    };
  }

  if (ctx.operation === "preview") {
    return {
      moneyMoved: false,
      userMessage: "No se pudo armar la cotización. No se movió dinero.",
      nextAction: "Revisa el destino y el monto, y prueba de nuevo.",
    };
  }

  if (ctx.operation === "confirm") {
    return {
      moneyMoved: true,
      userMessage:
        "La operación pudo haber quedado a medias. No asumas el resultado.",
      nextAction: "Revisa el estado del movimiento en la app antes de reintentar.",
    };
  }

  return {
    moneyMoved: false,
    userMessage: "No pudimos completar la consulta a tu cuenta.",
    nextAction: "Prueba de nuevo en unos segundos.",
  };
}
