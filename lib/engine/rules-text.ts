import { d, formatMoney } from "@/lib/money";
import type { Rules } from "@/lib/engine/rules.schema";

/** Reglas de la cuenta en frases (las usan Caja y el Perfil del proyecto). */
export function rulesSentences(rules: Rules): string[] {
  const { payroll, taxes, operations } = rules.allocation;
  const free = d("100").minus(d(payroll)).minus(d(taxes)).minus(d(operations)).toString();
  const cap = rules.limits.monthlyOutflowCap;
  return [
    `Cada ingreso se reparte en ${payroll}% nómina, ${taxes}% impuestos, ${operations}% operación y ${free}% libre.`,
    rules.destinations.onlyRegisteredCollaborators
      ? "Solo se paga a personas de tu equipo registrado."
      : "Se permite pagar a destinos fuera del equipo.",
    rules.payroll.payAgreedAmountOnly
      ? "Un pago por encima de lo pactado necesita tu permiso."
      : "Se permiten importes distintos a lo pactado.",
    cap
      ? `Presupuesto mensual de pagos: ${formatMoney(cap.amount, cap.currency)}. Un pago que lo exceda se bloquea.`
      : "Sin presupuesto mensual de pagos.",
  ];
}
