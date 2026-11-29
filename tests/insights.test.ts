/**
 * Proactividad del agente: señales y sugerencias de regla que solo se aplican
 * con aprobación humana. Escenario demo + base en memoria; nada toca Belo.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/session", () => ({
  SESSION_COOKIE: "reparto_session",
  getSession: async () => (session.userId ? { userId: session.userId } : null),
  setSessionCookie: async (id: string) => {
    session.userId = id;
  },
  clearSessionCookie: async () => {
    session.userId = null;
  },
}));

import { POST as suggestionRoute } from "@/app/api/rules/suggestion/route";
import { runAgent } from "@/lib/agent";
import {
  budgetSignal,
  computeSuggestions,
  decideSuggestion,
  loadSignals,
  payrollGapSignal,
  paydayInfo,
  paydaySignal,
  sortSignals,
  unusualIncomeSignals,
} from "@/lib/agent/insights";
import { listRecentAudit } from "@/lib/db/queries";
import { demoAddIncome } from "@/lib/demo/adapter";
import { loadCajaData } from "@/lib/engine/caja";
import { loadRules } from "@/lib/engine/context";
import { preparePayrollRun } from "@/lib/engine/payroll";
import { proposePayment } from "@/lib/engine/propose";
import { syncNow } from "@/lib/engine/sync";
import { authorizeAndSend, newDemo, paymentOf } from "./helpers";

let userId: string;
const say = (content: string) => [{ role: "user" as const, content }];

beforeEach(async () => {
  delete process.env.GROQ_API_KEY;
  userId = await newDemo();
  session.userId = userId;
});

describe("señales (funciones puras)", () => {
  it("presupuesto: nada bajo el 80 %, aviso desde el 80 %, alerta al agotarse", () => {
    expect(budgetSignal({ used: "1500.00", cap: "2000.00", currency: "USDT" })).toBeNull();
    expect(budgetSignal({ used: "1800.00", cap: "2000.00", currency: "USDT" })).toMatchObject({
      tone: "warn",
      text: "Usaste el 90% del presupuesto del mes: quedan 200,00 USDT.",
    });
    expect(budgetSignal({ used: "2000.00", cap: "2000.00", currency: "USDT" })?.tone).toBe("danger");
    expect(budgetSignal({ used: "10.00", cap: null, currency: "USDT" })).toBeNull();
  });

  it("nómina sin cubrir: avisa cuánto falta", () => {
    expect(payrollGapSignal({ pendingPayroll: "1800.00", available: "1000.00", currency: "USDT" })?.text).toBe(
      "Para la nómina pendiente (1.800,00 USDT) te faltan 800,00 USDT de dinero disponible.",
    );
    expect(payrollGapSignal({ pendingPayroll: "1800.00", available: "2500.00", currency: "USDT" })).toBeNull();
  });

  it("día de pago: calcula en hora de Lima y solo avisa dentro de 5 días", () => {
    // 29 nov 2031, 23:30 en Lima = 30 nov 04:30 UTC: sigue siendo el 29 en Lima.
    const now = new Date("2031-11-30T04:30:00Z");
    expect(paydayInfo({ type: "last_day" }, now)).toEqual({ today: 29, payday: 30, daysLeft: 1 });
    expect(paydayInfo({ type: "day_of_month", day: 28 }, now).daysLeft).toBe(-1);
    expect(
      paydaySignal({ unsentPayroll: "1800.00", unsentCount: 3, currency: "USDT", payday: { type: "last_day" }, now })?.text,
    ).toBe("Mañana es el día de pago y 3 personas aún no tienen su pago enviado (1.800,00 USDT).");
    const early = new Date("2031-11-10T15:00:00Z");
    expect(paydaySignal({ unsentPayroll: "1800.00", unsentCount: 3, currency: "USDT", payday: { type: "last_day" }, now: early })).toBeNull();
    expect(paydaySignal({ unsentPayroll: "0.00", unsentCount: 0, currency: "USDT", payday: { type: "last_day" }, now })).toBeNull();
  });

  it("ingreso inusual: el doble o más de la mediana de los anteriores", () => {
    const prior = [
      { transactionId: "a", amount: "1000.00", currency: "USDT" },
      { transactionId: "b", amount: "1200.00", currency: "USDT" },
      { transactionId: "c", amount: "1100.00", currency: "USDT" },
    ];
    const proposal = (amount: string) => [
      { id: "p", client: "Brisa Labs", amount, currency: "USDT", sourceId: "new" },
    ];
    expect(unusualIncomeSignals({ proposals: proposal("2000.00"), priorIncomes: prior })).toEqual([]);
    expect(unusualIncomeSignals({ proposals: proposal("3300.00"), priorIncomes: prior })[0].text).toBe(
      "Ingreso inusual de Brisa Labs: 3.300,00 USDT es 3 veces lo habitual (1.100,00 USDT). Revísalo antes de aceptar la distribución.",
    );
    // Sin historial no hay con qué comparar: no se inventa un aviso.
    expect(unusualIncomeSignals({ proposals: proposal("9000.00"), priorIncomes: [] })).toEqual([]);
  });

  it("ordena por gravedad", () => {
    const sorted = sortSignals([
      { id: "a", tone: "info", text: "" },
      { id: "b", tone: "danger", text: "" },
      { id: "c", tone: "warn", text: "" },
    ]);
    expect(sorted.map((s) => s.id)).toEqual(["b", "c", "a"]);
  });
});

describe("señales con datos reales del escenario demo", () => {
  it("tras preparar la nómina (1.800 de 2.000) avisa del presupuesto al 90 %", async () => {
    await preparePayrollRun(userId);
    const signals = await loadSignals(userId, await loadCajaData(userId), new Date("2031-11-10T15:00:00Z"));
    expect(signals.map((s) => s.text)).toContain("Usaste el 90% del presupuesto del mes: quedan 200,00 USDT.");
  });

  it("cerca del día de pago, con nómina sin enviar, avisa; después de enviarla, no", async () => {
    const near = new Date("2031-11-28T15:00:00Z");
    const before = await loadSignals(userId, await loadCajaData(userId), near);
    expect(before.find((s) => s.id === "payday")?.text).toMatch(/3 personas aún no tienen su pago enviado/);

    const { payments } = await preparePayrollRun(userId);
    for (const p of payments) await authorizeAndSend(userId, String(p.id));
    const after = await loadSignals(userId, await loadCajaData(userId), near);
    expect(after.find((s) => s.id === "payday")).toBeUndefined();
  });

  it("un ingreso grande pendiente de distribuir genera un aviso", async () => {
    await demoAddIncome(userId, { amount: "12000.00", currency: "USDT", counterparty: "Brisa Labs" });
    await syncNow(userId);
    const signals = await loadSignals(userId, await loadCajaData(userId));
    expect(signals.some((s) => s.id.startsWith("income-") && s.text.includes("12.000,00 USDT"))).toBe(true);
  });

  it("un ingreso normal no genera aviso", async () => {
    await demoAddIncome(userId, { amount: "1200.00", currency: "USDT", counterparty: "Brisa Labs" });
    await syncNow(userId);
    const signals = await loadSignals(userId, await loadCajaData(userId));
    expect(signals.some((s) => s.id.startsWith("income-"))).toBe(false);
  });
});

describe("sugerencias de regla: el agente propone, tú decides", () => {
  async function blockedByBudget() {
    await preparePayrollRun(userId); // 1.800 de 2.000 comprometidos
    const result = await proposePayment(userId, { collaborator: "Ana", amount: "300", concept: "Honorarios" });
    expect(result.status).toBe("blocked");
    return (result as { payment: { id: string } }).payment.id;
  }

  it("un pago bloqueado solo por presupuesto, que cabe en el disponible, genera una sugerencia exacta", async () => {
    const paymentId = await blockedByBudget();
    const [suggestion] = await computeSuggestions(userId);
    expect(suggestion).toMatchObject({
      kind: "raise_monthly_cap",
      paymentId,
      recipient: "Ana Torres",
      currentCap: "2000.00",
      proposedCap: "2100.00",
    });
    expect(suggestion.text).toContain("¿Subir el presupuesto a 2.100,00 USDT?");
    // Sugerir no cambia nada.
    expect((await loadRules(userId)).rules.limits.monthlyOutflowCap?.amount).toBe("2000.00");
  });

  it("no sugiere nada si el dinero disponible tampoco alcanza", async () => {
    await preparePayrollRun(userId);
    const result = await proposePayment(userId, { collaborator: "Bruno", amount: "3000" });
    expect(result.status).toBe("blocked");
    expect(await computeSuggestions(userId)).toEqual([]);
  });

  it("aceptar crea una nueva versión de reglas, audita el cambio y destraba el pago al volver a pedirlo", async () => {
    await blockedByBudget();
    const [suggestion] = await computeSuggestions(userId);
    const before = await loadRules(userId);
    await decideSuggestion({ userId, suggestionId: suggestion.id, action: "accept" });
    const after = await loadRules(userId);
    expect(after.version).toBe(before.version + 1);
    expect(after.rules.limits.monthlyOutflowCap?.amount).toBe("2100.00");
    expect((await listRecentAudit(userId)).map((e) => e.action)).toContain("rules.suggestion_accepted");
    expect(await computeSuggestions(userId)).toEqual([]);

    const again = await proposePayment(userId, { collaborator: "Ana", amount: "300", concept: "Honorarios" });
    expect(again.status).toBe("proposed");
  });

  it("descartar no cambia las reglas y la sugerencia no vuelve", async () => {
    const paymentId = await blockedByBudget();
    const [suggestion] = await computeSuggestions(userId);
    await decideSuggestion({ userId, suggestionId: suggestion.id, action: "dismiss" });
    expect((await loadRules(userId)).rules.limits.monthlyOutflowCap?.amount).toBe("2000.00");
    expect(await computeSuggestions(userId)).toEqual([]);
    expect((await paymentOf(userId, paymentId)).state).toBe("BLOCKED");
  });

  it("una sugerencia vieja (las reglas cambiaron) ya no se puede aplicar", async () => {
    await blockedByBudget();
    const [suggestion] = await computeSuggestions(userId);
    await decideSuggestion({ userId, suggestionId: suggestion.id, action: "accept" });
    await expect(
      decideSuggestion({ userId, suggestionId: suggestion.id, action: "accept" }),
    ).rejects.toMatchObject({ userMessage: expect.stringContaining("ya no aplica") });
  });

  it("la ruta solo acepta el id; un valor enviado por el cliente se rechaza", async () => {
    await blockedByBudget();
    const [suggestion] = await computeSuggestions(userId);
    const post = (body: unknown, origin = "http://localhost") =>
      suggestionRoute(
        new NextRequest("http://localhost/api/rules/suggestion", {
          method: "POST",
          headers: { "content-type": "application/json", host: "localhost", origin },
          body: JSON.stringify(body),
        }),
      );
    expect((await post({ id: suggestion.id, action: "accept", proposedCap: "999999" })).status).toBe(400);
    expect((await post({ id: suggestion.id, action: "accept" }, "https://evil.example")).status).toBe(403);
    expect((await post({ id: "0".repeat(32), action: "accept" })).status).toBe(409);
    const ok = await post({ id: suggestion.id, action: "accept" });
    expect(ok.status).toBe(200);
    expect((await ok.json()).proposedCap).toBe("2100.00");
  });

  it("el agente avisa de la sugerencia en el chat, sin aplicarla", async () => {
    await preparePayrollRun(userId);
    const reply = await runAgent({ userId, messages: say("Paga 300 USDT a Ana por sus honorarios") });
    expect(reply.text).toContain("Supera el presupuesto mensual");
    expect(reply.text).toContain("solo se aplica si la apruebas");
    expect((await loadRules(userId)).rules.limits.monthlyOutflowCap?.amount).toBe("2000.00");
  });

  it("el resumen de caja incluye la señal más importante", async () => {
    await preparePayrollRun(userId);
    const reply = await runAgent({ userId, messages: say("¿Cuánto tengo disponible?") });
    expect(reply.text).toContain("2.500,00 USDT disponibles");
    expect(reply.text).toMatch(/presupuesto del mes/);
  });
});
