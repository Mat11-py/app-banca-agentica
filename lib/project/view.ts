/**
 * Perfil del proyecto, listo para mostrar. Todas las cifras salen del estado
 * guardado (lib/project/state.ts) y cada frase ejecutiva solo aparece si los
 * datos la respaldan.
 */
import Decimal from "decimal.js";
import { listAllocations, listCollaborators, listRecentAudit } from "@/lib/db/queries";
import { loadRules } from "@/lib/engine/context";
import { auditLabel } from "@/lib/engine/payment-labels";
import { rulesSentences } from "@/lib/engine/rules-text";
import { formatWhen } from "@/lib/llm/explain";
import { d, formatMoney } from "@/lib/money";
import { formatPct, shortDate } from "@/lib/project/parse";
import { ALWAYS_RULES, policySentences } from "@/lib/project/policy";
import { policyHistory, type PolicyVersionView } from "@/lib/project/policy-service";
import { getActiveProject, listProjectLines, listSettlements } from "@/lib/project/queries";
import { loadDraftSettlement, type SettlementView } from "@/lib/project/settlement";
import { isProjectPayment, loadProjectState } from "@/lib/project/state";
import {
  categoryLabel,
  payModelLabel,
  s,
  type LedgerCategory,
  type LedgerEntry,
  type Member,
  type PayModel,
  type Project,
} from "@/lib/project/types";
import { isInLimaPeriod, limaPeriod } from "@/lib/time";

export type MemberCard = {
  collaboratorId: string;
  name: string;
  country: string | null;
  modality: string;
  payModel: PayModel;
  condition: string;
  hasBelotag: boolean;
  paymentMethod: string;
  rate: string;
  currency: string;
  deliverables: Array<{ name: string; amount: string; status: string }>;
  work: Array<{ label: string; amount: string | null; status: string; at: string | null }>;
  history: Array<{ label: string; amount: string; at: string | null }>;
};

export type LedgerItem = {
  id: string;
  direction: "in" | "out";
  amount: string;
  currency: string;
  counterparty: string | null;
  concept: string | null;
  category: LedgerCategory | null;
  categoryLabel: string;
  status: LedgerEntry["status"];
  statusLabel: string;
  sourceLabel: string;
  question: string | null;
  at: string | null;
  beloTxId: string;
};

export type ProfileView = {
  project: Project & { statusLabel: string };
  figures: {
    currency: string;
    collected: string;
    budget: string;
    associatedBalance: string;
    spendable: string;
    spendableByMargin: string;
    spendableByReserve: string;
    teamCapLeft: string | null;
    teamCap: string | null;
    margin: string;
    marginPct: string | null;
    targetMarginPct: string;
    taxReserve: string | null;
    taxReservePct: string | null;
    teamPaid: string;
    teamCommitted: string;
    team: string;
    teamPct: string | null;
    teamCapPct: string | null;
    expenses: string;
  };
  sentences: string[];
  decisions: {
    ledger: LedgerItem[];
    paymentsNeedingPermission: number;
    paymentsToAuthorize: number;
    draft: SettlementView | null;
  };
  team: MemberCard[];
  policy: {
    sentences: string[];
    version: number | null;
    confirmedAt: string | null;
    rawText: string | null;
    assumptions: string[];
  };
  policyHistory: PolicyVersionView[];
  accountRules: string[];
  alwaysRules: string[];
  movements: LedgerItem[];
  marginCalc: string[];
  alerts: string[];
  history: Array<{ at: string; label: string }>;
  unassignedCount: number;
};

const STATUS_LABEL: Record<LedgerEntry["status"], string> = {
  proposed: "Sin proyecto asignado · con sugerencia",
  confirmed: "Asignado al proyecto",
  unassigned: "Sin proyecto asignado",
  dismissed: "Fuera del proyecto",
};

const SOURCE_LABEL: Record<string, string> = {
  reparto: "Hecho desde Reparto",
  client_match: "Coincide con el cliente",
  suggestion: "Sugerencia del sistema",
  user: "Asignado por ti",
  none: "Movimiento externo",
};

function ledgerItem(e: LedgerEntry): LedgerItem {
  const statusLabel =
    e.status === "proposed" && e.category === "INCOME" ? "Propuesta de asignación" : STATUS_LABEL[e.status];
  return {
    id: e.id,
    direction: e.direction,
    amount: e.amount,
    currency: e.currency,
    counterparty: e.counterparty,
    concept: e.concept,
    category: e.category,
    categoryLabel: categoryLabel(e.category),
    status: e.status,
    statusLabel,
    sourceLabel: SOURCE_LABEL[e.source] ?? "",
    question: e.question,
    at: e.txAt ?? e.createdAt,
    beloTxId: e.beloTxId,
  };
}

function memberCondition(m: Member): string {
  const money = (v: string) => formatMoney(v, m.currency);
  const destination = m.addressType === "BELOTAG" ? m.address : "Sin BeloTag";
  switch (m.payModel) {
    case "fixed_monthly":
      return `${money(m.rate)} al mes · ${destination}`;
    case "hourly":
      return `${money(m.rate)}/h · ${destination}`;
    default:
      return `${money(m.deliverables[0]?.amount ?? m.rate)}${m.deliverables.length > 1 ? " por entregable" : ""} · ${destination}`;
  }
}

function minPositive(a: Decimal, b: Decimal): Decimal {
  const v = Decimal.min(a, b);
  return v.isNegative() ? new Decimal(0) : v;
}

export async function loadProjectProfile(userId: string): Promise<ProfileView | null> {
  const project = await getActiveProject(userId);
  if (!project) return null;
  const state = await loadProjectState(userId, { project });
  if (!state) return null;
  const cur = project.currency;
  const fm = (v: Decimal | string) => formatMoney(d(String(v)).toFixed(2), cur);
  const { spend, policy } = state;

  const [draft, lines, settlements, rules, audit, allocations, team] = await Promise.all([
    loadDraftSettlement(userId),
    listProjectLines(userId, project.id),
    listSettlements(userId, project.id),
    loadRules(userId),
    listRecentAudit(userId, 120),
    listAllocations(userId),
    listCollaborators(userId),
  ]);

  const income = d(spend.income);
  const teamPaid = d(spend.teamPaid);
  const teamCommitted = d(spend.teamCommitted);
  const teamTotal = teamPaid.plus(teamCommitted);
  const expenses = d(spend.expenses);
  const costs = teamTotal.plus(expenses);
  const margin = income.minus(costs);
  const reserve = policy ? income.mul(policy.taxReservePct).div(100) : null;
  const cap = policy ? income.mul(policy.teamCostMaxPct).div(100) : null;
  const byMargin = income.mul(d("100").minus(project.targetMarginPct)).div(100).minus(costs);
  const byReserve = income.minus(reserve ?? d("0")).minus(costs);
  const spendable = minPositive(byMargin, byReserve);
  const teamCapLeft = cap ? Decimal.max(cap.minus(teamTotal), new Decimal(0)) : null;
  const marginPct = income.gt(0) ? formatPct(margin.div(income).mul(100)) : null;
  const teamPct = income.gt(0) ? formatPct(teamTotal.div(income).mul(100)) : null;
  const associated = income.minus(teamPaid).minus(expenses).minus(spend.taxPaid);

  const memberIds = new Set(state.members.map((m) => m.collaboratorId));
  const projectPayments = state.payments.filter((p) => isProjectPayment(p, project, memberIds));
  const needsPermission = projectPayments.filter((p) => p.state === "NEEDS_EXCEPTION");
  const toAuthorize = projectPayments.filter((p) => p.state === "QUOTED");
  const overLimit = needsPermission.some((p) =>
    (Array.isArray(p.rule_reasons) ? (p.rule_reasons as unknown[]).map(String) : []).some((r) =>
      /límite|mayor a/i.test(r),
    ),
  );

  const pendingLedger = state.ledger.filter(
    (e) => e.status === "proposed" || e.status === "unassigned",
  );
  const unassignedCount = pendingLedger.length;

  // --- Frases ejecutivas, en el orden de lectura del CEO -------------------
  const sentences: string[] = [];
  if (income.gt(0)) {
    sentences.push(`Puedes gastar ${fm(spendable)} más sin bajar del margen objetivo ni tocar la reserva.`);
    if (costs.lte(0)) sentences.push("Todavía no hay costos registrados en el proyecto.");
    else if (marginPct && margin.div(income).mul(100).lt(project.targetMarginPct)) {
      sentences.push(`Tu margen está en ${marginPct}%, por debajo del objetivo de ${formatPct(project.targetMarginPct)}%.`);
    } else if (marginPct) {
      sentences.push(`Con lo pagado y comprometido hasta hoy, tu proyecto mantiene un margen del ${marginPct}%.`);
    }
    if (teamPct && costs.gt(0)) {
      sentences.push(
        `El equipo representa el ${teamPct}% de los ingresos${policy ? ` (tope ${formatPct(policy.teamCostMaxPct)}%)` : ""}.`,
      );
    }
    if (reserve && reserve.gt(0)) sentences.push(`Tienes ${fm(reserve)} protegidos para la reserva fiscal.`);
  } else {
    sentences.push("Todavía no hay cobros confirmados en el proyecto.");
  }
  if (draft) {
    const n = draft.lines.filter((l) => l.status === "NEEDS_APPROVAL").length;
    sentences.push(
      `Hay un plan de liquidación por ${fm(draft.impact.teamPlan)} esperando tu revisión${n ? `: ${n} ${n === 1 ? "línea requiere" : "líneas requieren"} tu aprobación` : ""}.`,
    );
    if (draft.pending[0]) sentences.push(draft.pending[0]);
    else if (draft.impact.marginPct) {
      sentences.push(`Si lo apruebas completo, el margen quedaría en ${draft.impact.marginPct}%.`);
    }
  }
  if (needsPermission.length > 0) {
    sentences.push(
      needsPermission.length === 1
        ? "Un pago necesita tu decisión en Pagos."
        : `${needsPermission.length} pagos necesitan tu decisión en Pagos.`,
    );
    if (overLimit) sentences.push("Un pago supera el límite establecido.");
  }
  if (toAuthorize.length > 0) {
    sentences.push(
      toAuthorize.length === 1
        ? "Un pago está listo para que lo autorices en Pagos."
        : `${toAuthorize.length} pagos están listos para que los autorices en Pagos.`,
    );
  }
  if (unassignedCount > 0) {
    sentences.push(
      unassignedCount === 1
        ? "Un movimiento está sin proyecto asignado."
        : `${unassignedCount} movimientos están sin proyecto asignado.`,
    );
  }
  if (!policy) {
    sentences.push("Tu política financiera no está confirmada: los pagos del proyecto quedan bloqueados hasta que la confirmes.");
  }

  // --- Equipo ---------------------------------------------------------------
  const paymentById = new Map(state.payments.map((p) => [s(p.id), p]));
  const claimedKeys = new Map<string, { status: string; at: string | null }>();
  for (const line of lines) {
    if (line.claim_status !== "claimed" || !line.claim_key) continue;
    const payment = line.payment_id ? paymentById.get(s(line.payment_id)) : undefined;
    const paid = payment && payment.state === "SUCCESS";
    claimedKeys.set(s(line.claim_key), {
      status: paid ? `Pagado el ${shortDate(s(payment.updated_at)) ?? "—"}` : "En un plan aceptado",
      at: payment ? s(payment.updated_at) : null,
    });
  }
  const acceptedIds = new Set(settlements.filter((x) => x.status === "accepted").map((x) => s(x.id)));
  const cards: MemberCard[] = state.members.map((m) => {
    const work = lines
      .filter((l) => acceptedIds.has(s(l.settlement_id)) && s(l.collaborator_id) === m.collaboratorId)
      .map((l) => {
        const payment = l.payment_id ? paymentById.get(s(l.payment_id)) : undefined;
        return {
          label: s(l.concept),
          amount: l.amount === null || l.amount === undefined ? null : d(s(l.amount)).toFixed(2),
          status: payment ? (payment.state === "SUCCESS" ? "Pagado" : payment.state === "CANCELLED" || payment.state === "FAILED" ? "No pagado" : "En curso") : s(l.status) === "BLOCKED" ? "Bloqueado" : "Sin pago",
          at: l.created_at ? s(l.created_at) : null,
        };
      });
    const history = state.ledger
      .filter((e) => e.status === "confirmed" && e.collaboratorId === m.collaboratorId)
      .map((e) => ({ label: e.concept ?? categoryLabel(e.category), amount: e.amount, at: e.txAt ?? e.createdAt }));
    return {
      collaboratorId: m.collaboratorId,
      name: m.name,
      country: m.country,
      modality: payModelLabel(m.payModel),
      payModel: m.payModel,
      condition: memberCondition(m),
      hasBelotag: m.addressType === "BELOTAG",
      paymentMethod: m.addressType === "BELOTAG" ? `BeloTag ${m.address}` : `${m.addressType} · ${m.address}`,
      rate: m.rate,
      currency: m.currency,
      deliverables: m.deliverables.map((x) => ({
        name: x.name,
        amount: x.amount,
        status: claimedKeys.get(`deliverable:${x.id}`)?.status ?? "Pendiente",
      })),
      work,
      history,
    };
  });

  // --- Cálculo del margen, en palabras ------------------------------------
  const marginCalc = [
    `Cobrado: ${fm(income)}.`,
    `Equipo pagado: ${fm(teamPaid)}.`,
    `Equipo preparado o en curso (aún no pagado): ${fm(teamCommitted)}.`,
    `Gastos del proyecto: ${fm(expenses)}.`,
    `Margen = cobrado − equipo − gastos = ${fm(margin)}${marginPct ? ` (${marginPct}%)` : ""}.`,
    reserve
      ? `Reserva fiscal: ${formatPct(policy!.taxReservePct)}% de lo cobrado = ${fm(reserve)}. Se muestra aparte: no es un costo, pero no se gasta.`
      : "Sin reserva fiscal definida.",
    `Puedes gastar: el menor entre lo que permite el margen objetivo de ${formatPct(project.targetMarginPct)}% (${fm(byMargin.isNegative() ? d("0") : byMargin)}) y lo que queda sin tocar la reserva (${fm(byReserve.isNegative() ? d("0") : byReserve)}).`,
    cap
      ? `Tope de equipo: ${formatPct(policy!.teamCostMaxPct)}% de lo cobrado = ${fm(cap)}; quedan ${fm(teamCapLeft ?? d("0"))}.`
      : "Sin tope de equipo definido.",
    "Solo cuentan movimientos asignados al proyecto: lo que está «Sin proyecto asignado» no suma hasta que lo confirmes.",
  ];

  // --- Alertas técnicas ----------------------------------------------------
  const alerts: string[] = [];
  if (unassignedCount > 0) {
    alerts.push(
      `${unassignedCount} ${unassignedCount === 1 ? "movimiento de Belo está" : "movimientos de Belo están"} sin proyecto asignado; las cifras no ${unassignedCount === 1 ? "lo incluyen" : "los incluyen"}.`,
    );
  }
  if (!process.env.GROQ_API_KEY) {
    alerts.push("Sin modelo de lenguaje configurado: los reportes y la política se leen con reglas determinísticas.");
  }
  const lastSettlement = settlements[0];
  if (lastSettlement) {
    alerts.push(
      `El último reporte lo leyó ${lastSettlement.extraction_source === "model" ? "el modelo de lenguaje (y lo validaron las reglas)" : "el intérprete por reglas, sin modelo"}.`,
    );
  }
  const period = limaPeriod();
  const taxEnvelope = allocations
    .filter((a) => a.envelope === "taxes" && s(a.currency) === cur && isInLimaPeriod(a.created_at, period))
    .reduce((acc, a) => acc.plus(d(s(a.amount))), d("0"));
  if (reserve && reserve.gt(0) && taxEnvelope.lt(reserve)) {
    alerts.push(
      `La reserva fiscal del proyecto (${fm(reserve)}) es mayor que el sobre de impuestos de este mes en Caja (${fm(taxEnvelope)}).`,
    );
  }
  if (team.some((c) => !c.active && memberIds.has(c.id))) {
    alerts.push("Hay personas del proyecto dadas de baja en tu equipo: sus líneas se bloquean.");
  }

  const history = audit
    .filter((e) => /^(project\.|settlement\.|agent\.injection_blocked)/.test(String(e.action)))
    .slice(0, 40)
    .map((e) => ({ at: formatWhen(String(e.created_at)), label: auditLabel(String(e.action)) }));

  const policyRow = state.policyRow;
  return {
    project: { ...project, statusLabel: project.status === "active" ? "En ejecución" : "Cerrado" },
    figures: {
      currency: cur,
      collected: income.toFixed(2),
      budget: project.budget,
      associatedBalance: associated.toFixed(2),
      spendable: spendable.toFixed(2),
      spendableByMargin: byMargin.toFixed(2),
      spendableByReserve: byReserve.toFixed(2),
      teamCapLeft: teamCapLeft ? teamCapLeft.toFixed(2) : null,
      teamCap: cap ? cap.toFixed(2) : null,
      margin: margin.toFixed(2),
      marginPct,
      targetMarginPct: formatPct(project.targetMarginPct),
      taxReserve: reserve ? reserve.toFixed(2) : null,
      taxReservePct: policy ? formatPct(policy.taxReservePct) : null,
      teamPaid: teamPaid.toFixed(2),
      teamCommitted: teamCommitted.toFixed(2),
      team: teamTotal.toFixed(2),
      teamPct,
      teamCapPct: policy ? formatPct(policy.teamCostMaxPct) : null,
      expenses: expenses.toFixed(2),
    },
    sentences,
    decisions: {
      ledger: pendingLedger.map(ledgerItem),
      paymentsNeedingPermission: needsPermission.length,
      paymentsToAuthorize: toAuthorize.length,
      draft,
    },
    team: cards,
    policy: {
      sentences: policy ? policySentences(policy, cur) : [],
      version: state.policyVersion,
      confirmedAt: policyRow?.confirmed_at ? s(policyRow.confirmed_at) : null,
      rawText: policyRow ? s(policyRow.raw_text) : null,
      assumptions: Array.isArray(policyRow?.assumptions) ? (policyRow.assumptions as unknown[]).map(String) : [],
    },
    policyHistory: await policyHistory(userId, project.id, cur),
    accountRules: rulesSentences(rules.rules),
    alwaysRules: ALWAYS_RULES,
    movements: state.ledger.map(ledgerItem),
    marginCalc,
    alerts,
    history,
    unassignedCount,
  };
}

/** Nombre del proyecto activo, para el acceso discreto desde Caja. */
export async function loadProjectHeader(userId: string): Promise<{ name: string; clientName: string } | null> {
  const project = await getActiveProject(userId).catch(() => null);
  return project ? { name: project.name, clientName: project.clientName } : null;
}

/** Resumen en frases para el agente (solo lectura). */
export async function projectSummaryText(userId: string): Promise<string | null> {
  const profile = await loadProjectProfile(userId);
  if (!profile) return null;
  const f = profile.figures;
  return [
    `${profile.project.name} — ${profile.project.clientName}: ${formatMoney(f.collected, f.currency)} cobrados.`,
    ...profile.sentences.slice(0, 5),
    "El detalle está en el Perfil del proyecto.",
  ].join(" ");
}
