/**
 * Project Ledger y política del proyecto sobre la base en memoria y el
 * adaptador demo. La IA (simulada) solo extrae; el código decide.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const groq = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@/lib/llm/groq", () => ({
  getGroq: () => ({ chat: { completions: { create: groq.create } } }),
  groqModel: () => "test-model",
}));

import { createUser, listCollaborators, upsertCollaborator } from "@/lib/db/queries";
import { demoAddIncome, demoDecideApproval } from "@/lib/demo/adapter";
import { PROJECT_DEMO_POLICY_TEXT, createProjectDemoWorld } from "@/lib/demo/project-seed";
import { confirmPayment, approvePayment } from "@/lib/engine/executor";
import { refreshPaymentStatus } from "@/lib/engine/executor";
import { proposePayment } from "@/lib/engine/propose";
import { syncNow } from "@/lib/engine/sync";
import { decideLedger } from "@/lib/project/ledger";
import { confirmPolicy, interpretPolicy } from "@/lib/project/policy-service";
import {
  claimLedger,
  getActivePolicyRow,
  getActiveProject,
  listLedger,
  listMembers,
  listPolicyRows,
  updateProject,
} from "@/lib/project/queries";
import { loadDraftSettlement, prepareSettlement } from "@/lib/project/settlement";
import { saveProjectSetup } from "@/lib/project/setup";
import { loadProjectProfile } from "@/lib/project/view";
import { freshStore } from "./helpers";

let userId: string;

beforeEach(async () => {
  freshStore();
  groq.create.mockReset();
  delete process.env.GROQ_API_KEY;
  userId = await createProjectDemoWorld();
});

async function project() {
  return (await getActiveProject(userId))!;
}

async function entryFor(amount: string, direction: "in" | "out") {
  const e = (await listLedger(userId)).find((x) => x.amount === amount && x.direction === direction);
  if (!e) throw new Error(`sin movimiento ${direction} ${amount}`);
  return e;
}

describe("Project Ledger: ingresos", () => {
  it("ingreso correctamente asignado: coincide con cliente y presupuesto → propuesta → el CEO confirma", async () => {
    const p = await project();
    await updateProject(userId, p.id, { name: p.name, clientName: p.clientName, budget: "15000.00", targetMarginPct: "30" });
    await demoAddIncome(userId, { amount: "1500.00", currency: "USDT", counterparty: "Acme Corp (cliente demo)" });
    await syncNow(userId);
    const e = await entryFor("1500.00", "in");
    expect(e).toMatchObject({ status: "proposed", source: "client_match", category: "INCOME", question: null });
    // Una propuesta no cuenta hasta confirmarla.
    expect((await loadProjectProfile(userId))!.figures.collected).toBe("10000.00");
    const done = await decideLedger(userId, e.id, { action: "confirm" });
    expect(done.status).toBe("confirmed");
    expect((await loadProjectProfile(userId))!.figures.collected).toBe("11500.00");
  });

  it("ingreso ambiguo: si supera lo que falta cobrar o el cliente no coincide del todo, pregunta y no asigna", async () => {
    await demoAddIncome(userId, { amount: "1500.00", currency: "USDT", counterparty: "Acme Corp (cliente demo)" });
    await demoAddIncome(userId, { amount: "800.00", currency: "USDT", counterparty: "Acme Studio" });
    await syncNow(userId);
    const over = await entryFor("1500.00", "in");
    expect(over.status).toBe("proposed");
    expect(over.question).toContain("supera lo que falta cobrar del proyecto");
    const partial = await entryFor("800.00", "in");
    expect(partial.question).toBe("¿«Acme Studio» es tu cliente Acme Corp?");
    expect((await loadProjectProfile(userId))!.figures.collected).toBe("10000.00");
    await decideLedger(userId, partial.id, { action: "dismiss" });
    expect((await entryFor("800.00", "in")).status).toBe("dismissed");
  });

  it("un cobro de otro cliente queda sin proyecto asignado; el CEO puede asignarlo", async () => {
    await demoAddIncome(userId, { amount: "1200.00", currency: "USDT", counterparty: "Brisa Labs (cliente demo)" });
    await syncNow(userId);
    const e = await entryFor("1200.00", "in");
    expect(e).toMatchObject({ status: "unassigned", projectId: null, category: null });
    await expect(decideLedger(userId, e.id, { action: "confirm" })).rejects.toThrow(/no tiene una propuesta/);
    await expect(decideLedger(userId, e.id, { action: "assign", category: "PASS_THROUGH" })).rejects.toThrow(/solo puede asignarse como ingreso/);
    const done = await decideLedger(userId, e.id, { action: "assign", category: "INCOME" });
    expect(done).toMatchObject({ status: "confirmed", source: "user", category: "INCOME" });
  });

  it("sincronizar dos veces no duplica movimientos", async () => {
    await syncNow(userId);
    const before = (await listLedger(userId)).length;
    await syncNow(userId);
    expect((await listLedger(userId)).length).toBe(before);
  });
});

describe("Project Ledger: egresos", () => {
  it("movimiento externo: «Sin proyecto asignado» con sugerencia; nada cuenta hasta confirmarlo", async () => {
    await syncNow(userId);
    const hosting = await entryFor("200.00", "out");
    expect(hosting).toMatchObject({ status: "proposed", source: "suggestion", category: "PASS_THROUGH" });
    expect((await loadProjectProfile(userId))!.figures.expenses).toBe("0.00");
    await decideLedger(userId, hosting.id, { action: "confirm" });
    expect((await loadProjectProfile(userId))!.figures.expenses).toBe("200.00");
  });

  it("lo confirmado no se modifica (ni por la app ni por la base)", async () => {
    await syncNow(userId);
    const hosting = await entryFor("200.00", "out");
    await decideLedger(userId, hosting.id, { action: "confirm" });
    await expect(decideLedger(userId, hosting.id, { action: "dismiss" })).rejects.toThrow(/ya está asignado/);
    await expect(
      claimLedger(userId, hosting.id, ["confirmed" as never], { category: "TAX_RESERVE" }),
    ).rejects.toThrow(/confirmada no se modifica/);
  });

  it("un pago al equipo exige elegir a una persona del proyecto", async () => {
    await syncNow(userId);
    const hosting = await entryFor("200.00", "out");
    await expect(decideLedger(userId, hosting.id, { action: "assign", category: "TEAM_PAYOUT" })).rejects.toThrow(/Elige a la persona/);
    await expect(decideLedger(userId, hosting.id, { action: "assign", category: "INCOME" })).rejects.toThrow(/no puede ser un ingreso/);
  });

  it("pago desde Reparto a alguien fuera del proyecto: queda sin proyecto asignado (no se asume)", async () => {
    await upsertCollaborator(userId, { name: "Diego", agreedAmount: "100.00", currency: "USDT", addressType: "BELOTAG", address: "$diego_ops" });
    const proposal = await proposePayment(userId, { collaborator: "Diego", amount: "100" });
    if (proposal.status !== "proposed") throw new Error(proposal.status);
    const p = proposal.payment;
    await approvePayment({ userId, paymentId: p.id, quoteHashSeen: p.quote!.hash });
    const sent = await confirmPayment({ userId, paymentId: p.id });
    await demoDecideApproval(userId, String(sent?.belo_transaction_id), "approve");
    await refreshPaymentStatus(userId, p.id);
    await syncNow(userId);
    const e = (await listLedger(userId)).find((x) => x.paymentId === p.id)!;
    expect(e).toMatchObject({ status: "unassigned", source: "reparto", projectId: null });
  });

  it("aislamiento: otra cuenta no puede decidir sobre estos movimientos", async () => {
    await syncNow(userId);
    const hosting = await entryFor("200.00", "out");
    const other = await createUser("otra-cuenta-ledger", "Otra");
    await expect(decideLedger(other.id, hosting.id, { action: "confirm" })).rejects.toThrow(/No hay un proyecto activo/);
  });
});

describe("política financiera", () => {
  it("texto del CEO → aclaración obligatoria del alcance del límite (los contratos lo superan)", async () => {
    const d = await interpretPolicy(userId, { text: PROJECT_DEMO_POLICY_TEXT });
    expect(d.ready).toBe(false);
    expect(d.draftId).toBeNull();
    expect(d.questions.map((q) => q.id)).toEqual(["approval_scope"]);
    expect(d.questions[0].question).toContain("Sofía (1.400,00 USDT), Ana (1.200,00 USDT), Mateo (650,00 USDT)");
    const ok = await interpretPolicy(userId, { text: PROJECT_DEMO_POLICY_TEXT, answers: { approval_scope: "outside_contract" } });
    expect(ok.ready).toBe(true);
    expect(ok.sentences).toContain("Pagos fuera de contrato mayores a 500,00 USDT: requieren tu aprobación.");
    expect(ok.assumptions).toContain("Los importes en USD se aplican en USDT, la moneda de tu cuenta.");
  });

  it("contradicciones: porcentajes que suman más de 100 y un tope que impide el margen objetivo", async () => {
    const d = await interpretPolicy(userId, { text: "Máximo 80% del cobro en costos de equipo; apartar 30% para reserva fiscal" });
    expect(d.ready).toBe(false);
    expect(d.questions.map((q) => q.id)).toEqual(expect.arrayContaining(["pct_sum", "team_vs_margin"]));
  });

  it("datos faltantes y valores en conflicto: pregunta en vez de asumir", async () => {
    const missing = await interpretPolicy(userId, { text: "Apartar 15% para reserva fiscal" });
    expect(missing.questions.map((q) => q.id)).toEqual(["team_cap"]);
    const answered = await interpretPolicy(userId, { text: "Apartar 15% para reserva fiscal", answers: { team_cap: "55" } });
    expect(answered.ready).toBe(true);
    expect(answered.sentences[0]).toBe("Costos de equipo: máximo 55% de lo cobrado.");

    const conflict = await interpretPolicy(userId, { text: "Máximo 60% en equipo. Máximo 50% en costos de equipo; reserva fiscal 15%" });
    expect(conflict.questions[0]).toMatchObject({ id: "team_cap", kind: "choice" });

    const vague = await interpretPolicy(userId, { text: "Máximo 60% en equipo; 15% de reserva fiscal; destinatarios sin BeloTag" });
    expect(vague.questions.map((q) => q.id)).toEqual(["no_belotag"]);

    const odd = await interpretPolicy(userId, { text: "Máximo 60% en equipo; 15% de reserva fiscal; y algo raro con los clientes grandes" });
    expect(odd.questions.map((q) => q.id)).toEqual(["unparsed"]);
  });

  it("ninguna política se activa sin confirmar exactamente lo revisado", async () => {
    const before = await getActivePolicyRow(userId, (await project()).id);
    const d = await interpretPolicy(userId, { text: "Máximo 50% en costos de equipo; apartar 20% para reserva fiscal" });
    expect(d.ready).toBe(true);
    expect((await getActivePolicyRow(userId, (await project()).id))?.id).toBe(before?.id);
    await expect(confirmPolicy(userId, d.draftId!, "c".repeat(64))).rejects.toThrow(/cambió desde que la revisaste/);
    const { version } = await confirmPolicy(userId, d.draftId!, d.hash!);
    expect(version).toBe(2);
    const rows = await listPolicyRows(userId, (await project()).id);
    expect(rows.filter((r) => r.status === "active")).toHaveLength(1);
    expect(rows.find((r) => r.version === 1)?.status).toBe("superseded");
    expect((await loadProjectProfile(userId))!.policyHistory.map((v) => [v.version, v.status])).toEqual([
      [2, "active"],
      [1, "superseded"],
    ]);
  });

  it("confirmaciones concurrentes de la política: una sola versión queda activa", async () => {
    const a = await interpretPolicy(userId, { text: "Máximo 50% en costos de equipo; apartar 20% para reserva fiscal" });
    const b = await interpretPolicy(userId, { text: "Máximo 55% en costos de equipo; apartar 15% para reserva fiscal" });
    const same = await Promise.allSettled([
      confirmPolicy(userId, a.draftId!, a.hash!),
      confirmPolicy(userId, a.draftId!, a.hash!),
    ]);
    expect(same.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await Promise.allSettled([confirmPolicy(userId, b.draftId!, b.hash!)]);
    const rows = await listPolicyRows(userId, (await project()).id);
    expect(rows.filter((r) => r.status === "active")).toHaveLength(1);
    const versions = rows.filter((r) => r.version !== null).map((r) => r.version);
    expect(new Set(versions).size).toBe(versions.length);
  });

  it("sin política confirmada, ningún pago del plan se prepara", async () => {
    const real = await createUser("cuenta-real-proyecto", "Real");
    const c = await upsertCollaborator(real.id, { name: "Sofía", agreedAmount: "1400.00", currency: "USDT", addressType: "BELOTAG", address: "$sofia" });
    await saveProjectSetup(real.id, {
      name: "Portal",
      clientName: "Acme",
      budget: "5000",
      targetMarginPct: "30",
      members: [{ collaboratorId: c.id, payModel: "fixed_monthly", rate: "1400" }],
    });
    const { auditSettlement } = await import("@/lib/project/audit");
    const { loadProjectState } = await import("@/lib/project/state");
    const state = (await loadProjectState(real.id))!;
    const audit = auditSettlement({
      ...state,
      items: [{ kind: "fixed", person: "Sofía", deliverable: null, hours: null, amount: null, urgent: false, duplicateHint: false, alreadyPaid: false, description: null, text: "Sofía cerró su mes" }],
      answers: {},
    });
    expect(audit.lines[0].status).toBe("BLOCKED");
    expect(audit.lines[0].reasons[0]).toContain("No hay una política confirmada");
  });
});

describe("la IA interpreta; el código decide", () => {
  it("si el reporte es difícil y hay modelo, el modelo extrae; un importe inflado igual lo frena el tope", async () => {
    process.env.GROQ_API_KEY = "test-key";
    groq.create.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              items: [
                { kind: "fixed", person: "Sofía", deliverable: "", hours: "", amount: "99999", urgent: false, duplicate: false, already_paid: false, description: "", text: "lo de Sofía" },
              ],
            }),
          },
        },
      ],
    });
    const out = await prepareSettlement(userId, { report: "eh, lo de Sofía ya sabés, cerrale lo del mes como siempre" });
    expect(out.status).toBe("prepared");
    const plan = (await loadDraftSettlement(userId))!;
    expect(plan.source).toBe("model");
    expect(plan.lines[0]).toMatchObject({ label: "Sofía", status: "BLOCKED" });
    expect(plan.lines[0].reasons.join(" ")).toContain("Supera el tope de equipo");
  });

  it("si el modelo responde algo inválido, se usa la lectura por reglas", async () => {
    process.env.GROQ_API_KEY = "test-key";
    groq.create.mockResolvedValue({ choices: [{ message: { content: "no es json" } }] });
    const out = await prepareSettlement(userId, { report: "Ana entregó el diseño UX, muchas gracias equipo" });
    expect(out.status).toBe("prepared");
    expect(groq.create).toHaveBeenCalled();
    const plan = (await loadDraftSettlement(userId))!;
    expect(plan.source).toBe("rules");
    expect(plan.lines[0]).toMatchObject({ label: "Ana", status: "READY" });
  });

  it("el modelo completa la política, pero las contradicciones las detecta el código", async () => {
    process.env.GROQ_API_KEY = "test-key";
    groq.create.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              team_cost_max_pct: "90",
              tax_reserve_pct: "20",
              approval_amount: "",
              approval_scope: "none",
              no_belotag: "none",
              out_of_budget: "none",
            }),
          },
        },
      ],
    });
    const d = await interpretPolicy(userId, { text: "que el equipo se lleve casi todo y guardemos algo para impuestos" });
    expect(d.source).toBe("model");
    expect(d.ready).toBe(false);
    expect(d.questions.map((q) => q.id)).toEqual(expect.arrayContaining(["pct_sum", "team_vs_margin"]));
  });
});

describe("configuración mínima (cuentas reales)", () => {
  it("crea el proyecto activo y conserva los ids de entregables al editar", async () => {
    const real = await createUser("cuenta-real-setup", "Real");
    const ana = await upsertCollaborator(real.id, { name: "Ana", agreedAmount: "1200.00", currency: "USDT", addressType: "BELOTAG", address: "$ana" });
    const input = {
      name: "Portal",
      clientName: "Acme",
      budget: "8000",
      targetMarginPct: "25",
      members: [{ collaboratorId: ana.id, payModel: "per_deliverable" as const, deliverables: [{ name: "Diseño UX", amount: "1200" }] }],
    };
    const p = await saveProjectSetup(real.id, input);
    const first = await listMembers(real.id, p.id);
    await saveProjectSetup(real.id, { ...input, budget: "9000" });
    const second = await listMembers(real.id, p.id);
    expect(second[0].deliverables[0].id).toBe(first[0].deliverables[0].id);
    expect((await getActiveProject(real.id))?.budget).toBe("9000.00");
    // Las personas de otra cuenta no se pueden sumar.
    const foreign = (await listCollaborators(userId))[0];
    await expect(
      saveProjectSetup(real.id, { ...input, members: [{ collaboratorId: foreign.id, payModel: "fixed_monthly", rate: "100" }] }),
    ).rejects.toThrow(/no está en tu equipo/);
  });
});
