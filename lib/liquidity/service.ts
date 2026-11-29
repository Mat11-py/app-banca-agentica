/**
 * Liquidez: lo que el agente calcula, vigila y propone.
 * Nada aquí mueve dinero real: las conversiones pasan por executor.ts y los
 * movimientos de rendimiento solo existen en la demo.
 */
import { createHash } from "node:crypto";
import { readerFor } from "@/lib/belo/gateway";
import {
  getOrCreatePayrollRun,
  isDemoUser,
  listCollaborators,
  listDistributionProposals,
  listPaymentsForRun,
  writeAudit,
} from "@/lib/db/queries";
import {
  DEMO_YIELD_PRODUCTS,
  demoYieldAllocate,
  demoYieldSettleRedemption,
} from "@/lib/demo/adapter";
import { paydayInfo } from "@/lib/agent/insights";
import { loadCash, loadRules } from "@/lib/engine/context";
import {
  PaymentError,
  conversionQuoteHash,
  previewFxConversion,
} from "@/lib/engine/executor";
import { BUDGET_STATES } from "@/lib/engine/payments";
import { beloCode, pairCodeFor, LOCAL_CURRENCIES } from "@/lib/liquidity/currencies";
import {
  coverageFromBalance,
  evaluateObligation,
  type FxEvaluation,
  type ReferencePrice,
} from "@/lib/liquidity/fx";
import {
  claimConversion,
  claimYieldMove,
  createConversion,
  createYieldMove,
  getLiquiditySettings,
  getObligation,
  getYieldMove,
  listConversions,
  listObligations,
  listYieldMoves,
} from "@/lib/liquidity/queries";
import type { FxRule, FxRules, LiquidityRules } from "@/lib/liquidity/rules";
import {
  computeSurplus,
  planRescue,
  redemptionConfirmed,
  type Commitment,
  type RescuePlan,
  type SurplusResult,
} from "@/lib/liquidity/surplus";
import {
  loadPriceBook,
  loadYieldInfo,
  referenceFor,
  type YieldInfo,
  type YieldProduct,
} from "@/lib/liquidity/sources";
import { add, d } from "@/lib/money";
import { limaPeriod } from "@/lib/time";

type Row = Record<string, unknown>;

function s(v: unknown) {
  return v === null || v === undefined ? "" : String(v);
}

export const FX_ACTIVE_STATES = [
  "READY",
  "QUOTED",
  "USER_APPROVED",
  "CONFIRMING",
  "SUBMITTED",
  "AWAITING_BELO_APPROVAL",
  "PENDING",
  "UNKNOWN",
];

/** Tiempo mínimo entre cotizaciones automáticas de una misma factura. */
export const FX_REQUOTE_COOLDOWN_MS = 10 * 60_000;

export type ConversionView = {
  id: string;
  obligationId: string;
  state: string;
  pairCode: string;
  fromCurrency: string;
  fromAmount: string | null;
  toCurrency: string;
  toAmount: string;
  effectiveRate: string | null;
  feeAmount: string | null;
  feeCurrency: string | null;
  expiresAt: string | null;
  quoteHash: string | null;
  priority: boolean;
  reasons: string[];
  beloTransactionId: string | null;
  updatedAt: string | null;
};

export function presentConversion(c: Row): ConversionView {
  const iso = Object.entries(LOCAL_CURRENCIES).find(([, m]) => m.belo === s(c.to_currency))?.[0];
  return {
    id: s(c.id),
    obligationId: s(c.obligation_id),
    state: s(c.state),
    pairCode: s(c.pair_code),
    fromCurrency: s(c.from_currency),
    fromAmount: c.from_amount === null || c.from_amount === undefined ? null : d(s(c.from_amount)).toFixed(2),
    toCurrency: iso ?? s(c.to_currency),
    toAmount: d(s(c.to_amount) || "0").toFixed(2),
    effectiveRate: c.effective_rate ? d(s(c.effective_rate)).toFixed(4) : null,
    feeAmount: c.fee_amount === null || c.fee_amount === undefined ? null : d(s(c.fee_amount)).toFixed(2),
    feeCurrency: c.fee_currency ? s(c.fee_currency) : null,
    expiresAt: c.quote_expires_at ? new Date(s(c.quote_expires_at)).toISOString() : null,
    quoteHash: s(c.state) === "QUOTED" ? conversionQuoteHash(c) : null,
    priority: Boolean(c.priority),
    reasons: Array.isArray(c.rule_reasons) ? (c.rule_reasons as unknown[]).map(String) : [],
    beloTransactionId: c.belo_transaction_id ? s(c.belo_transaction_id) : null,
    updatedAt: c.updated_at ? s(c.updated_at) : null,
  };
}

export type ObligationView = {
  id: string;
  description: string;
  counterparty: string | null;
  currency: string;
  amount: string;
  covered: string;
  dueDate: string;
  status: string;
  evaluation: FxEvaluation;
  reference: ReferencePrice | null;
  fundingCurrency: string;
  conversion: ConversionView | null;
};

export type FxOverview = {
  obligations: ObligationView[];
  exposure: Array<{ currency: string; amount: string }>;
  next: ObligationView | null;
  proposal: ConversionView | null;
  referenceSource: "belo_public" | "synthetic" | null;
};

async function localBalances(userId: string): Promise<Record<string, string> | null> {
  try {
    const balances = await (await readerFor(userId)).getBalances(userId);
    const out: Record<string, string> = {};
    for (const [iso, meta] of Object.entries(LOCAL_CURRENCIES)) {
      const row = balances.find((b) => b.currency === meta.belo);
      out[iso] = row ? row.amount : "0";
    }
    return out;
  } catch {
    return null;
  }
}

export async function loadFxOverview(
  userId: string,
  opts: { fxRules?: FxRules; now?: Date } = {},
): Promise<FxOverview> {
  const fxRules = opts.fxRules ?? (await getLiquiditySettings(userId)).fxRules;
  const [obligations, conversions, book, locals] = await Promise.all([
    listObligations(userId),
    listConversions(userId),
    loadPriceBook(userId),
    localBalances(userId),
  ]);
  const open = obligations.filter((o) => s(o.status) === "open");
  // Si no se puede leer el saldo local, se asume que no cubre nada (conservador).
  const covered = coverageFromBalance(
    open.map((o) => ({ id: s(o.id), currency: s(o.currency), amount: d(s(o.amount)).toFixed(2), dueDate: s(o.due_date) })),
    locals ?? {},
  );

  const views: ObligationView[] = obligations.map((o) => {
    const rule: FxRule | null = fxRules.rules.find((r) => r.currency === s(o.currency)) ?? null;
    const funding = rule?.fundingCurrency ?? "USDT";
    const pair = pairCodeFor(funding, s(o.currency));
    const reference = pair ? referenceFor(book, pair) : null;
    const active = conversions.find(
      (c) => s(c.obligation_id) === s(o.id) && FX_ACTIVE_STATES.includes(s(c.state)),
    );
    const latest = active ?? conversions.find((c) => s(c.obligation_id) === s(o.id)) ?? null;
    const amount = d(s(o.amount)).toFixed(2);
    const evaluation =
      s(o.status) === "covered"
        ? { status: "covered" as const, needed: "0.00", daysToDue: 0, estimatedFunding: null, meetsTarget: null, reasons: ["La factura ya está cubierta."] }
        : evaluateObligation({
            amount,
            covered: covered[s(o.id)] ?? "0.00",
            dueDate: s(o.due_date),
            rule,
            // Soportada solo si Belo publica el par (o la demo lo simula).
            supported: Boolean(reference) && Boolean(beloCode(s(o.currency))),
            reference,
            now: opts.now,
          });
    return {
      id: s(o.id),
      description: s(o.description),
      counterparty: o.counterparty ? s(o.counterparty) : null,
      currency: s(o.currency),
      amount,
      covered: covered[s(o.id)] ?? (s(o.status) === "covered" ? amount : "0.00"),
      dueDate: s(o.due_date).slice(0, 10),
      status: s(o.status),
      evaluation,
      reference,
      fundingCurrency: funding,
      conversion: latest ? presentConversion(latest) : null,
    };
  });

  const pending = views.filter((v) => v.status === "open" && d(v.evaluation.needed).gt(0));
  const exposure = Object.values(
    pending.reduce<Record<string, { currency: string; amount: string }>>((acc, v) => {
      acc[v.currency] = { currency: v.currency, amount: add(acc[v.currency]?.amount ?? "0.00", v.evaluation.needed) };
      return acc;
    }, {}),
  );
  const next = [...pending].sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0] ?? null;
  const proposal =
    views
      .map((v) => v.conversion)
      .find((c) => c && c.state === "QUOTED" && c.expiresAt && new Date(c.expiresAt) > new Date()) ?? null;
  return { obligations: views, exposure, next, proposal, referenceSource: book?.source ?? null };
}

/**
 * Vigilancia proactiva: cuando una factura cumple las condiciones (o entra en
 * su fecha límite), el agente pide la cotización a Belo. Cotizar no mueve
 * dinero; convertir sigue exigiendo la aprobación de la persona.
 */
export async function monitorFx(userId: string, now = new Date()) {
  const { fxRules } = await getLiquiditySettings(userId);
  if (fxRules.rules.length === 0) return { prepared: 0 };
  const conversions = await listConversions(userId);

  // Cotizaciones vencidas: se marcan, nunca se usan.
  for (const c of conversions) {
    if (s(c.state) === "QUOTED" && c.quote_expires_at && new Date(s(c.quote_expires_at)) <= now) {
      await claimConversion(userId, s(c.id), "QUOTED", { state: "QUOTE_EXPIRED" });
    }
  }

  const overview = await loadFxOverview(userId, { fxRules, now });
  let prepared = 0;
  for (const o of overview.obligations) {
    if (o.status !== "open") continue;
    if (!["ready", "priority"].includes(o.evaluation.status)) continue;
    if (o.conversion && FX_ACTIVE_STATES.includes(o.conversion.state)) continue;
    const last = conversions
      .filter((c) => s(c.obligation_id) === o.id)
      .map((c) => new Date(s(c.created_at)).getTime())
      .sort((a, b) => b - a)[0];
    if (last && now.getTime() - last < FX_REQUOTE_COOLDOWN_MS) continue;
    const result = await prepareFxConversion(userId, o.id, { auto: true, now }).catch(() => null);
    if (result?.state === "QUOTED") prepared += 1;
  }
  return { prepared };
}

/** Prepara (o vuelve a pedir) la cotización de una factura. */
export async function prepareFxConversion(
  userId: string,
  obligationId: string,
  opts: { auto?: boolean; now?: Date } = {},
) {
  const obligation = await getObligation(userId, obligationId);
  if (!obligation) throw new PaymentError("No encontré esa factura.");
  const overview = await loadFxOverview(userId, { now: opts.now });
  const view = overview.obligations.find((o) => o.id === obligationId);
  if (!view || view.status !== "open") throw new PaymentError("Esta factura no está pendiente.");
  const ev = view.evaluation;
  if (!["ready", "priority"].includes(ev.status)) {
    throw new PaymentError(ev.reasons[0] ?? "La factura no cumple las condiciones para convertir.", "No se convirtió nada.");
  }
  const pair = pairCodeFor(view.fundingCurrency, view.currency);
  const local = beloCode(view.currency);
  if (!pair || !local) throw new PaymentError("Belo no ofrece esta conversión ahora.");

  const created = await createConversion({
    userId,
    obligationId,
    pairCode: pair,
    fromCurrency: view.fundingCurrency,
    toCurrency: local,
    toAmount: ev.needed,
    priority: ev.status === "priority",
    reasons: ev.reasons,
  });
  if (!created) {
    throw new PaymentError("Ya hay una conversión en curso para esta factura.", "Revísala antes de pedir otra.");
  }
  await writeAudit({
    userId,
    actor: "agent",
    action: "fx.proposed",
    entityId: s(created.id),
    payload: {
      obligationId,
      needed: `${ev.needed} ${view.currency}`,
      status: ev.status,
      auto: Boolean(opts.auto),
      reference: view.reference ? { bid: view.reference.bid, source: view.reference.source } : null,
    },
  });
  return (await previewFxConversion({ userId, conversionId: s(created.id) })) as Row;
}

// --- Caja ociosa ------------------------------------------------------------------

export type LiquidityOverview = {
  status: "ok" | "unavailable";
  message: string | null;
  surplus: SurplusResult | null;
  commitments: Commitment[];
  horizonDays: number;
  yieldInfo: YieldInfo;
  rescue: RescuePlan;
  moves: Row[];
  pendingMove: Row | null;
  canMove: boolean;
};

function payrollDueAt(payday: Parameters<typeof paydayInfo>[0], now: Date): Date {
  const info = paydayInfo(payday, now);
  return new Date(now.getTime() + Math.max(0, info.daysLeft) * 24 * 3_600_000);
}

export async function loadLiquidityOverview(
  userId: string,
  opts: { liquidityRules?: LiquidityRules; fx?: FxOverview; now?: Date } = {},
): Promise<LiquidityOverview> {
  const now = opts.now ?? new Date();
  const settings = await getLiquiditySettings(userId);
  const rules = opts.liquidityRules ?? settings.liquidityRules;
  const currency = rules.currency;
  const horizonMs = rules.horizonDays * 24 * 3_600_000;
  const [cashData, yieldInfo, moves, fx, team, rulesLoaded, proposals] = await Promise.all([
    loadCash(userId, { currency }),
    loadYieldInfo(userId),
    listYieldMoves(userId),
    opts.fx ? Promise.resolve(opts.fx) : loadFxOverview(userId, { now }),
    listCollaborators(userId),
    loadRules(userId),
    listDistributionProposals(userId, "proposed"),
  ]);
  const pendingMove = moves.find((m) => ["PROPOSED", "APPROVED", "PROCESSING"].includes(s(m.state))) ?? null;
  const base = {
    horizonDays: rules.horizonDays,
    yieldInfo,
    moves,
    pendingMove,
    canMove: yieldInfo.status === "ok" && yieldInfo.products.some((p) => p.canMove),
  };
  const cash = cashData.cash;
  if (!cash) {
    return { ...base, status: "unavailable", message: "No pude leer tu saldo, así que no calculo excedentes. No se movió dinero.", surplus: null, commitments: [], rescue: { status: "none" } };
  }

  const commitments: Commitment[] = [];
  if (d(cash.compromisosDetalle.obligaciones).gt(0)) {
    commitments.push({ kind: "fixed", label: "Compromisos fijos", amount: cash.compromisosDetalle.obligaciones, dueAt: null });
  }
  const inFlight = add(cash.compromisosDetalle.pagosEnCurso, cash.corridaReservada);
  if (d(inFlight).gt(0)) {
    commitments.push({ kind: "payments", label: "Pagos y conversiones preparados o en curso", amount: inFlight, dueAt: null });
  }

  // Nómina que vence en el horizonte y aún no está preparada ni enviada.
  const run = await getOrCreatePayrollRun(userId, limaPeriod(now));
  const runPayments = await listPaymentsForRun(userId, s(run.id));
  const covered = new Set(
    runPayments
      .filter((p) => (p.kind ?? "payroll") === "payroll" && ((BUDGET_STATES as readonly string[]).includes(s(p.state))))
      .map((p) => s(p.collaborator_id)),
  );
  const dueAt = payrollDueAt(rulesLoaded.rules.payroll.payday, now);
  if (dueAt.getTime() - now.getTime() <= horizonMs) {
    const pendingPayroll = team
      .filter((c) => c.active && c.currency === currency && !covered.has(c.id))
      .reduce((acc, c) => add(acc, s(c.agreed_amount)), "0.00");
    if (d(pendingPayroll).gt(0)) {
      commitments.push({ kind: "payroll", label: "Nómina del mes", amount: pendingPayroll, dueAt: dueAt.toISOString() });
    }
  }

  // Facturas en moneda local dentro del horizonte que todavía no tienen una conversión en curso.
  for (const o of fx.obligations) {
    if (o.status !== "open" || d(o.evaluation.needed).lte(0) || o.fundingCurrency !== currency) continue;
    if (o.evaluation.daysToDue * 24 * 3_600_000 > horizonMs) continue;
    const c = o.conversion;
    if (c && ["USER_APPROVED", "CONFIRMING", "SUBMITTED", "AWAITING_BELO_APPROVAL", "PENDING", "UNKNOWN"].includes(c.state)) continue;
    const amount =
      c && c.state === "QUOTED" && c.fromAmount
        ? c.fromAmount
        : o.reference
          ? d(o.evaluation.needed).div(d(o.reference.bid)).toDecimalPlaces(2, 2).toFixed(2)
          : null;
    if (!amount) {
      return { ...base, status: "unavailable", message: `No pude estimar cuánto ${currency} necesita la factura «${o.description}». Sin ese dato no calculo excedentes.`, surplus: null, commitments, rescue: { status: "none" } };
    }
    const due = new Date(`${o.dueDate}T12:00:00-05:00`).toISOString();
    commitments.push({ kind: "fx", label: `Factura ${o.description}`, amount, dueAt: due });
  }

  // Ingresos sin distribuir: se reserva lo que tus reglas separarían en impuestos y operación.
  const pendingReserves = proposals
    .filter((p) => s(p.currency) === currency)
    .flatMap((p) => (Array.isArray(p.slices) ? (p.slices as Array<{ envelope: string; amount: string }>) : []))
    .filter((sl) => sl.envelope === "taxes" || sl.envelope === "operations")
    .reduce((acc, sl) => add(acc, sl.amount), "0.00");

  const invested =
    yieldInfo.status === "ok"
      ? yieldInfo.products
          .filter((p) => p.currency === currency && p.kind !== "balance")
          .reduce((acc, p) => add(acc, p.held), "0.00")
      : "0.00";

  const surplus = computeSurplus({
    currency,
    balance: cash.saldo,
    commitments,
    reserves: add(cash.reservas, pendingReserves),
    minBalance: rules.minBalance,
    emergencyReserve: rules.emergencyReserve,
    maxEligible: rules.maxEligible,
    invested,
  });

  const movable = yieldInfo.status === "ok" ? yieldInfo.products.find((p) => p.canMove && d(p.held).gt(0)) : undefined;
  const termsSource = movable ?? (yieldInfo.status === "ok" ? yieldInfo.products.find((p) => p.kind === "vault" && d(p.held).gt(0)) : undefined);
  const rescue = termsSource
    ? planRescue({
        invested: termsSource.held,
        shortfall: surplus.shortfall,
        needAt: surplus.nextNeed?.dueAt ?? null,
        terms: termsSource.terms,
        marginHours: rules.rescueMarginHours,
        now,
      })
    : ({ status: "none" } as RescuePlan);

  return { ...base, status: "ok", message: null, surplus, commitments, rescue };
}

// --- Movimientos de rendimiento (solo demo) -------------------------------------

const PROPOSAL_TTL_MS = 15 * 60_000;

function termsHash(parts: unknown[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

async function requireDemo(userId: string) {
  if (!(await isDemoUser(userId))) {
    throw new PaymentError(
      "Belo no permite que Reparto mueva dinero a productos de rendimiento: sus herramientas solo consultan bóvedas y tasas.",
      "Si decides hacerlo, muévelo desde la app de Belo.",
    );
  }
}

function eligibleProduct(products: YieldProduct[], rules: LiquidityRules): YieldProduct | null {
  return (
    products.find(
      (p) => p.canMove && rules.enabledProducts.includes(p.id) && p.currency === rules.currency && redemptionConfirmed(p.terms),
    ) ?? null
  );
}

export async function proposeYieldAllocation(userId: string, now = new Date()) {
  await requireDemo(userId);
  const { liquidityRules } = await getLiquiditySettings(userId);
  const overview = await loadLiquidityOverview(userId, { now });
  if (overview.status !== "ok" || !overview.surplus) throw new PaymentError(overview.message ?? "No pude calcular tu excedente.");
  if (overview.yieldInfo.status !== "ok") throw new PaymentError(overview.yieldInfo.message);
  const product = eligibleProduct(overview.yieldInfo.products, liquidityRules);
  if (!product) throw new PaymentError("No hay un producto habilitado en tus reglas de liquidez.", "Elige uno en Reglas de liquidez.");
  const amount = overview.surplus.eligible;
  if (d(amount).lte(0)) throw new PaymentError("No hay excedente: todo tu saldo está comprometido o protegido.", "No se movió dinero.");

  const terms = {
    productId: product.id,
    productName: product.name,
    rate: product.rate,
    rateSource: product.rateSource,
    maxRedemptionHours: product.terms.maxHours,
    amount,
    currency: product.currency,
    computedAt: now.toISOString(),
    surplus: overview.surplus.surplus,
  };
  const created = await createYieldMove({
    userId,
    direction: "allocate",
    productId: product.id,
    amount,
    currency: product.currency,
    terms,
    termsHash: termsHash(["allocate", terms]),
    simulated: true,
  });
  if (!created) throw new PaymentError("Ya hay una propuesta de liquidez abierta.", "Decídela antes de pedir otra.");
  await writeAudit({ userId, actor: "agent", action: "yield.proposed", entityId: s(created.id), payload: terms });
  return created;
}

export async function proposeYieldRedemption(userId: string, now = new Date()) {
  await requireDemo(userId);
  const overview = await loadLiquidityOverview(userId, { now });
  if (overview.yieldInfo.status !== "ok") throw new PaymentError(overview.yieldInfo.message);
  const product = overview.yieldInfo.products.find((p) => p.canMove && d(p.held).gt(0));
  if (!product) throw new PaymentError("No tienes fondos en productos de rendimiento.");
  const amount =
    overview.rescue.status === "ok" || overview.rescue.status === "insufficient_time"
      ? overview.rescue.amount
      : product.held;
  const maxHours = product.terms.maxHours;
  if (maxHours === null) throw new PaymentError("El proveedor no confirma el plazo de rescate.");
  const terms = {
    productId: product.id,
    productName: product.name,
    amount,
    currency: product.currency,
    maxRedemptionHours: maxHours,
    computedAt: now.toISOString(),
    availableNoEarlierThan: new Date(now.getTime() + maxHours * 3_600_000).toISOString(),
    rescueStatus: overview.rescue.status,
  };
  const created = await createYieldMove({
    userId,
    direction: "redeem",
    productId: product.id,
    amount,
    currency: product.currency,
    terms,
    termsHash: termsHash(["redeem", terms]),
    simulated: true,
  });
  if (!created) throw new PaymentError("Ya hay un rescate abierto.", "Espera a que termine o recházalo.");
  await writeAudit({ userId, actor: "agent", action: "yield.redeem_proposed", entityId: s(created.id), payload: terms });
  return created;
}

/** Aprueba una propuesta exacta. Se vuelve a calcular todo antes de mover el dinero simulado. */
export async function approveYieldMove(input: { userId: string; moveId: string; termsHashSeen: string; now?: Date }) {
  const { userId, moveId } = input;
  const now = input.now ?? new Date();
  await requireDemo(userId);
  const move = await getYieldMove(userId, moveId);
  if (!move) throw new PaymentError("No encontré esa propuesta.");
  if (s(move.state) !== "PROPOSED") throw new PaymentError("Esta propuesta ya se decidió.");
  if (s(move.terms_hash) !== input.termsHashSeen) {
    throw new PaymentError("La propuesta cambió desde que la viste. No se movió dinero.", "Revísala de nuevo.");
  }
  const created = new Date(s(move.created_at)).getTime();
  if (now.getTime() - created > PROPOSAL_TTL_MS) {
    await claimYieldMove(userId, moveId, "PROPOSED", { state: "EXPIRED" });
    throw new PaymentError("La propuesta venció: tu saldo pudo cambiar. No se movió dinero.", "Pide una propuesta nueva.");
  }
  const approved = await claimYieldMove(userId, moveId, "PROPOSED", { state: "APPROVED", decided_at: now.toISOString() });
  if (!approved) throw new PaymentError("Esta propuesta ya se decidió.");

  const amount = d(s(move.amount)).toFixed(2);
  const productId = s(move.product_id);
  if (s(move.direction) === "allocate") {
    // Revalidación: el excedente actual debe seguir cubriendo el importe.
    const overview = await loadLiquidityOverview(userId, { now });
    if (overview.status !== "ok" || !overview.surplus || d(amount).gt(d(overview.surplus.eligible))) {
      await claimYieldMove(userId, moveId, "APPROVED", { state: "BLOCKED" });
      await writeAudit({ userId, actor: "system", action: "yield.blocked", entityId: moveId, payload: { amount } });
      throw new PaymentError("Tu excedente ya no cubre este importe: algo se comprometió. No se movió dinero.", "Pide una propuesta nueva.");
    }
    await demoYieldAllocate(userId, productId, amount);
    const done = await claimYieldMove(userId, moveId, "APPROVED", { state: "SUCCESS" });
    await writeAudit({ userId, actor: "user", action: "yield.allocated", entityId: moveId, payload: { amount, productId, simulated: true } });
    return done;
  }
  const product = DEMO_YIELD_PRODUCTS.find((p) => p.id === productId);
  const hours = product?.maxRedemptionHours ?? 24;
  const processing = await claimYieldMove(userId, moveId, "APPROVED", {
    state: "PROCESSING",
    available_at: new Date(now.getTime() + hours * 3_600_000).toISOString(),
  });
  await writeAudit({ userId, actor: "user", action: "yield.redeem_requested", entityId: moveId, payload: { amount, productId, maxHours: hours, simulated: true } });
  return processing;
}

export async function rejectYieldMove(userId: string, moveId: string) {
  await requireDemo(userId);
  const done = await claimYieldMove(userId, moveId, "PROPOSED", { state: "CANCELLED", decided_at: new Date().toISOString() });
  if (!done) throw new PaymentError("Esta propuesta ya se decidió.");
  await writeAudit({ userId, actor: "user", action: "yield.rejected", entityId: moveId });
  return done;
}

/**
 * Solo demo: termina el plazo simulado de un rescate. Representa el paso del
 * tiempo; en un producto real el dinero vuelve cuando el proveedor lo libera.
 */
export async function settleDemoRedemption(userId: string, moveId: string) {
  await requireDemo(userId);
  const move = await getYieldMove(userId, moveId);
  if (!move || s(move.direction) !== "redeem") throw new PaymentError("No encontré ese rescate.");
  const claimed = await claimYieldMove(userId, moveId, "PROCESSING", { state: "SETTLING" });
  if (!claimed) throw new PaymentError("Ese rescate no está en proceso.");
  await demoYieldSettleRedemption(userId, s(move.product_id), d(s(move.amount)).toFixed(2));
  const done = await claimYieldMove(userId, moveId, "SETTLING", { state: "SUCCESS" });
  await writeAudit({ userId, actor: "system", action: "yield.redeemed", entityId: moveId, payload: { amount: s(move.amount), simulated: true } });
  return done;
}
