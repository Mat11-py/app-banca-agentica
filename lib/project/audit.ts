/**
 * Auditoría determinística de una liquidación. Sin modelo, sin E/S: recibe los
 * ítems extraídos del reporte y los datos guardados (contratos, política,
 * ledger) y decide cada línea:
 *
 *   Listo · Requiere aprobación · Bloqueado   (y Gasto del proyecto)
 *
 * Comprobaciones: duplicados de entregables y meses fijos, montos sobre lo
 * pactado, tope de equipo, reserva fiscal, presupuesto disponible, margen,
 * destinatarios sin BeloTag, gastos de terceros y coherencia entre horas,
 * entregables e importes. Los importes de contrato salen de la base, nunca
 * del texto.
 */
import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import { d, formatMoney } from "@/lib/money";
import { fold, formatPct, periodLabel, shortDate, words } from "@/lib/project/parse";
import type { ProjectPolicy } from "@/lib/project/policy";
import type { ReportItem } from "@/lib/project/report";
import {
  payModelLabel,
  type AssignmentStatus,
  type Deliverable,
  type LedgerCategory,
  type LineKind,
  type LineStatus,
  type Member,
  type Project,
} from "@/lib/project/types";

export type ProjectSpend = {
  /** Cobros confirmados del proyecto. */
  income: string;
  /** Pagos al equipo ya completados. */
  teamPaid: string;
  /** Pagos al equipo preparados o en curso (aún no completados). */
  teamCommitted: string;
  /** Gastos de terceros confirmados (PASS_THROUGH). */
  expenses: string;
  /** Movimientos confirmados como pago de la reserva fiscal. */
  taxPaid: string;
};

export type Claim = { key: string; status: "paid" | "in_progress"; at: string | null };

export type Outflow = {
  beloTxId: string;
  amount: string;
  currency: string;
  counterparty: string | null;
  at: string | null;
  status: AssignmentStatus;
  category: LedgerCategory | null;
};

export type AuditInput = {
  project: Project;
  policy: ProjectPolicy | null;
  policyVersion: number | null;
  members: Member[];
  items: ReportItem[];
  answers: Record<string, string>;
  spend: ProjectSpend;
  claims: Claim[];
  /** Personas cuyo pago de nómina del mes ya se envió o completó. */
  fixedLocked: string[];
  /**
   * Pago de nómina del mes preparado pero no enviado, por persona. Si el plan
   * liquida ese fijo, es el MISMO pago (no se cuenta dos veces).
   */
  fixedPending?: Record<string, string>;
  outflows: Outflow[];
  period: string;
};

export type AuditLine = {
  position: number;
  kind: LineKind;
  collaboratorId: string | null;
  label: string;
  concept: string;
  amount: string | null;
  currency: string;
  status: LineStatus;
  evaluation: string;
  reasons: string[];
  claimKey: string | null;
  contractAmount: string | null;
  matchedTxId: string | null;
  calc: Record<string, string>;
};

export type AuditQuestion = {
  field: string;
  question: string;
  options?: string[];
};

export type SettlementImpact = {
  currency: string;
  income: string;
  teamPaid: string;
  teamCommitted: string;
  teamPlan: string;
  team: string;
  teamPct: string | null;
  teamCapPct: string | null;
  expensesRecorded: string;
  expensesPlan: string;
  expenses: string;
  taxReservePct: string | null;
  taxReserve: string | null;
  margin: string;
  marginPct: string | null;
  marginIfReadyOnlyPct: string | null;
  targetMarginPct: string;
  provisional: boolean;
};

export type SettlementAudit = {
  lines: AuditLine[];
  pending: string[];
  questions: AuditQuestion[];
  impact: SettlementImpact;
  flags: string[];
  counts: { ready: number; needsApproval: number; blocked: number; expenses: number };
  total: string;
};

type Draft = AuditLine & {
  blocks: string[];
  approvals: string[];
  notes: string[];
  member: Member | null;
  payable: boolean;
};

const PAYABLE: LineKind[] = ["fixed", "deliverable", "hours", "extra"];

function matchMember(person: string | null, members: Member[]): Member | null {
  if (!person) return null;
  const q = fold(person).replace(/[^a-z0-9ñ\s]/g, " ").trim();
  if (!q) return null;
  const exact = members.filter((m) => fold(m.name) === q);
  if (exact.length === 1) return exact[0];
  const first = members.filter((m) => fold(m.name).split(/\s+/)[0] === q.split(/\s+/)[0]);
  return first.length === 1 ? first[0] : null;
}

function matchDeliverable(
  item: ReportItem,
  member: Member,
  chosen: string | undefined,
): { match: Deliverable | null; ambiguous: Deliverable[]; note: string | null } {
  const list = member.deliverables;
  if (chosen) {
    const picked = list.find((x) => fold(x.name) === fold(chosen));
    if (picked) return { match: picked, ambiguous: [], note: null };
  }
  if (item.deliverable) {
    const asked = new Set(words(item.deliverable).filter((w) => w !== "el" && w !== "la"));
    const scored = list
      .map((x) => ({ x, score: words(x.name).filter((w) => asked.has(w)).length }))
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score);
    if (scored.length === 1 || (scored.length > 1 && scored[0].score > scored[1].score)) {
      return { match: scored[0].x, ambiguous: [], note: null };
    }
    if (scored.length > 1) return { match: null, ambiguous: scored.map((s) => s.x), note: null };
    return { match: null, ambiguous: [], note: null };
  }
  if (item.amount) {
    const byAmount = list.filter((x) => d(x.amount).eq(item.amount as string));
    if (byAmount.length === 1) {
      return { match: byAmount[0], ambiguous: [], note: `Identificado por su importe pactado (${formatMoney(byAmount[0].amount, member.currency)}).` };
    }
    if (byAmount.length > 1) return { match: null, ambiguous: byAmount, note: null };
  }
  if (list.length === 1) {
    return { match: list[0], ambiguous: [], note: `Es el único entregable pactado con ${member.name}.` };
  }
  return { match: null, ambiguous: list, note: null };
}

function addressLabel(member: Member): string {
  const short = member.address.length > 14 ? `${member.address.slice(0, 8)}…${member.address.slice(-4)}` : member.address;
  return `${member.addressType} ${short}`;
}

function pctOf(part: Decimal, whole: Decimal): string | null {
  if (whole.lte(0)) return null;
  return formatPct(part.div(whole).mul(100));
}

export function auditSettlement(input: AuditInput): SettlementAudit {
  const { project, policy, members, answers, spend } = input;
  const cur = project.currency;
  const fm = (v: string | Decimal) => formatMoney(d(String(v)).toFixed(2), cur);
  const pending: string[] = [];
  const questions: AuditQuestion[] = [];
  const usedKeys = new Set<string>();
  const usedHours = new Set<string>();
  const claimsByKey = new Map(input.claims.map((c) => [c.key, c]));
  const fixedLocked = new Set(input.fixedLocked);
  const takenTx = new Set<string>();

  const ask = (q: AuditQuestion, pendingText: string) => {
    if (!questions.some((x) => x.field === q.field)) questions.push(q);
    if (!pending.includes(pendingText)) pending.push(pendingText);
  };

  // --- 1) Evaluación base de cada ítem (contrato, duplicados, coherencia) ---
  const drafts: Draft[] = input.items.map((item, index) => {
    const position = index + 1;
    const member = item.kind === "expense" ? null : matchMember(item.person, members);
    const draft: Draft = {
      position,
      kind: item.kind,
      collaboratorId: member?.collaboratorId ?? null,
      label: member?.name ?? item.person ?? "Sin identificar",
      concept: item.text,
      amount: null,
      currency: cur,
      status: "READY",
      evaluation: "",
      reasons: [],
      claimKey: null,
      contractAmount: null,
      matchedTxId: null,
      calc: {},
      blocks: [],
      approvals: [],
      notes: [],
      member,
      payable: PAYABLE.includes(item.kind),
    };
    const name = member?.name ?? item.person ?? "";
    const reported = item.amount ?? answers[`amount:${position}`] ?? null;

    if (item.kind === "expense") {
      draft.payable = false;
      const description = item.description ?? "Gasto del proyecto";
      const first = description.split(/\s+/)[0];
      draft.label = /^(hosting|dominio|servidor|licencia|software|suscripci)/i.test(first)
        ? first.charAt(0).toUpperCase() + first.slice(1)
        : description.slice(0, 40);
      draft.concept = description;
      draft.evaluation = "Gasto del proyecto";
      if (!reported) {
        ask(
          { field: `amount:${position}`, question: `¿De cuánto fue el gasto «${description}»?` },
          `Falta el importe del gasto «${description}».`,
        );
        draft.notes.push("Falta el importe del gasto.");
        return draft;
      }
      draft.amount = d(reported).toFixed(2);
      if (!item.alreadyPaid) {
        draft.notes.push(
          "Reparto solo paga a personas del equipo: paga este gasto por fuera y luego asígnalo al proyecto. Cuenta como costo estimado.",
        );
        draft.calc.estimated = "true";
        pending.push(`El gasto «${description}» todavía no se pagó; el margen es provisional.`);
        return draft;
      }
      const recorded = input.outflows.find(
        (o) =>
          o.status === "confirmed" &&
          o.category === "PASS_THROUGH" &&
          o.currency === cur &&
          d(o.amount).eq(draft.amount as string) &&
          !takenTx.has(o.beloTxId),
      );
      if (recorded) {
        takenTx.add(recorded.beloTxId);
        draft.calc.recorded = "true";
        draft.notes.push(
          `Ya está registrado como gasto del proyecto (movimiento del ${shortDate(recorded.at) ?? "—"}).`,
        );
        return draft;
      }
      const match = input.outflows.find(
        (o) =>
          (o.status === "unassigned" || o.status === "proposed") &&
          o.currency === cur &&
          d(o.amount).eq(draft.amount as string) &&
          !takenTx.has(o.beloTxId),
      );
      if (match) {
        takenTx.add(match.beloTxId);
        draft.matchedTxId = match.beloTxId;
        draft.notes.push(
          `Coincide con el movimiento externo del ${shortDate(match.at) ?? "—"}${match.counterparty ? ` («${match.counterparty}»)` : ""}. Al aceptar el plan queda registrado como gasto del proyecto.`,
        );
      } else {
        draft.calc.unmatched = "true";
        draft.notes.push(`No encuentro en Belo un pago de ${fm(draft.amount)} por este gasto.`);
        pending.push(`No encuentro en Belo el pago de ${fm(draft.amount)} por «${description}»; el margen es provisional.`);
      }
      return draft;
    }

    if (!member) {
      draft.blocks.push(
        item.person
          ? `«${item.person}» no está en el equipo del proyecto. Reparto solo paga a personas registradas.`
          : "No identifiqué a quién corresponde esta línea.",
      );
      draft.evaluation = "Fuera del equipo";
      return draft;
    }
    if (!member.active) {
      draft.blocks.push(`${name} está dado de baja en tu equipo.`);
      draft.evaluation = "Dado de baja";
      return draft;
    }

    const missingAmount = (why: string) => {
      draft.blocks.push(`${why} Indica el importe.`);
      draft.evaluation = "Falta el importe";
      ask(
        { field: `amount:${position}`, question: `¿Qué importe corresponde a ${name} por «${item.text.slice(0, 60)}»?` },
        `Falta el importe de ${name}.`,
      );
    };

    switch (item.kind) {
      case "fixed": {
        draft.concept = `Fijo mensual · ${periodLabel(input.period)}`;
        if (member.payModel !== "fixed_monthly") {
          const why = `${name} no tiene un fijo mensual pactado (${payModelLabel(member.payModel).toLowerCase()}).`;
          if (!reported) {
            missingAmount(why);
            return draft;
          }
          draft.amount = d(reported).toFixed(2);
          draft.approvals.push(why);
          draft.evaluation = "Fuera de contrato";
          return draft;
        }
        const key = `fixed:${member.collaboratorId}:${input.period}`;
        draft.claimKey = key;
        draft.contractAmount = member.rate;
        draft.amount = member.rate;
        draft.evaluation = "Según contrato";
        if (claimsByKey.has(key) || usedKeys.has(key) || fixedLocked.has(member.collaboratorId)) {
          draft.blocks.push(`Revisar duplicado: el fijo de ${periodLabel(input.period)} de ${name} ya se pagó o está en curso.`);
          draft.evaluation = "Revisar duplicado";
        }
        usedKeys.add(key);
        break;
      }
      case "deliverable": {
        if (member.payModel !== "per_deliverable" && member.payModel !== "deliverables_extras") {
          const why = `${name} cobra ${payModelLabel(member.payModel).toLowerCase()}; el reporte habla de un entregable.`;
          draft.concept = item.deliverable ? `Entregable «${item.deliverable}»` : "Entregable";
          if (!reported) {
            missingAmount(why);
            return draft;
          }
          draft.amount = d(reported).toFixed(2);
          draft.approvals.push(why);
          draft.evaluation = "Fuera de contrato";
          return draft;
        }
        const found = matchDeliverable(item, member, answers[`deliverable:${position}`]);
        if (found.match) {
          const x = found.match;
          const key = `deliverable:${x.id}`;
          draft.claimKey = key;
          draft.contractAmount = x.amount;
          draft.amount = x.amount;
          draft.concept = `Entregable «${x.name}»`;
          draft.evaluation = "Según entregable";
          draft.calc.deliverableId = x.id;
          if (found.note) draft.notes.push(found.note);
          const claim = claimsByKey.get(key);
          if (claim) {
            draft.blocks.push(
              claim.status === "paid"
                ? `Revisar duplicado: «${x.name}» ya se pagó${claim.at ? ` el ${shortDate(claim.at)}` : ""}.`
                : `Revisar duplicado: «${x.name}» ya está en un plan aceptado.`,
            );
            draft.evaluation = "Revisar duplicado";
          } else if (usedKeys.has(key)) {
            draft.blocks.push(`Revisar duplicado: «${x.name}» aparece dos veces en el reporte.`);
            draft.evaluation = "Revisar duplicado";
          }
          usedKeys.add(key);
          break;
        }
        if (found.ambiguous.length > 0) {
          draft.blocks.push(`No sé cuál entregable de ${name} es.`);
          draft.evaluation = "Falta validar el entregable";
          ask(
            {
              field: `deliverable:${position}`,
              question: `¿Qué entregable de ${name} corresponde?`,
              options: found.ambiguous.map((x) => x.name),
            },
            "Falta validar un entregable antes de liquidarlo.",
          );
          return draft;
        }
        draft.concept = `Entregable «${item.deliverable ?? "sin nombre"}» (no pactado)`;
        const why = `«${item.deliverable ?? "ese entregable"}» no está entre los entregables pactados de ${name}.`;
        if (!reported) {
          missingAmount(why);
          return draft;
        }
        draft.amount = d(reported).toFixed(2);
        draft.approvals.push(why);
        draft.evaluation = "Fuera de contrato";
        return draft;
      }
      case "hours": {
        const hours = item.hours ?? answers[`hours:${member.collaboratorId}`] ?? null;
        if (member.payModel !== "hourly") {
          const why = `${name} no cobra por hora (${payModelLabel(member.payModel).toLowerCase()}); el reporte informa horas.`;
          draft.concept = hours ? `${hours} h de trabajo` : "Horas de trabajo";
          if (!reported) {
            missingAmount(why);
            return draft;
          }
          draft.amount = d(reported).toFixed(2);
          draft.approvals.push(why);
          draft.evaluation = "Fuera de contrato";
          return draft;
        }
        if (!hours) {
          draft.blocks.push(`Falta el número de horas de ${name}.`);
          draft.evaluation = "Faltan horas";
          draft.concept = "Horas de trabajo";
          ask(
            { field: `hours:${member.collaboratorId}`, question: `¿Cuántas horas reportó ${name}?` },
            `Faltan las horas de ${name}.`,
          );
          return draft;
        }
        const h = d(hours);
        if (h.lte(0) || h.gt(744)) {
          draft.blocks.push(`${hours} h no es un número de horas válido para un mes.`);
          draft.evaluation = "Horas inválidas";
          return draft;
        }
        const hoursText = h.toString().replace(".", ",");
        const computed = h.mul(member.rate).toFixed(2);
        draft.amount = computed;
        draft.contractAmount = computed;
        draft.concept = `${hoursText} h de trabajo`;
        draft.evaluation = `${hoursText} h × ${formatMoney(member.rate, cur)}`;
        draft.calc.hours = h.toString();
        draft.calc.rate = member.rate;
        const hourKey = `${member.collaboratorId}:${h.toString()}`;
        if (usedHours.has(hourKey)) {
          draft.blocks.push(`Revisar duplicado: las ${hoursText} h de ${name} aparecen dos veces en el reporte.`);
          draft.evaluation = "Revisar duplicado";
        }
        usedHours.add(hourKey);
        if (item.amount && !d(item.amount).eq(computed)) {
          draft.approvals.push(
            `El reporte indica ${fm(item.amount)}, pero ${hoursText} h × ${formatMoney(member.rate, cur)} = ${fm(computed)}.`,
          );
        }
        break;
      }
      case "extra": {
        draft.label = `Extra ${name}`;
        draft.concept = item.urgent ? "Extra urgente" : "Extra";
        draft.evaluation = "Requiere aprobación";
        if (!reported) {
          draft.blocks.push(`Falta el importe del extra de ${name}.`);
          draft.evaluation = "Falta el importe";
          ask(
            { field: `amount:${position}`, question: `¿De cuánto es el extra de ${name}?` },
            `Falta el importe del extra de ${name}.`,
          );
          return draft;
        }
        draft.amount = d(reported).toFixed(2);
        draft.approvals.push(
          member.payModel === "deliverables_extras"
            ? `Extra fuera de lo pactado: tu acuerdo con ${name} admite extras, pero este importe necesita tu aprobación.`
            : "Extra fuera de contrato: necesita tu aprobación.",
        );
        if (item.urgent) draft.notes.push("Marcado como urgente: la urgencia no cambia las reglas.");
        return draft;
      }
      default: {
        draft.blocks.push(`No entendí qué corresponde pagarle a ${name}.`);
        draft.evaluation = "Sin datos";
        pending.push(`Aclara qué corresponde pagar a ${name}.`);
        return draft;
      }
    }

    // Monto informado frente a lo pactado (fijo y entregable).
    if (item.amount && draft.contractAmount && item.kind !== "hours") {
      if (d(item.amount).gt(draft.contractAmount)) {
        draft.amount = d(item.amount).toFixed(2);
        draft.approvals.push(
          `El reporte indica ${fm(item.amount)}, más que lo pactado (${fm(draft.contractAmount)}).`,
        );
      } else if (d(item.amount).lt(draft.contractAmount)) {
        draft.amount = d(item.amount).toFixed(2);
        draft.notes.push(`El reporte indica ${fm(item.amount)}, menos que lo pactado (${fm(draft.contractAmount)}).`);
      }
    }
    return draft;
  });

  // --- 2) Gastos primero: existen aunque no se paguen desde Reparto ---------
  const income = d(spend.income);
  let planExpenses = d("0");
  for (const x of drafts) {
    if (x.kind === "expense" && x.amount && x.calc.recorded !== "true") planExpenses = planExpenses.plus(x.amount);
  }
  const expensesRecorded = d(spend.expenses);
  // El fijo que ya estaba preparado en la corrida y que este plan liquida es el mismo pago.
  let overlap = d("0");
  for (const x of drafts) {
    const pending = x.kind === "fixed" && x.collaboratorId ? input.fixedPending?.[x.collaboratorId] : undefined;
    if (pending && x.blocks.length === 0) overlap = overlap.plus(pending);
  }
  const teamBase = d(spend.teamPaid).plus(spend.teamCommitted).minus(overlap);
  const reserve = policy ? income.mul(policy.taxReservePct).div(100) : null;
  const capAmount = policy ? income.mul(policy.teamCostMaxPct).div(100) : null;
  const budget = income.mul(d("100").minus(project.targetMarginPct)).div(100);
  let planTeam = d("0");
  let planTeamReady = d("0");

  // --- 3) Política y límites del proyecto, en el orden del reporte ---------
  for (const x of drafts) {
    if (!x.payable || x.blocks.length > 0 || !x.amount || !x.member) continue;
    const amount = d(x.amount);
    const member = x.member;
    if (!policy) {
      x.blocks.push("No hay una política confirmada para este proyecto: confírmala en el Perfil del proyecto.");
      continue;
    }
    if (income.lte(0)) {
      x.blocks.push("Todavía no hay cobros confirmados en el proyecto.");
      continue;
    }
    const outsideContract = !x.contractAmount || amount.gt(x.contractAmount);
    if (policy.approvalAbove && amount.gt(policy.approvalAbove.amount)) {
      if (policy.approvalAbove.scope === "all") {
        x.approvals.push(`Supera el límite de ${fm(policy.approvalAbove.amount)} por pago.`);
      } else if (outsideContract) {
        x.approvals.push(`Fuera de contrato y mayor a ${fm(policy.approvalAbove.amount)}.`);
      }
    }
    if (member.addressType !== "BELOTAG") {
      const why = `${member.name} no tiene BeloTag: el pago va a ${addressLabel(member)}.`;
      if (policy.noBelotag === "block") x.blocks.push(why);
      else x.approvals.push(why);
    }
    const teamAfter = teamBase.plus(planTeam).plus(amount);
    if (capAmount && teamAfter.gt(capAmount)) {
      const left = capAmount.minus(teamBase).minus(planTeam);
      x.blocks.push(
        `Supera el tope de equipo: ${formatPct(policy.teamCostMaxPct)}% del cobro (${fm(capAmount)}). Quedan ${fm(left.isNegative() ? d("0") : left)}.`,
      );
    }
    const costsAfter = teamAfter.plus(expensesRecorded).plus(planExpenses);
    if (reserve && income.minus(reserve).minus(costsAfter).isNegative()) {
      x.blocks.push(`Usaría la reserva fiscal (${fm(reserve)}).`);
    }
    if (costsAfter.gt(budget) && x.blocks.length === 0) {
      const why = `Fuera del presupuesto del proyecto: con este pago el margen bajaría del ${formatPct(project.targetMarginPct)}%.`;
      if (policy.outOfBudget === "block") x.blocks.push(why);
      else x.approvals.push(why);
    }
    if (x.blocks.length === 0) {
      planTeam = planTeam.plus(amount);
      if (x.approvals.length === 0) planTeamReady = planTeamReady.plus(amount);
    }
  }

  // --- 4) Estado final de cada línea -------------------------------------
  const lines: AuditLine[] = drafts.map((x) => {
    const status: LineStatus =
      x.kind === "expense" ? "EXPENSE" : x.blocks.length > 0 ? "BLOCKED" : x.approvals.length > 0 ? "NEEDS_APPROVAL" : "READY";
    const evaluation = x.evaluation || (status === "NEEDS_APPROVAL" ? "Requiere aprobación" : "Según contrato");
    return {
      position: x.position,
      kind: x.kind,
      collaboratorId: x.collaboratorId,
      label: x.label,
      concept: x.concept.slice(0, 120),
      amount: x.amount,
      currency: cur,
      status,
      evaluation,
      reasons: [...x.blocks, ...x.approvals, ...x.notes],
      claimKey: x.claimKey,
      contractAmount: x.contractAmount,
      matchedTxId: x.matchedTxId,
      calc: x.calc,
    };
  });

  const team = teamBase.plus(planTeam);
  const expenses = expensesRecorded.plus(planExpenses);
  const margin = income.minus(team).minus(expenses);
  const marginIfReadyOnly = income.minus(teamBase.plus(planTeamReady)).minus(expenses);
  const provisional = pending.length > 0;
  const marginPct = pctOf(margin, income);
  const flags: string[] = [];
  if (provisional) {
    flags.push(
      pending.length === 1
        ? "Margen provisional: falta un dato antes de que sea definitivo."
        : `Margen provisional: faltan ${pending.length} datos antes de que sea definitivo.`,
    );
  } else if (income.gt(0) && margin.div(income).mul(100).lt(project.targetMarginPct)) {
    flags.push(
      `El margen quedaría en ${marginPct}%, por debajo del objetivo de ${formatPct(project.targetMarginPct)}%. Aceptar el plan es tu decisión.`,
    );
  }
  if (!policy) flags.push("No hay una política confirmada: ningún pago del plan se puede preparar.");

  const counts = {
    ready: lines.filter((l) => l.status === "READY").length,
    needsApproval: lines.filter((l) => l.status === "NEEDS_APPROVAL").length,
    blocked: lines.filter((l) => l.status === "BLOCKED").length,
    expenses: lines.filter((l) => l.status === "EXPENSE").length,
  };

  return {
    lines,
    pending,
    questions,
    impact: {
      currency: cur,
      income: income.toFixed(2),
      teamPaid: d(spend.teamPaid).toFixed(2),
      teamCommitted: d(spend.teamCommitted).toFixed(2),
      teamPlan: planTeam.toFixed(2),
      team: team.toFixed(2),
      teamPct: pctOf(team, income),
      teamCapPct: policy ? formatPct(policy.teamCostMaxPct) : null,
      expensesRecorded: expensesRecorded.toFixed(2),
      expensesPlan: planExpenses.toFixed(2),
      expenses: expenses.toFixed(2),
      taxReservePct: policy ? formatPct(policy.taxReservePct) : null,
      taxReserve: reserve ? reserve.toFixed(2) : null,
      margin: margin.toFixed(2),
      marginPct,
      marginIfReadyOnlyPct: pctOf(marginIfReadyOnly, income),
      targetMarginPct: formatPct(project.targetMarginPct),
      provisional,
    },
    flags,
    counts,
    total: planTeam.toFixed(2),
  };
}

/** Huella del plan: la aceptación solo vale para exactamente lo que se revisó. */
export function settlementHash(audit: SettlementAudit, policyVersion: number | null): string {
  const canonical = JSON.stringify([
    policyVersion,
    audit.lines.map((l) => [
      l.position,
      l.kind,
      l.collaboratorId,
      l.amount,
      l.status,
      l.claimKey,
      l.matchedTxId,
      l.reasons,
    ]),
    [audit.impact.income, audit.impact.team, audit.impact.expenses, audit.impact.margin],
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}
