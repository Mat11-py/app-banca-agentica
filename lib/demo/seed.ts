/**
 * Escenario demo sintético. Todos los datos son ilustrativos y se crean en un
 * usuario propio (`users.is_demo = true`), nunca ligado a una cuenta Belo.
 */
import {
  activateRules,
  createDemoUser,
  saveAllocations,
  saveDemoState,
  upsertAgencyProfile,
  upsertCollaborator,
  upsertIncomeTag,
  writeAudit,
} from "@/lib/db/queries";
import { allocateIncome } from "@/lib/engine/allocations";
import type { Rules } from "@/lib/engine/rules.schema";
import { initialDemoState } from "@/lib/demo/adapter";
import { createObligation, saveLiquiditySettings } from "@/lib/liquidity/queries";
import type { FxRules, LiquidityRules } from "@/lib/liquidity/rules";

/** Reglas FX demo: cubrir PEN con USDT si 1 USDT da al menos 3,70 PEN. */
export const DEMO_FX_RULES: FxRules = {
  rules: [
    {
      currency: "PEN",
      fundingCurrency: "USDT",
      maxCoverage: "1000.00",
      targetRate: "3.70",
      maxSpreadPct: "3",
      startDaysBefore: 10,
      deadlineDaysBefore: 2,
    },
  ],
};

export const DEMO_LIQUIDITY_RULES: LiquidityRules = {
  currency: "USDT",
  minBalance: "500.00",
  emergencyReserve: "500.00",
  horizonDays: 7,
  rescueMarginHours: 24,
  maxEligible: "2000.00",
  enabledProducts: ["demo-usdt-flex"],
};

/** Fecha (YYYY-MM-DD) en hora de Lima, a N días de hoy. */
export function limaDatePlus(days: number, now = new Date()): string {
  const base = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Lima",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const [y, m, d] = base.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export const DEMO_RULES: Rules = {
  allocation: { payroll: "40", taxes: "15", operations: "15" },
  payroll: {
    payday: { type: "last_day" },
    payAgreedAmountOnly: true,
    maxOverAgreedPct: "0",
  },
  destinations: { onlyRegisteredCollaborators: true },
  limits: {
    outsidePayrollRequiresApprovalAbove: { amount: "500.00", currency: "USDT" },
    monthlyOutflowCap: { amount: "2000.00", currency: "USDT" },
  },
};

export const DEMO_RULES_TEXT =
  "40% nómina, 15% impuestos, 15% operación. Solo pagar a colaboradores registrados. Presupuesto mensual de pagos: 2.000 USDT.";

export const DEMO_TEAM = [
  { name: "Ana Torres", country: "Perú", amount: "700.00", tag: "@ana.torres" },
  { name: "Bruno Díaz", country: "Argentina", amount: "600.00", tag: "@bruno.diaz" },
  { name: "Carla Mendoza", country: "Colombia", amount: "500.00", tag: "@carla.mendoza" },
];

export const DEMO_OBLIGATIONS = [
  { name: "Software y herramientas", amount: "400.00", currency: "USDT" },
  { name: "Oficina compartida", amount: "600.00", currency: "USDT" },
];

/** Crea un usuario demo completo y devuelve su id. */
export async function createDemoWorld(): Promise<string> {
  const user = await createDemoUser();
  const userId = user.id;

  const state = initialDemoState();
  await saveDemoState(userId, state);

  await activateRules({ userId, rawText: DEMO_RULES_TEXT, rules: DEMO_RULES });

  for (const member of DEMO_TEAM) {
    await upsertCollaborator(userId, {
      name: member.name,
      country: member.country,
      agreedAmount: member.amount,
      currency: "USDT",
      addressType: "BELOTAG",
      address: member.tag,
    });
  }

  await upsertAgencyProfile(userId, {
    agency_name: "Estudio Nómada (demo)",
    base_country: "PE",
    team_size: "3",
    clients: ["Acme Studio"],
    fixed_obligations: DEMO_OBLIGATIONS,
  });

  // El ingreso inicial ya tiene su distribución aceptada: las reservas se ven desde el primer segundo.
  const incomeId = state.order[0];
  const income = state.txs[incomeId];
  await saveAllocations({
    userId,
    sourceTransactionId: incomeId,
    ruleVersion: 1,
    slices: allocateIncome(
      { amount: income.amount, currency: income.currency },
      DEMO_RULES,
    ),
  });
  await upsertIncomeTag({
    userId,
    transactionId: incomeId,
    clientName: "Acme Studio",
    amount: income.amount,
    currency: income.currency,
  });

  // Liquidez: una factura en soles con vencimiento próximo y reglas de ejemplo.
  await saveLiquiditySettings(userId, {
    fxRules: DEMO_FX_RULES,
    liquidityRules: DEMO_LIQUIDITY_RULES,
  });
  await createObligation({
    userId,
    description: "Proveedor de producción en Lima",
    counterparty: "Estudio Andino SAC (demo)",
    currency: "PEN",
    amount: "2000.00",
    dueDate: limaDatePlus(5),
  });

  await writeAudit({
    userId,
    actor: "system",
    action: "demo.started",
    payload: { note: "Escenario sintético; movimientos simulados." },
  });
  return userId;
}
