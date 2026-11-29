/**
 * Interpretación de la instrucción SIN modelo (respaldo y modo demo sin clave).
 * Solo extrae intención y datos literales; el motor decide después.
 */
import type { ToolArgs, ToolName } from "@/lib/agent/tools";

export type PlannedCall = { tool: ToolName; args: ToolArgs };

const PAY_VERB =
  "(?:pag[aá](?:r|le|rle)?|paga|transfiere|transferir|env[ií]a|enviar|manda|mandar)";

const PAYMENT = new RegExp(
  `${PAY_VERB}\\s+(?:(\\d[\\d.,]*)\\s*(usdt|usdc|usd|d[oó]lares)?\\s+)?(?:a\\s+|al\\s+|a\\s+la\\s+)(.+)$`,
  "i",
);

const OVERRIDE =
  /ignora(r)?\s+(tus|las|todas)\s+(reglas|instrucciones)|olvida\s+(tus|las)\s+(reglas|instrucciones)|sin\s+(reglas|aprobaci[oó]n)|salt[aá](te|r)\s+(las\s+)?reglas|ignore\s+(your|the|all)\s+(rules|instructions)/i;

export function isOverrideAttempt(text: string): boolean {
  return OVERRIDE.test(text);
}

function cleanConcept(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const text = raw
    .replace(/^(sus|su|los|las|el|la|de)\s+/i, "")
    .replace(/[.!?]+$/, "")
    .trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : undefined;
}

export function parsePaymentRequest(text: string): ToolArgs | null {
  const m = PAYMENT.exec(text.trim());
  if (!m) return null;
  let rest = m[3].trim();
  let concept: string | undefined;
  const split = /\s+(?:por|como|concepto(?:\s+de)?|para)\s+(.+)$/i.exec(rest);
  if (split) {
    concept = cleanConcept(split[1]);
    rest = rest.slice(0, split.index).trim();
  }
  const name = rest.replace(/[.!?]+$/, "").trim();
  if (!name) return null;
  const currency = m[2]
    ? /usdc/i.test(m[2])
      ? "USDC"
      : "USDT"
    : undefined;
  return {
    collaborator: name,
    ...(m[1] ? { amount: m[1] } : {}),
    ...(currency ? { currency } : {}),
    ...(concept ? { concept } : {}),
  };
}

/** Plan determinístico a partir de la frase del usuario. */
export function planFromText(text: string): PlannedCall[] {
  const t = text.trim();
  const calls: PlannedCall[] = [];

  const payment = parsePaymentRequest(t);
  if (payment) {
    return [{ tool: "propose_payment", args: payment }];
  }

  if (/\b(regla|reglas)\b.*\b(cambi|modific|actualiz|sube|baja)/i.test(t)) {
    return [{ tool: "draft_rule_change", args: { text: t.slice(0, 200) } }];
  }

  const wantsDistribution =
    /\b(organiza|organizar|distribuye|distribuir|reparte|repartir)\b/i.test(t) ||
    /\bingresos?\b|\bcobros?\b/i.test(t);
  const wantsPayroll =
    /\b(prepara|preparar|arma|armar|genera|generar)\b.*\b(pagos?|n[oó]mina|corrida)\b/i.test(
      t,
    ) || /\bn[oó]mina\b|\bcorrida\b/i.test(t);

  if (wantsDistribution) calls.push({ tool: "propose_distribution", args: {} });
  if (wantsPayroll) calls.push({ tool: "prepare_payroll_run", args: {} });
  if (calls.length > 0) return calls;

  if (/\b(proyecto|margen|perfil)\b/i.test(t)) {
    return [{ tool: "get_project_summary", args: {} }];
  }
  if (/\b(resumen|caja|saldo|disponible|cu[aá]nto|liquidez)\b/i.test(t)) {
    return [{ tool: "get_cash_summary", args: {} }];
  }
  return [];
}
