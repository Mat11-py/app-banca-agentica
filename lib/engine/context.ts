/**
 * Arma el contexto real del motor de reglas y evalúa pagos guardados.
 * Es el único camino por el que un pago pasa de "pedido" a "permitido".
 * Todo dato que no se puede leer se entrega como `null` y el motor bloquea.
 */
import { readerFor } from "@/lib/belo/gateway";
import {
  getActiveRules,
  getAgencyProfile,
  getCollaborator,
  listAllocations,
  listIncomeTags,
  listPaymentsForRun,
  listPaymentsForUser,
} from "@/lib/db/queries";
import { computeCash, parseObligations, type CashSummary } from "@/lib/engine/cash";
import { listConversions } from "@/lib/liquidity/queries";
import { DEFAULT_RULES } from "@/lib/engine/default-rules";
import {
  BUDGET_STATES,
  IN_FLIGHT_STATES,
  type PaymentState,
} from "@/lib/engine/payments";
import {
  evaluatePayment,
  type EvaluateResult,
  type NetworkCtx,
} from "@/lib/engine/rules";
import { RulesSchema, type Rules } from "@/lib/engine/rules.schema";
import { add, d } from "@/lib/money";
import { settlementGuard } from "@/lib/project/guard";
import { isInLimaPeriod, limaPeriod } from "@/lib/time";

export const BASE_CURRENCY = "USDT";

export async function loadRules(userId: string): Promise<{
  rules: Rules;
  version: number;
  source: "active" | "default";
}> {
  const active = await getActiveRules(userId);
  if (!active?.rules) {
    return { rules: DEFAULT_RULES, version: 0, source: "default" };
  }
  // Reglas guardadas inválidas: se detiene todo antes que usar otras.
  const rules = RulesSchema.parse(active.rules);
  return { rules, version: Number(active.version ?? 0), source: "active" };
}

type PaymentRow = Record<string, unknown>;

function s(v: unknown): string {
  return v === null || v === undefined ? "" : String(v);
}

function parseNetworks(raw: unknown): NetworkCtx[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { data?: unknown }).data)
      ? ((raw as { data: unknown[] }).data as unknown[])
      : [];
  return list.flatMap((n) => {
    if (!n || typeof n !== "object") return [];
    const row = n as Record<string, unknown>;
    const addressType = s(row.addressType ?? row.network);
    if (!addressType) return [];
    return [
      {
        addressType,
        available: row.available === undefined ? false : Boolean(row.available),
        minAmount: s(row.minAmount),
        maxAmount: s(row.maxAmount),
        fee: row.fee === undefined ? undefined : s(row.fee),
      },
    ];
  });
}

export type CashData = {
  cash: CashSummary | null;
  period: string;
  obligations: ReturnType<typeof parseObligations>;
  allocationsThisPeriod: Array<{ envelope: string; amount: string; currency: string }>;
};

/** Datos de caja del período. `cash` es null si no se pudo leer el saldo. */
export async function loadCash(
  userId: string,
  opts: {
    currency?: string;
    excludePaymentId?: string;
    /** Conversión FX que se está evaluando (no se cuenta contra sí misma). */
    excludeConversionId?: string;
    balances?: Array<{ currency: string; amount: string }> | null;
  } = {},
): Promise<CashData> {
  const currency = opts.currency ?? BASE_CURRENCY;
  const period = limaPeriod();
  let balances = opts.balances;
  if (balances === undefined) {
    try {
      balances = await (await readerFor(userId)).getBalances(userId);
    } catch {
      balances = null;
    }
  }
  const [allocations, incomeTags, profile, payments, conversions] = await Promise.all([
    listAllocations(userId),
    listIncomeTags(userId),
    getAgencyProfile(userId),
    listPaymentsForUser(userId, 500),
    listConversions(userId),
  ]);
  const obligations = parseObligations(profile?.fixed_obligations);
  const allocationsThisPeriod = allocations
    .filter((a) => isInLimaPeriod(a.created_at, period))
    .map((a) => ({
      envelope: s(a.envelope),
      amount: s(a.amount),
      currency: s(a.currency),
    }));
  const others = payments.filter((p) => s(p.id) !== opts.excludePaymentId);
  // Conversiones FX aprobadas o en curso: su débito ya no está disponible.
  const conversionsInFlight = conversions
    .filter(
      (c) =>
        s(c.id) !== opts.excludeConversionId &&
        (IN_FLIGHT_STATES as readonly string[]).includes(s(c.state)) &&
        c.from_amount !== null &&
        c.from_amount !== undefined,
    )
    .map((c) => ({ amount: s(c.from_amount), currency: s(c.from_currency) }));
  const inFlight = others
    .filter((p) => (IN_FLIGHT_STATES as readonly string[]).includes(s(p.state)))
    .map((p) => ({ amount: s(p.amount), currency: s(p.currency) }))
    .concat(conversionsInFlight);
  const reserved = others
    .filter((p) => ["READY", "QUOTED", "QUOTE_EXPIRED"].includes(s(p.state)))
    .map((p) => ({ amount: s(p.amount), currency: s(p.currency) }));
  const income = incomeTags
    .filter((t) => isInLimaPeriod(t.created_at, period))
    .map((t) => ({ amount: s(t.amount), currency: s(t.currency) }));

  const cash = balances
    ? computeCash({
        currency,
        balances: balances.map((b) => ({ currency: b.currency, amount: b.amount })),
        allocations: allocationsThisPeriod,
        obligations,
        inFlight,
        reserved,
        income,
      })
    : null;
  return { cash, period, obligations, allocationsThisPeriod };
}

export type StoredEvaluation = EvaluateResult & {
  rulesVersion: number;
  rulesSource: "active" | "default";
};

/**
 * Evalúa un pago guardado con datos frescos de saldo, redes, presupuesto y
 * equipo. Nunca recibe importes del cliente.
 */
export async function evaluateStoredPayment(
  userId: string,
  payment: PaymentRow,
  opts: { rules?: Awaited<ReturnType<typeof loadRules>> } = {},
): Promise<StoredEvaluation> {
  const loaded = opts.rules ?? (await loadRules(userId));
  const rules = loaded.rules;
  const currency = s(payment.currency);
  const reader = await readerFor(userId);

  let balances: Array<{ currency: string; amount: string }> | null = null;
  try {
    balances = await reader.getBalances(userId);
  } catch {
    balances = null;
  }

  let networks: NetworkCtx[] | null = null;
  try {
    networks = parseNetworks(await reader.getTransferNetworks(userId, { currency }));
  } catch {
    networks = null;
  }

  const collaboratorRow = payment.collaborator_id
    ? await getCollaborator(userId, s(payment.collaborator_id))
    : null;
  const runPayments = await listPaymentsForRun(userId, s(payment.run_id));
  const others = runPayments.filter((p) => s(p.id) !== s(payment.id));

  const cap = rules.limits.monthlyOutflowCap;
  const committed = others
    .filter(
      (p) =>
        (BUDGET_STATES as readonly string[]).includes(s(p.state)) &&
        s(p.currency) === (cap?.currency ?? currency),
    )
    .reduce((acc, p) => add(acc, s(p.amount)), "0.00");

  let availableToDistribute: string | null = null;
  if (balances) {
    const data = await loadCash(userId, {
      currency,
      excludePaymentId: s(payment.id),
      balances,
    });
    availableToDistribute = data.cash ? data.cash.disponibleTrasCorrida : null;
  }

  const fromSettlement = Boolean(payment.settlement_line_id);
  const result = evaluatePayment(
    {
      amount: d(s(payment.amount)).toFixed(2),
      currency,
      address: s(payment.address),
      addressType: s(payment.address_type),
      kind: fromSettlement && payment.kind === "adhoc" ? "settlement" : "payroll",
      origin: payment.kind === "adhoc" ? "adhoc" : "payroll",
      collaboratorId: payment.collaborator_id ? s(payment.collaborator_id) : null,
      paymentId: s(payment.id),
    },
    rules,
    {
      collaborator: collaboratorRow
        ? {
            id: collaboratorRow.id,
            active: collaboratorRow.active,
            agreedAmount: s(collaboratorRow.agreed_amount),
            currency: collaboratorRow.currency,
            address: collaboratorRow.address,
            addressType: collaboratorRow.address_type,
          }
        : null,
      balances,
      networks,
      periodPayments: runPayments.map((p) => ({
        id: s(p.id),
        collaboratorId: s(p.collaborator_id),
        state: s(p.state) as PaymentState,
        origin: p.kind === "adhoc" ? ("adhoc" as const) : ("payroll" as const),
        amount: s(p.amount),
        currency: s(p.currency),
      })),
      monthlyOutflowSoFar: cap ? committed : "0.00",
      availableToDistribute,
    },
  );

  // Pago de una liquidación: la política del proyecto suma controles y nunca
  // relaja las reglas de la cuenta. Gana la decisión más restrictiva.
  const project = fromSettlement ? await settlementGuard(userId, payment) : null;
  if (project) {
    const rank = { ALLOW: 0, NEEDS_EXCEPTION: 1, BLOCK: 2 } as const;
    const decision = rank[project.decision] > rank[result.decision] ? project.decision : result.decision;
    const reasons =
      decision === "ALLOW"
        ? result.reasons
        : [
            ...(project.decision === "BLOCK" ? project.reasons : []),
            ...(result.decision !== "ALLOW" ? result.reasons : []),
            ...(project.decision === "NEEDS_EXCEPTION" ? project.reasons : []),
          ];
    return {
      decision,
      reasons,
      rulesVersion: loaded.version,
      rulesSource: loaded.source,
    };
  }
  return {
    ...result,
    rulesVersion: loaded.version,
    rulesSource: loaded.source,
  };
}
