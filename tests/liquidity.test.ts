/**
 * Liquidez con el escenario demo (adaptador simulado + base en memoria).
 * Cubre la tabla de escenarios obligatorios. Ninguna prueba toca Belo.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  getDemoState,
  listAuditForEntity,
  saveDemoState,
} from "@/lib/db/queries";
import { demoDecideApproval, demoSetFxRate, type DemoState } from "@/lib/demo/adapter";
import { DEMO_FX_RULES, DEMO_LIQUIDITY_RULES, limaDatePlus } from "@/lib/demo/seed";
import { loadCash } from "@/lib/engine/context";
import {
  approveFxConversion,
  confirmFxConversion,
  rejectFxConversion,
} from "@/lib/engine/executor";
import { preparePayrollRun } from "@/lib/engine/payroll";
import {
  createObligation,
  getConversion,
  getObligation,
  listConversions,
  listObligations,
  saveLiquiditySettings,
  claimConversion,
} from "@/lib/liquidity/queries";
import {
  approveYieldMove,
  loadFxOverview,
  loadLiquidityOverview,
  monitorFx,
  prepareFxConversion,
  presentConversion,
  proposeYieldAllocation,
  proposeYieldRedemption,
  rejectYieldMove,
  settleDemoRedemption,
} from "@/lib/liquidity/service";
import { loadLiquidityPage } from "@/lib/liquidity/view";
import { demoAddIncome } from "@/lib/demo/adapter";
import { syncNow } from "@/lib/engine/sync";
import { newDemo } from "./helpers";

let userId: string;

beforeEach(async () => {
  userId = await newDemo();
});

async function setBalance(currency: string, amount: string) {
  const state = (await getDemoState<DemoState>(userId))!;
  const row = state.balances.find((b) => b.currency === currency);
  if (row) row.amount = amount;
  else state.balances.push({ currency, amount });
  await saveDemoState(userId, state);
}

async function setTarget(targetRate: string, extra: Partial<(typeof DEMO_FX_RULES.rules)[number]> = {}) {
  await saveLiquiditySettings(userId, {
    fxRules: { rules: [{ ...DEMO_FX_RULES.rules[0], targetRate, ...extra }] },
  });
}

async function invoice() {
  return (await listObligations(userId))[0];
}

describe("Cobertura FX: el agente vigila y propone", () => {
  it("la cotización cumple la regla: el agente prepara la propuesta por su cuenta", async () => {
    const page = await loadLiquidityPage(userId);
    const p = page.fx.proposal!;
    expect(p).toMatchObject({
      state: "QUOTED",
      pairCode: "USDT/PERt",
      fromCurrency: "USDT",
      toCurrency: "PEN",
      toAmount: "2000.00",
      // 2000 / 3,72 = 537,64 (redondeo hacia arriba) + comisión sintética 0,2 % = 1,08
      fromAmount: "538.72",
      feeAmount: "1.08",
      effectiveRate: "3.7125",
    });
    expect(p.quoteHash).toHaveLength(64);
    expect(page.fx.next?.evaluation.reasons[0]).toBe("La cotización cumple tus condiciones.");
    const audit = (await listAuditForEntity(userId, p.id)).map((e) => e.action);
    expect(audit).toEqual(expect.arrayContaining(["fx.proposed", "fx.quoted"]));
    // Preparar no convierte nada.
    const state = (await getDemoState<DemoState>(userId))!;
    expect(state.balances.find((b) => b.currency === "USDT")?.amount).toBe("5000.00");
  });

  it("vigilar dos veces no duplica la propuesta", async () => {
    await monitorFx(userId);
    await monitorFx(userId);
    await loadLiquidityPage(userId);
    expect(await listConversions(userId)).toHaveLength(1);
    await expect(prepareFxConversion(userId, String((await invoice()).id))).rejects.toMatchObject({
      userMessage: expect.stringContaining("Ya hay una conversión en curso"),
    });
  });

  it("la cotización no cumple la regla: no se prepara ni se convierte nada", async () => {
    await setTarget("3.80");
    const page = await loadLiquidityPage(userId);
    expect(page.fx.next?.evaluation.status).toBe("waiting_rate");
    expect(page.fx.proposal).toBeNull();
    expect(await listConversions(userId)).toHaveLength(0);
  });

  it("la referencia cumple pero la cotización real de Belo (con comisión) no: se bloquea", async () => {
    await setTarget("3.72"); // referencia 3,72 cumple; efectiva 3,7125 no
    await monitorFx(userId);
    const [c] = await listConversions(userId);
    expect(c.state).toBe("BLOCKED");
    expect(String((c.rule_reasons as string[])[0])).toMatch(/por debajo de tu objetivo de 3\.72/);
    expect((await loadFxOverview(userId)).proposal).toBeNull();
  });

  it("spread de referencia mayor al máximo: no convierte", async () => {
    await demoSetFxRate(userId, "USDT/PERt", "3.72", "3.95");
    const fx = await loadFxOverview(userId);
    expect(fx.next?.evaluation.status).toBe("spread_too_high");
  });

  it("factura próxima a vencer: se prioriza la cobertura aunque no llegue al objetivo, y se avisa", async () => {
    await setTarget("3.80");
    await createObligation({
      userId,
      description: "Alquiler de equipo",
      currency: "PEN",
      amount: "500.00",
      dueDate: limaDatePlus(1),
    });
    await monitorFx(userId);
    const conversions = await listConversions(userId);
    expect(conversions).toHaveLength(1);
    const c = presentConversion(conversions[0]);
    expect(c.state).toBe("QUOTED");
    expect(c.priority).toBe(true);
    expect(c.reasons[0]).toMatch(/vence pronto: se prioriza cubrirla aunque la cotización no alcance tu objetivo/);
  });

  it("moneda no soportada por Belo: se indica y no se cotiza", async () => {
    await createObligation({
      userId,
      description: "Diseñador en Bogotá",
      currency: "COP",
      amount: "800000.00",
      dueDate: limaDatePlus(3),
    });
    const fx = await loadFxOverview(userId);
    const cop = fx.obligations.find((o) => o.currency === "COP")!;
    expect(cop.evaluation.status).toBe("unsupported");
    expect(cop.evaluation.reasons[0]).toMatch(/Belo no ofrece esta conversión/);
    await expect(prepareFxConversion(userId, cop.id)).rejects.toBeDefined();
  });

  it("sin saldo libre suficiente: la propuesta se bloquea", async () => {
    await setBalance("USDT", "2600.00"); // disponible en Caja: 2.600 − 1.500 − 1.000 = 100
    await monitorFx(userId);
    const [c] = await listConversions(userId);
    expect(c.state).toBe("BLOCKED");
    expect(String((c.rule_reasons as string[])[0])).toMatch(/No hay saldo libre suficiente/);
  });

  it("supera el máximo de cobertura de la regla: se bloquea", async () => {
    await setTarget("3.70", { maxCoverage: "300.00" });
    await monitorFx(userId);
    const [c] = await listConversions(userId);
    expect(c.state).toBe("BLOCKED");
    expect(String((c.rule_reasons as string[])[0])).toMatch(/máximo de cobertura/);
  });
});

describe("Cobertura FX: aprobación, ejecución y resultado", () => {
  async function quoted() {
    const page = await loadLiquidityPage(userId);
    return page.fx.proposal!;
  }

  it("aprobar envía a Belo (simulado), espera su aprobación y al terminar la factura queda cubierta", async () => {
    const p = await quoted();
    await approveFxConversion({ userId, conversionId: p.id, quoteHashSeen: p.quoteHash! });
    const sent = await confirmFxConversion({ userId, conversionId: p.id });
    expect(sent?.state).toBe("AWAITING_BELO_APPROVAL");
    await demoDecideApproval(userId, String(sent?.belo_transaction_id), "approve");
    const { refreshFxConversion } = await import("@/lib/engine/executor");
    const done = await refreshFxConversion(userId, p.id);
    expect(done?.state).toBe("SUCCESS");
    expect((await getObligation(userId, p.obligationId))?.status).toBe("covered");
    const state = (await getDemoState<DemoState>(userId))!;
    expect(state.balances.find((b) => b.currency === "USDT")?.amount).toBe("4461.28");
    expect(state.balances.find((b) => b.currency === "PERt")?.amount).toBe("2000.00");
    const audit = (await listAuditForEntity(userId, p.id)).map((e) => e.action);
    expect(audit).toEqual(expect.arrayContaining(["fx.approved", "fx.submitted", "fx.succeeded"]));
  });

  it("cotización vencida: no se puede aprobar ni confirmar; se pide una nueva", async () => {
    const p = await quoted();
    await claimConversion(userId, p.id, "QUOTED", { quote_expires_at: new Date(Date.now() - 1000).toISOString() });
    const row = await getConversion(userId, p.id);
    const { conversionQuoteHash } = await import("@/lib/engine/executor");
    await expect(
      approveFxConversion({ userId, conversionId: p.id, quoteHashSeen: conversionQuoteHash(row!)! }),
    ).rejects.toMatchObject({ userMessage: expect.stringContaining("venció") });
    expect((await getConversion(userId, p.id))?.state).toBe("QUOTE_EXPIRED");
    const fresh = await prepareFxConversion(userId, p.obligationId);
    expect(fresh.state).toBe("QUOTED");
  });

  it("cotización modificada: la aprobación exige la cotización exacta que se vio", async () => {
    const p = await quoted();
    await claimConversion(userId, p.id, "QUOTED", { from_amount: "400.00" });
    await expect(
      approveFxConversion({ userId, conversionId: p.id, quoteHashSeen: p.quoteHash! }),
    ).rejects.toMatchObject({ userMessage: expect.stringContaining("cambió") });
  });

  it("el usuario rechaza: no se ejecuta y no se puede confirmar", async () => {
    const p = await quoted();
    await rejectFxConversion({ userId, conversionId: p.id });
    await expect(confirmFxConversion({ userId, conversionId: p.id })).rejects.toBeDefined();
    expect((await getObligation(userId, p.obligationId))?.status).toBe("open");
  });

  it("Belo rechaza: FAILED, no se mueve saldo y la factura sigue pendiente", async () => {
    const p = await quoted();
    await approveFxConversion({ userId, conversionId: p.id, quoteHashSeen: p.quoteHash! });
    const sent = await confirmFxConversion({ userId, conversionId: p.id });
    await demoDecideApproval(userId, String(sent?.belo_transaction_id), "reject");
    const { refreshFxConversion } = await import("@/lib/engine/executor");
    expect((await refreshFxConversion(userId, p.id))?.state).toBe("FAILED");
    expect((await getObligation(userId, p.obligationId))?.status).toBe("open");
    const state = (await getDemoState<DemoState>(userId))!;
    expect(state.balances.find((b) => b.currency === "USDT")?.amount).toBe("5000.00");
  });

  it("confirmaciones simultáneas de la misma conversión: una sola ejecución", async () => {
    const p = await quoted();
    await approveFxConversion({ userId, conversionId: p.id, quoteHashSeen: p.quoteHash! });
    const results = await Promise.allSettled([
      confirmFxConversion({ userId, conversionId: p.id }),
      confirmFxConversion({ userId, conversionId: p.id }),
      confirmFxConversion({ userId, conversionId: p.id }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const state = (await getDemoState<DemoState>(userId))!;
    const tx = state.txs[String((await getConversion(userId, p.id))?.belo_transaction_id)];
    expect(tx.confirmCalls).toBe(1);
  });

  it("dos conversiones sobre los mismos fondos: si no alcanzan para ambas, no pasan las dos", async () => {
    await createObligation({ userId, description: "Segunda factura", currency: "PEN", amount: "2000.00", dueDate: limaDatePlus(4) });
    await monitorFx(userId);
    const quotedRows = (await listConversions(userId)).filter((c) => c.state === "QUOTED");
    expect(quotedRows).toHaveLength(2);
    // Disponible en Caja: 3.300 − 1.500 − 1.000 = 800. Cada conversión pide 538,72: cabe una sola.
    await setBalance("USDT", "3300.00");
    const views = quotedRows.map(presentConversion);
    const results = await Promise.allSettled(
      views.map((v) => approveFxConversion({ userId, conversionId: v.id, quoteHashSeen: v.quoteHash! })),
    );
    expect(results.filter((r) => r.status === "fulfilled").length).toBeLessThanOrEqual(1);
    const approved = (await listConversions(userId)).filter((c) => c.state === "USER_APPROVED");
    expect(approved.length).toBeLessThanOrEqual(1);
  });

  it("si los fondos alcanzan para ambas, las dos se aprueban", async () => {
    await createObligation({ userId, description: "Segunda factura", currency: "PEN", amount: "2000.00", dueDate: limaDatePlus(4) });
    await monitorFx(userId);
    const views = (await listConversions(userId)).filter((c) => c.state === "QUOTED").map(presentConversion);
    for (const v of views) await approveFxConversion({ userId, conversionId: v.id, quoteHashSeen: v.quoteHash! });
    expect((await listConversions(userId)).filter((c) => c.state === "USER_APPROVED")).toHaveLength(2);
  });

  it("una conversión aprobada compromete esos fondos también para Pagos", async () => {
    const before = (await loadCash(userId)).cash!;
    const p = await quoted();
    await approveFxConversion({ userId, conversionId: p.id, quoteHashSeen: p.quoteHash! });
    const after = (await loadCash(userId)).cash!;
    expect(after.compromisos).toBe("1538.72");
    expect(after.disponible).toBe("1961.28");
    expect(before.disponible).toBe("2500.00");
  });
});

describe("Caja ociosa: excedente a 7 días", () => {
  it("el dinero comprometido no cuenta como excedente (escenario inicial: no hay excedente)", async () => {
    const page = await loadLiquidityPage(userId);
    const s = page.liquidity.surplus!;
    expect(page.liquidity.status).toBe("ok");
    // 5.000 − (1.000 fijos + 1.800 nómina + 538,72 factura) − 1.500 reservas − 1.000 protegido
    expect(s.balance).toBe("5000.00");
    expect(s.committed).toBe("3338.72");
    expect(s.reserves).toBe("1500.00");
    expect(s.protectedAmount).toBe("1000.00");
    expect(s.surplus).toBe("0.00");
    expect(s.shortfall).toBe("838.72");
    await expect(proposeYieldAllocation(userId)).rejects.toMatchObject({
      userMessage: expect.stringContaining("No hay excedente"),
    });
  });

  it("pago programado próximo: la nómina dentro del horizonte se protege; fuera de él no", async () => {
    const page = await loadLiquidityPage(userId);
    const payroll = page.liquidity.commitments.find((c) => c.kind === "payroll");
    const { paydayInfo } = await import("@/lib/agent/insights");
    const { daysLeft } = paydayInfo({ type: "last_day" });
    if (daysLeft <= 7) expect(payroll?.amount).toBe("1800.00");
    else expect(payroll).toBeUndefined();
    // Con la nómina ya preparada no se cuenta dos veces: pasa a "pagos preparados".
    await preparePayrollRun(userId);
    const after = await loadLiquidityOverview(userId);
    expect(after.commitments.find((c) => c.kind === "payroll")).toBeUndefined();
    expect(after.commitments.find((c) => c.kind === "payments")?.amount).toBe("1800.00");
  });

  it("un cobro grande genera excedente; su parte de reservas se descuenta aunque no esté distribuido", async () => {
    await demoAddIncome(userId, { amount: "6000.00", currency: "USDT", counterparty: "Acme Studio" });
    await syncNow(userId);
    const o = await loadLiquidityOverview(userId);
    const s = o.surplus!;
    // 11.000 − 3.338,72 − (1.500 + 30 % de 6.000) − 1.000 = 3.361,28; elegible con tope 2.000
    expect(s.reserves).toBe("3300.00");
    expect(s.surplus).toBe("3361.28");
    expect(s.eligible).toBe("2000.00");
  });

  it("asignar y rescatar (simulado): requiere aprobación, revalida y respeta el plazo del rescate", async () => {
    await demoAddIncome(userId, { amount: "6000.00", currency: "USDT", counterparty: "Acme Studio" });
    await syncNow(userId);
    const proposal = await proposeYieldAllocation(userId);
    expect(proposal).toMatchObject({ state: "PROPOSED", direction: "allocate", simulated: true });
    expect(String(proposal.amount)).toBe("2000");
    await expect(proposeYieldAllocation(userId)).rejects.toMatchObject({
      userMessage: expect.stringContaining("Ya hay una propuesta"),
    });
    await expect(
      approveYieldMove({ userId, moveId: String(proposal.id), termsHashSeen: "0".repeat(64) }),
    ).rejects.toMatchObject({ userMessage: expect.stringContaining("cambió") });

    const done = await approveYieldMove({ userId, moveId: String(proposal.id), termsHashSeen: String(proposal.terms_hash) });
    expect(done?.state).toBe("SUCCESS");
    let state = (await getDemoState<DemoState>(userId))!;
    expect(state.balances.find((b) => b.currency === "USDT")?.amount).toBe("9000.00");
    expect(state.yieldPositions?.["demo-usdt-flex"]).toBe("2000.00");
    // El tope de 2.000 ya está usado: no se ofrece destinar más.
    expect((await loadLiquidityOverview(userId)).surplus!.eligible).toBe("0.00");
    // Caja ve el saldo que de verdad queda disponible.
    expect((await loadCash(userId)).cash!.saldo).toBe("9000.00");

    const redeem = await proposeYieldRedemption(userId);
    const now = new Date();
    const processing = await approveYieldMove({ userId, moveId: String(redeem.id), termsHashSeen: String(redeem.terms_hash), now });
    expect(processing?.state).toBe("PROCESSING");
    // No se promete disponibilidad inmediata: no antes del plazo máximo del producto (24 h sintéticas).
    expect(new Date(String(processing?.available_at)).getTime()).toBe(now.getTime() + 24 * 3_600_000);
    state = (await getDemoState<DemoState>(userId))!;
    expect(state.balances.find((b) => b.currency === "USDT")?.amount).toBe("9000.00");

    await settleDemoRedemption(userId, String(redeem.id));
    state = (await getDemoState<DemoState>(userId))!;
    expect(state.balances.find((b) => b.currency === "USDT")?.amount).toBe("11000.00");
    expect(state.yieldPositions?.["demo-usdt-flex"]).toBe("0.00");
  });

  it("si algo se compromete después de proponer, la asignación se bloquea al aprobar", async () => {
    await demoAddIncome(userId, { amount: "6000.00", currency: "USDT", counterparty: "Acme Studio" });
    await syncNow(userId);
    const proposal = await proposeYieldAllocation(userId);
    await setBalance("USDT", "8000.00"); // salen 3.000: el excedente baja a 361,28
    await expect(
      approveYieldMove({ userId, moveId: String(proposal.id), termsHashSeen: String(proposal.terms_hash) }),
    ).rejects.toMatchObject({ userMessage: expect.stringContaining("ya no cubre") });
    const state = (await getDemoState<DemoState>(userId))!;
    expect(state.yieldPositions?.["demo-usdt-flex"] ?? "0").toBe("0");
  });

  it("una propuesta vieja vence y no se aplica", async () => {
    await demoAddIncome(userId, { amount: "6000.00", currency: "USDT", counterparty: "Acme Studio" });
    await syncNow(userId);
    const proposal = await proposeYieldAllocation(userId);
    await expect(
      approveYieldMove({
        userId,
        moveId: String(proposal.id),
        termsHashSeen: String(proposal.terms_hash),
        now: new Date(Date.now() + 16 * 60_000),
      }),
    ).rejects.toMatchObject({ userMessage: expect.stringContaining("venció") });
  });

  it("rechazar una propuesta no mueve nada", async () => {
    await demoAddIncome(userId, { amount: "6000.00", currency: "USDT", counterparty: "Acme Studio" });
    await syncNow(userId);
    const proposal = await proposeYieldAllocation(userId);
    await rejectYieldMove(userId, String(proposal.id));
    const state = (await getDemoState<DemoState>(userId))!;
    expect(state.yieldPositions?.["demo-usdt-flex"] ?? "0").toBe("0");
  });

  it("sin productos habilitados en tus reglas no se propone nada", async () => {
    await saveLiquiditySettings(userId, { liquidityRules: { ...DEMO_LIQUIDITY_RULES, enabledProducts: [] } });
    await demoAddIncome(userId, { amount: "6000.00", currency: "USDT", counterparty: "Acme Studio" });
    await syncNow(userId);
    await expect(proposeYieldAllocation(userId)).rejects.toMatchObject({
      userMessage: expect.stringContaining("No hay un producto habilitado"),
    });
  });
});

describe("Liquidez no rompe lo anterior", () => {
  it("Caja conserva sus cifras iniciales aunque el agente haya cotizado la factura", async () => {
    await loadLiquidityPage(userId);
    const cash = (await loadCash(userId)).cash!;
    expect(cash).toMatchObject({ saldo: "5000.00", reservas: "1500.00", compromisos: "1000.00", disponible: "2500.00" });
  });
});
