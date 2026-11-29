import { formatMoney } from "@/lib/money";

/**
 * Explicaciones al usuario: plantillas determinísticas en español neutro.
 * Nada de códigos internos (ALLOW, BLOCK…) ni variantes regionales.
 */

export function decisionSentence(input: {
  decision: string | null | undefined;
  exceptionApproved?: boolean;
  reasons?: string[];
}): string {
  const { decision, exceptionApproved, reasons } = input;
  if (decision === "ALLOW") {
    return "El pago cumple tus reglas y está dentro del presupuesto.";
  }
  if (decision === "NEEDS_EXCEPTION") {
    return exceptionApproved
      ? "El pago salía de lo habitual y lo autorizaste tú como excepción."
      : (reasons?.[0] ?? "El pago necesita tu permiso antes de continuar.");
  }
  if (decision === "BLOCK") {
    return reasons?.[0] ?? "El pago no cumple tus reglas y se bloqueó.";
  }
  return "Todavía no se evaluó contra tus reglas.";
}

export function formatWhen(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("es-PE", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/Lima",
  }).format(date);
}

export type ReceiptFacts = {
  recipient: string;
  address: string;
  amount: string;
  currency: string;
  concept?: string | null;
  decision?: string | null;
  exceptionApproved?: boolean;
  approvedAt?: string | null;
  simulated?: boolean;
};

export function receiptExplanation(facts: ReceiptFacts): string {
  const parts = [
    `Enviaste ${formatMoney(facts.amount, facts.currency)} a ${facts.recipient}.`,
    facts.concept ? `Concepto: ${facts.concept}.` : null,
    decisionSentence({
      decision: facts.decision,
      exceptionApproved: facts.exceptionApproved,
    }),
    facts.approvedAt
      ? `Lo autorizaste el ${formatWhen(facts.approvedAt).replace(/\.$/, "")}.`
      : null,
    facts.simulated ? "Operación simulada: no se movió dinero real." : null,
  ];
  return parts.filter(Boolean).join(" ");
}

const NUMBER = /\d+(?:[.,]\d+)?/g;

/**
 * Cada número de la salida tiene que estar en la plantilla.
 * Si aparece uno nuevo, se queda la plantilla.
 */
export function keepIfOutputNumbersAreInTemplate(
  template: string,
  output: string,
): string {
  const allowed = new Set(template.match(NUMBER) ?? []);
  const used = output.match(NUMBER) ?? [];
  return used.every((n) => allowed.has(n)) ? output : template;
}
