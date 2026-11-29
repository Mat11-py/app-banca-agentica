/**
 * Proactividad del agente, sin tocar dinero ni reglas por su cuenta.
 *
 * - Señales: avisos determinísticos calculados con datos reales (presupuesto
 *   casi agotado, nómina sin cubrir, día de pago cerca, ingreso inusual).
 * - Sugerencias de regla: el agente propone un cambio concreto que destrabaría
 *   un pago bloqueado. Solo se aplica si la persona lo aprueba, y el servidor
 *   vuelve a calcularla antes de aplicarla (el cliente no aporta valores).
 */
import { createHash } from "node:crypto";
import {
  activateRules,
  getOrCreatePayrollRun,
  listCollaborators,
  listDistributionProposals,
  listIncomeTags,
  listPaymentsForRun,
  listRecentAudit,
  writeAudit,
} from "@/lib/db/queries";
import type { CajaData } from "@/lib/engine/caja";
import { evaluateStoredPayment, loadRules } from "@/lib/engine/context";
import { PaymentError } from "@/lib/engine/executor";
import { BUDGET_STATES } from "@/lib/engine/payments";
import { nonFixedMemberIds } from "@/lib/project/state";
import { RulesSchema, type Rules } from "@/lib/engine/rules.schema";
import { add, d, formatMoney, sub } from "@/lib/money";
import { limaPeriod } from "@/lib/time";

export type Signal = {
  id: string;
  tone: "danger" | "warn" | "info";
  text: string;
};

const TONE_ORDER = { danger: 0, warn: 1, info: 2 } as const;
export const BUDGET_ALERT_RATIO = "0.8";
export const PAYDAY_WINDOW_DAYS = 5;
export const UNUSUAL_INCOME_FACTOR = "2";

function s(v: unknown) {
  return v === null || v === undefined ? "" : String(v);
}

// --- Señales (funciones puras) ---------------------------------------------

export function budgetSignal(input: {
  used: string;
  cap: string | null;
  currency: string;
}): Signal | null {
  if (!input.cap || d(input.cap).lte(0)) return null;
  const ratio = d(input.used).div(d(input.cap));
  if (ratio.lt(d(BUDGET_ALERT_RATIO))) return null;
  const left = sub(input.cap, input.used);
  const pct = ratio.mul(100).toFixed(0);
  if (d(left).lte(0)) {
    return {
      id: "budget",
      tone: "danger",
      text: `Usaste todo el presupuesto del mes (${formatMoney(input.cap, input.currency)}). Cualquier pago nuevo se bloquea.`,
    };
  }
  return {
    id: "budget",
    tone: "warn",
    text: `Usaste el ${pct}% del presupuesto del mes: quedan ${formatMoney(left, input.currency)}.`,
  };
}

/** Día de pago y día de hoy en hora de Lima. */
export function paydayInfo(
  payday: Rules["payroll"]["payday"],
  now = new Date(),
): { today: number; payday: number; daysLeft: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Lima",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(now)
    .split("-")
    .map(Number);
  const [year, month, today] = parts;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = payday.type === "last_day" ? lastDay : Math.min(payday.day, lastDay);
  return { today, payday: day, daysLeft: day - today };
}

/** La nómina que aún no está preparada no cabe en el dinero disponible. */
export function payrollGapSignal(input: {
  pendingPayroll: string;
  available: string;
  currency: string;
}): Signal | null {
  if (d(input.pendingPayroll).lte(0)) return null;
  const gap = sub(input.pendingPayroll, input.available);
  if (d(gap).lte(0)) return null;
  return {
    id: "payroll-gap",
    tone: "danger",
    text: `Para la nómina pendiente (${formatMoney(input.pendingPayroll, input.currency)}) te faltan ${formatMoney(gap, input.currency)} de dinero disponible.`,
  };
}

/** El día de pago está cerca y hay personas sin su pago enviado. */
export function paydaySignal(input: {
  unsentPayroll: string;
  unsentCount: number;
  currency: string;
  payday: Rules["payroll"]["payday"];
  now?: Date;
}): Signal | null {
  if (input.unsentCount === 0 || d(input.unsentPayroll).lte(0)) return null;
  const { daysLeft } = paydayInfo(input.payday, input.now);
  if (daysLeft < 0 || daysLeft > PAYDAY_WINDOW_DAYS) return null;
  const when =
    daysLeft === 0
      ? "Hoy es el día de pago"
      : daysLeft === 1
        ? "Mañana es el día de pago"
        : `Faltan ${daysLeft} días para el día de pago`;
  const who =
    input.unsentCount === 1
      ? "1 persona aún no tiene su pago enviado"
      : `${input.unsentCount} personas aún no tienen su pago enviado`;
  return {
    id: "payday",
    tone: "info",
    text: `${when} y ${who} (${formatMoney(input.unsentPayroll, input.currency)}).`,
  };
}

function median(values: string[]): string | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => d(a).cmp(d(b)));
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[mid]
    : d(sorted[mid - 1]).plus(d(sorted[mid])).div(2).toFixed(2);
}

export function unusualIncomeSignals(input: {
  proposals: Array<{ id: string; client: string; amount: string; currency: string; sourceId: string }>;
  priorIncomes: Array<{ transactionId: string; amount: string; currency: string }>;
}): Signal[] {
  return input.proposals.flatMap((p) => {
    const prior = input.priorIncomes
      .filter((i) => i.currency === p.currency && i.transactionId !== p.sourceId)
      .map((i) => i.amount);
    const base = median(prior);
    if (!base || d(base).lte(0)) return [];
    if (d(p.amount).lt(d(base).mul(d(UNUSUAL_INCOME_FACTOR)))) return [];
    const times = d(p.amount).div(d(base)).toFixed(1).replace(".0", "").replace(".", ",");
    return [
      {
        id: `income-${p.id}`,
        tone: "warn" as const,
        text: `Ingreso inusual de ${p.client}: ${formatMoney(p.amount, p.currency)} es ${times} veces lo habitual (${formatMoney(base, p.currency)}). Revísalo antes de aceptar la distribución.`,
      },
    ];
  });
}

export function sortSignals(signals: Signal[]): Signal[] {
  return [...signals].sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone]);
}

/** Señales con los datos reales del usuario. Nunca mueve dinero. */
export async function loadSignals(
  userId: string,
  caja: CajaData,
  now = new Date(),
): Promise<Signal[]> {
  const signals: Signal[] = [];
  const budget = budgetSignal(caja.budget);
  if (budget) signals.push(budget);

  if (caja.cash) {
    // La corrida es la del período de Caja; `now` solo se usa para el día de pago.
    const run = await getOrCreatePayrollRun(userId, caja.period);
    const [team, payments, byReport] = await Promise.all([
      listCollaborators(userId),
      listPaymentsForRun(userId, s(run.id)),
      // Quien cobra por entregable u hora no entra en la corrida del día de pago.
      nonFixedMemberIds(userId).catch(() => new Set<string>()),
    ]);
    const covered = new Set(
      payments
        .filter(
          (p) =>
            (p.kind ?? "payroll") === "payroll" &&
            (BUDGET_STATES as readonly string[]).includes(s(p.state)),
        )
        .map((p) => s(p.collaborator_id)),
    );
    const sentStates = ["CONFIRMING", "SUBMITTED", "AWAITING_BELO_APPROVAL", "PENDING", "SUCCESS", "UNKNOWN"];
    const sent = new Set(
      payments
        .filter((p) => (p.kind ?? "payroll") === "payroll" && sentStates.includes(s(p.state)))
        .map((p) => s(p.collaborator_id)),
    );
    const active = team.filter((c) => c.active && c.currency === caja.currency && !byReport.has(c.id));
    const uncovered = active.filter((c) => !covered.has(c.id));
    const unsent = active.filter((c) => !sent.has(c.id));
    const sum = (rows: typeof active) =>
      rows.reduce((acc, c) => add(acc, s(c.agreed_amount)), "0.00");

    const gap = payrollGapSignal({
      pendingPayroll: sum(uncovered),
      available: caja.cash.disponibleTrasCorrida,
      currency: caja.currency,
    });
    const payday = paydaySignal({
      unsentPayroll: sum(unsent),
      unsentCount: unsent.length,
      currency: caja.currency,
      payday: caja.rules.payroll.payday,
      now,
    });
    if (gap) signals.push(gap);
    if (payday) signals.push(payday);
  }

  if (caja.proposals.length > 0) {
    const [tags, proposals] = await Promise.all([
      listIncomeTags(userId),
      listDistributionProposals(userId, "proposed"),
    ]);
    const cutoff = now.getTime() - 90 * 24 * 60 * 60_000;
    signals.push(
      ...unusualIncomeSignals({
        proposals: caja.proposals.map((p) => ({
          ...p,
          sourceId: s(proposals.find((x) => s(x.id) === p.id)?.source_transaction_id),
        })),
        priorIncomes: tags
          .filter((t) => new Date(s(t.created_at)).getTime() >= cutoff)
          .map((t) => ({
            transactionId: s(t.transaction_id),
            amount: d(s(t.amount) || "0").toFixed(2),
            currency: s(t.currency),
          })),
      }),
    );
  }
  return sortSignals(signals).slice(0, 3);
}

// --- Sugerencias de regla ---------------------------------------------------

export type RuleSuggestion = {
  id: string;
  kind: "raise_monthly_cap";
  paymentId: string;
  recipient: string;
  amount: string;
  currency: string;
  currentCap: string;
  proposedCap: string;
  text: string;
};

const BUDGET_REASON = /^Supera el presupuesto mensual/;

function suggestionId(parts: string[]) {
  return createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 32);
}

function withCap(rules: Rules, amount: string): Rules {
  const cap = rules.limits.monthlyOutflowCap!;
  return RulesSchema.parse({
    ...rules,
    limits: {
      ...rules.limits,
      monthlyOutflowCap: { amount, currency: cap.currency },
    },
  });
}

/**
 * Un pago bloqueado SOLO por el presupuesto mensual, que sí cabe en el dinero
 * disponible, genera una sugerencia: subir el presupuesto lo justo. El motor
 * comprueba que con ese cambio el pago dejaría de estar bloqueado.
 */
export async function computeSuggestions(userId: string): Promise<RuleSuggestion[]> {
  const loaded = await loadRules(userId);
  const cap = loaded.rules.limits.monthlyOutflowCap;
  if (!cap) return [];

  const run = await getOrCreatePayrollRun(userId, limaPeriod());
  const [payments, audit, team] = await Promise.all([
    listPaymentsForRun(userId, s(run.id)),
    listRecentAudit(userId, 300),
    listCollaborators(userId),
  ]);
  const handled = new Set(
    audit
      .filter((e) => s(e.action).startsWith("rules.suggestion_"))
      .map((e) => s((e.payload as { paymentId?: string } | null)?.paymentId)),
  );

  const candidates = payments
    .filter(
      (p) =>
        s(p.state) === "BLOCKED" &&
        s(p.currency) === cap.currency &&
        !handled.has(s(p.id)) &&
        Array.isArray(p.rule_reasons) &&
        BUDGET_REASON.test(s((p.rule_reasons as unknown[])[0])),
    )
    .sort((a, b) => s(b.updated_at).localeCompare(s(a.updated_at)))
    .slice(0, 3);

  const out: RuleSuggestion[] = [];
  for (const p of candidates) {
    const committed = payments
      .filter(
        (o) =>
          s(o.id) !== s(p.id) &&
          (BUDGET_STATES as readonly string[]).includes(s(o.state)) &&
          s(o.currency) === cap.currency,
      )
      .reduce((acc, o) => add(acc, s(o.amount)), "0.00");
    const proposed = add(committed, s(p.amount));
    if (d(proposed).lte(d(cap.amount))) continue;

    const evaluation = await evaluateStoredPayment(userId, p, {
      rules: { ...loaded, rules: withCap(loaded.rules, proposed) },
    });
    if (evaluation.decision === "BLOCK") continue;

    const recipient = team.find((c) => c.id === s(p.collaborator_id))?.name ?? s(p.address);
    const amount = d(s(p.amount)).toFixed(2);
    out.push({
      id: suggestionId(["raise_monthly_cap", s(p.id), String(loaded.version), cap.amount, proposed]),
      kind: "raise_monthly_cap",
      paymentId: s(p.id),
      recipient,
      amount,
      currency: cap.currency,
      currentCap: d(cap.amount).toFixed(2),
      proposedCap: proposed,
      text: `El pago de ${formatMoney(amount, cap.currency)} a ${recipient} quedó bloqueado por tu presupuesto mensual (${formatMoney(cap.amount, cap.currency)}). Tu dinero disponible sí lo cubre. ¿Subir el presupuesto a ${formatMoney(proposed, cap.currency)}?`,
    });
  }
  return out;
}

/** Aplica o descarta una sugerencia. El servidor la recalcula; el cliente solo manda su id. */
export async function decideSuggestion(input: {
  userId: string;
  suggestionId: string;
  action: "accept" | "dismiss";
}) {
  const { userId, suggestionId: id, action } = input;
  const current = await computeSuggestions(userId);
  const suggestion = current.find((x) => x.id === id);
  if (!suggestion) {
    throw new PaymentError(
      "Esa sugerencia ya no aplica: cambiaron tus reglas o tus pagos.",
      "Actualiza la pantalla para ver la situación actual.",
    );
  }
  if (action === "dismiss") {
    await writeAudit({
      userId,
      actor: "user",
      action: "rules.suggestion_dismissed",
      entityId: suggestion.paymentId,
      payload: { suggestionId: id, paymentId: suggestion.paymentId },
    });
    return { suggestion, rule: null };
  }
  const loaded = await loadRules(userId);
  const rule = await activateRules({
    userId,
    rawText: `Sugerencia aceptada: presupuesto mensual de ${suggestion.currentCap} a ${suggestion.proposedCap} ${suggestion.currency}`,
    rules: withCap(loaded.rules, suggestion.proposedCap),
  });
  await writeAudit({
    userId,
    actor: "user",
    action: "rules.suggestion_accepted",
    entityId: suggestion.paymentId,
    payload: {
      suggestionId: id,
      paymentId: suggestion.paymentId,
      from: suggestion.currentCap,
      to: suggestion.proposedCap,
      currency: suggestion.currency,
      version: rule.version,
    },
  });
  return { suggestion, rule };
}
