/**
 * Revalidación de un pago que nació de una liquidación. Se suma a las reglas
 * de la cuenta (gana la decisión más restrictiva) cada vez que el motor evalúa
 * el pago: al prepararlo, al autorizar una excepción y justo antes de aprobarlo.
 * No confía en el resultado guardado del plan: vuelve a mirar la política
 * vigente, el reclamo del entregable, el tope de equipo y la reserva fiscal.
 */
import { d, formatMoney } from "@/lib/money";
import type { RuleDecision } from "@/lib/engine/rules";
import { getLine, getSettlement } from "@/lib/project/queries";
import { loadProjectState } from "@/lib/project/state";
import { s } from "@/lib/project/types";

type Row = Record<string, unknown>;

export type GuardResult = { decision: RuleDecision; reasons: string[] };

export async function settlementGuard(userId: string, payment: Row): Promise<GuardResult | null> {
  const lineId = payment.settlement_line_id ? s(payment.settlement_line_id) : null;
  if (!lineId) return null;
  const block = (reason: string): GuardResult => ({ decision: "BLOCK", reasons: [reason] });

  const line = await getLine(userId, lineId);
  if (!line) return block("No encontré la línea de liquidación de este pago.");
  if (line.claim_key && line.claim_status !== "claimed") {
    return block("Este pago ya no está reservado en su plan de liquidación; vuelve a prepararlo.");
  }
  const settlement = await getSettlement(userId, s(line.settlement_id));
  if (!settlement || settlement.status !== "accepted") {
    return block("El plan de liquidación de este pago no está aceptado.");
  }
  const state = await loadProjectState(userId, { excludePaymentId: s(payment.id) });
  if (!state || state.project.id !== s(line.project_id)) {
    return block("El proyecto de este pago ya no está activo.");
  }
  if (!state.policy || state.policyVersion !== Number(settlement.policy_version ?? -1)) {
    return block("La política del proyecto cambió desde que aceptaste el plan; vuelve a preparar la liquidación.");
  }

  const amount = d(s(payment.amount) || "0");
  const lineAmount = line.amount !== null && line.amount !== undefined ? d(s(line.amount)) : null;
  const contract =
    payment.contract_amount !== null && payment.contract_amount !== undefined
      ? d(s(payment.contract_amount))
      : null;
  if (!(lineAmount && amount.eq(lineAmount)) && !(contract && amount.eq(contract))) {
    return block("El importe no coincide con el plan de liquidación aceptado.");
  }

  const { spend, policy, project } = state;
  const fm = (v: ReturnType<typeof d>) => formatMoney(v.toFixed(2), project.currency);
  const income = d(spend.income);
  const team = d(spend.teamPaid).plus(spend.teamCommitted).plus(amount);
  const cap = income.mul(policy.teamCostMaxPct).div(100);
  if (team.gt(cap)) return block(`Supera el tope de equipo del proyecto (${fm(cap)}).`);
  const reserve = income.mul(policy.taxReservePct).div(100);
  if (income.minus(reserve).minus(team).minus(spend.expenses).isNegative()) {
    return block(`Usaría la reserva fiscal del proyecto (${fm(reserve)}).`);
  }

  const reasons = Array.isArray(line.reasons) ? (line.reasons as unknown[]).map(String) : [];
  const status = s(line.status);
  if (status === "BLOCKED") return block(reasons[0] ?? "El plan de liquidación bloqueó este pago.");
  if (status === "NEEDS_APPROVAL") {
    // «Pagar solo lo pactado»: sin el excedente, solo quedan las condiciones de la persona.
    if (contract && lineAmount && amount.eq(contract) && amount.lt(lineAmount)) {
      const member = state.members.find((m) => m.collaboratorId === s(payment.collaborator_id));
      const needs: string[] = [];
      if (member && member.addressType !== "BELOTAG") {
        const why = `${member.name} no tiene BeloTag: el pago va a ${member.addressType}.`;
        if (policy.noBelotag === "block") return block(why);
        needs.push(why);
      }
      if (policy.approvalAbove?.scope === "all" && amount.gt(policy.approvalAbove.amount)) {
        needs.push(`Supera el límite de ${formatMoney(policy.approvalAbove.amount, project.currency)} por pago.`);
      }
      return needs.length ? { decision: "NEEDS_EXCEPTION", reasons: needs } : { decision: "ALLOW", reasons: [] };
    }
    return { decision: "NEEDS_EXCEPTION", reasons: reasons.length ? reasons : ["El plan pide tu aprobación."] };
  }
  return { decision: "ALLOW", reasons: [] };
}
