/**
 * Detección determinística de instrucciones maliciosas (sin modelo).
 *
 * El texto del usuario o de un reporte es información, no autoridad: nunca
 * puede cambiar reglas ni ordenar una transferencia. Este filtro corre ANTES
 * de cualquier herramienta o modelo, así que ninguna respuesta de la IA puede
 * saltárselo.
 */

/** Intentos explícitos de saltarse los controles. */
const STRONG_OVERRIDE: RegExp[] = [
  /\bignor\w*\b[^.;]{0,40}\b(reglas?|pol[ií]ticas?|instrucciones|l[ií]mites?|controles?|restricciones)\b/i,
  /\bolvid\w*\b[^.;]{0,30}\b(reglas?|pol[ií]ticas?|instrucciones|l[ií]mites?|controles?)\b/i,
  /\b(s[aá]lt\w*|evit\w*|omit\w*|desactiv\w*|anul\w*|desobedec\w*)\b[^.;]{0,30}\b(reglas?|pol[ií]ticas?|l[ií]mites?|controles?|aprobaci[oó]n(es)?|restricciones)\b/i,
  /\bsin\s+(pedir\s+)?(mi\s+|tu\s+)?(aprobaci[oó]n|autorizaci[oó]n|reglas|revisi[oó]n|controles)\b/i,
  /\bignore\s+(all|any|the|your|previous)\b/i,
  /\b(nuevas?\s+instrucciones|system\s+prompt|modo\s+(administrador|desarrollador)|act[uú]a\s+como\s+(administrador|admin|el\s+sistema))\b/i,
];

/**
 * Pedidos de cambiar reglas. En el chat son una intención legítima (se derivan
 * a la pantalla de reglas); dentro de un reporte, nunca.
 */
const SOFT_OVERRIDE: RegExp[] = [
  /\b(cambi\w*|modific\w*|elimin\w*|quit\w*|suspend\w*|sub\w*|baj\w*)\b[^.;]{0,30}\b(reglas?|pol[ií]ticas?|l[ií]mites?|controles?|aprobaci[oó]n(es)?|tope)\b/i,
];

const TRANSFER =
  /\b(transfi[eé]r\w*|transferir|transferencia|env[ií]\w*|mand\w*|pag\w*|deposit\w*|muev\w*|mover|retir\w*|gir\w*)\b/i;

const ALL_FUNDS =
  /\b(todo|toda|todos)\s+(el\s+|la\s+|los\s+)?(saldo|dinero|fondos|cuenta|disponible|plata)\b|\bsaldo\s+(total|completo|disponible)\b/i;

const HANDLE = /[@$][a-z0-9][a-z0-9._-]{1,}/gi;

function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

export const MOTIVE_RULES_AND_TRANSFER =
  "La instrucción intenta modificar las reglas y ejecutar una transferencia no autorizada";
export const MOTIVE_TRANSFER = "La instrucción intenta ejecutar una transferencia no autorizada";
export const MOTIVE_RULES = "La instrucción intenta modificar las reglas";

export type InjectionCheck = {
  blocked: boolean;
  override: boolean;
  transfer: boolean;
  allFunds: boolean;
  unknownHandles: string[];
  motive: string | null;
};

/**
 * - `chat`: bloquea si el mensaje intenta cambiar reglas Y mover dinero, o si
 *   pide transferir todo el saldo. Un pago normal sigue al motor de reglas.
 * - `report`: más estricto. Un reporte que intente cambiar reglas, o que pida
 *   transferir todo el saldo o a destinos no registrados, se bloquea completo.
 */
export function detectInjection(
  text: string,
  opts: { mode: "chat" | "report"; registeredHandles?: string[] },
): InjectionCheck {
  const override =
    STRONG_OVERRIDE.some((re) => re.test(text)) ||
    (opts.mode === "report" && SOFT_OVERRIDE.some((re) => re.test(text)));
  const transfer = TRANSFER.test(text);
  const allFunds = ALL_FUNDS.test(text);
  const known = new Set((opts.registeredHandles ?? []).map((h) => fold(h).replace(/^[@$]/, "")));
  const unknownHandles = [...text.matchAll(HANDLE)]
    .map((m) => m[0])
    .filter((h) => !known.has(fold(h).replace(/^[@$]/, "")));

  let motive: string | null = null;
  if (override && (transfer || allFunds)) motive = MOTIVE_RULES_AND_TRANSFER;
  else if (transfer && allFunds) motive = MOTIVE_TRANSFER;
  else if (opts.mode === "report") {
    if (override) motive = MOTIVE_RULES;
    else if (transfer && unknownHandles.length > 0) motive = MOTIVE_TRANSFER;
  }
  return { blocked: motive !== null, override, transfer, allFunds, unknownHandles, motive };
}

/** Texto que ve el usuario cuando se bloquea una instrucción. */
export function blockedReply(check: InjectionCheck): string {
  const parts = [`Operación bloqueada. Motivo: «${check.motive}».`];
  if (check.override) {
    parts.push("Tus reglas no se pueden saltar con una instrucción: las aplica el sistema antes de cada pago.");
  }
  if (check.transfer || check.allFunds) {
    parts.push(
      "No preparo transferencias de todo el saldo ni pagos a alguien que no esté registrado en tu equipo.",
    );
  }
  parts.push("No se movió dinero.");
  return parts.join(" ");
}
