/** Datos de la pantalla Caja, ya listos para mostrar. */
import {
  getOrCreatePayrollRun,
  listIncomeTags,
  listDistributionProposals,
  listPaymentsForRun,
} from "@/lib/db/queries";
import type { CashSummary, CashObligation } from "@/lib/engine/cash";
import { BASE_CURRENCY, loadCash, loadRules } from "@/lib/engine/context";
import { BUDGET_STATES } from "@/lib/engine/payments";
import type { Rules } from "@/lib/engine/rules.schema";
import { add, d } from "@/lib/money";
import { isInLimaPeriod, limaPeriod } from "@/lib/time";

export type CajaData = {
  currency: string;
  period: string;
  cash: CashSummary | null;
  incomes: Array<{ client: string; amount: string; currency: string }>;
  slices: Array<{ envelope: string; amount: string; currency: string }>;
  proposals: Array<{
    id: string;
    client: string;
    amount: string;
    currency: string;
    slices: Array<{ envelope: string; amount: string; currency: string }>;
  }>;
  budget: { cap: string | null; used: string; currency: string };
  obligations: CashObligation[];
  rules: Rules;
  rulesVersion: number;
  rulesSource: "active" | "default";
  paymentsPrepared: { count: number; total: string };
};

function s(v: unknown) {
  return v === null || v === undefined ? "" : String(v);
}

export async function loadCajaData(userId: string): Promise<CajaData> {
  const period = limaPeriod();
  const [loaded, cashData, tags, proposals, run] = await Promise.all([
    loadRules(userId),
    loadCash(userId, { currency: BASE_CURRENCY }),
    listIncomeTags(userId),
    listDistributionProposals(userId, "proposed"),
    getOrCreatePayrollRun(userId, period),
  ]);
  const payments = await listPaymentsForRun(userId, s(run.id));

  const clientOf = new Map(
    tags.map((t) => [s(t.transaction_id), s(t.client_name) || "Cliente"]),
  );
  const incomes = tags
    .filter((t) => isInLimaPeriod(t.created_at, period))
    .map((t) => ({
      client: s(t.client_name) || "Cliente",
      amount: d(s(t.amount)).toFixed(2),
      currency: s(t.currency),
    }));

  const cap = loaded.rules.limits.monthlyOutflowCap ?? null;
  const capCurrency = cap?.currency ?? BASE_CURRENCY;
  const used = payments
    .filter(
      (p) =>
        (BUDGET_STATES as readonly string[]).includes(s(p.state)) &&
        s(p.currency) === capCurrency,
    )
    .reduce((acc, p) => add(acc, s(p.amount)), "0.00");

  const prepared = payments.filter((p) =>
    (BUDGET_STATES as readonly string[]).includes(s(p.state)),
  );

  return {
    currency: BASE_CURRENCY,
    period,
    cash: cashData.cash,
    incomes,
    slices: cashData.allocationsThisPeriod,
    proposals: proposals.map((p) => ({
      id: s(p.id),
      client: clientOf.get(s(p.source_transaction_id)) ?? "Cliente",
      amount: d(s(p.amount)).toFixed(2),
      currency: s(p.currency),
      slices: Array.isArray(p.slices)
        ? (p.slices as Array<{ envelope: string; amount: string; currency: string }>)
        : [],
    })),
    budget: {
      cap: cap ? d(cap.amount).toFixed(2) : null,
      used,
      currency: capCurrency,
    },
    obligations: cashData.obligations,
    rules: loaded.rules,
    rulesVersion: loaded.version,
    rulesSource: loaded.source,
    paymentsPrepared: {
      count: prepared.length,
      total: prepared.reduce((acc, p) => add(acc, s(p.amount)), "0.00"),
    },
  };
}
