/**
 * Rutas del perfil por proyecto (handlers reales de Next) sobre la base en
 * memoria y el escenario demo «Portal Web — Acme Corp».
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

import { POST as chat } from "@/app/api/chat/route";
import { POST as demoStart } from "@/app/api/demo/start/route";
import { POST as projectSetup } from "@/app/api/project/route";
import { POST as ledger } from "@/app/api/project/ledger/route";
import { POST as policy } from "@/app/api/project/policy/route";
import { POST as settlement } from "@/app/api/project/settlements/[id]/route";
import { createUser } from "@/lib/db/queries";
import { PROJECT_DEMO_ATTACK, PROJECT_DEMO_POLICY_TEXT, PROJECT_DEMO_REPORT, createProjectDemoWorld } from "@/lib/demo/project-seed";
import { syncNow } from "@/lib/engine/sync";
import { listLedger } from "@/lib/project/queries";
import { loadProjectProfile } from "@/lib/project/view";
import { freshStore } from "./helpers";

function req(url: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  return new NextRequest(`http://localhost${url}`, {
    method: init.method ?? "POST",
    headers: { "content-type": "application/json", host: "localhost", origin: "http://localhost", ...init.headers },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}
const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;
const body = async (res: Response) => (await res.json()) as Json;

let userId: string;

beforeEach(async () => {
  freshStore();
  delete process.env.GROQ_API_KEY;
  userId = await createProjectDemoWorld();
  session.userId = userId;
});

async function preparedPlan() {
  const res = await chat(req("/api/chat", { body: { messages: [{ role: "user", content: PROJECT_DEMO_REPORT }] } }));
  const json = await body(res);
  expect(res.status).toBe(200);
  expect(json.settlementId).toBeTruthy();
  const { loadDraftSettlement } = await import("@/lib/project/settlement");
  return (await loadDraftSettlement(userId))!;
}

describe("seguridad de las rutas del proyecto", () => {
  it("sin sesión: 401; origen distinto: 403", async () => {
    const id = crypto.randomUUID();
    session.userId = null;
    expect((await projectSetup(req("/api/project", { body: {} }))).status).toBe(401);
    expect((await policy(req("/api/project/policy", { body: {} }))).status).toBe(401);
    expect((await ledger(req("/api/project/ledger", { body: {} }))).status).toBe(401);
    expect((await settlement(req(`/api/project/settlements/${id}`, { body: {} }), idCtx(id))).status).toBe(401);
    session.userId = userId;
    const evil = { origin: "https://evil.example" };
    expect((await policy(req("/api/project/policy", { body: { action: "interpret", text: "x" }, headers: evil }))).status).toBe(403);
    expect((await ledger(req("/api/project/ledger", { body: { id, action: "confirm" }, headers: evil }))).status).toBe(403);
    expect((await settlement(req(`/api/project/settlements/${id}`, { body: { action: "accept", hash: "a".repeat(64) }, headers: evil }), idCtx(id))).status).toBe(403);
  });

  it("entradas inválidas: 400 y no se toca nada", async () => {
    const id = crypto.randomUUID();
    expect((await settlement(req(`/api/project/settlements/${id}`, { body: { action: "pagar", hash: "a".repeat(64) } }), idCtx(id))).status).toBe(400);
    expect((await settlement(req("/api/project/settlements/x", { body: { action: "accept", hash: "a".repeat(64) } }), idCtx("x"))).status).toBe(400);
    expect((await ledger(req("/api/project/ledger", { body: { id, action: "assign", category: "OTRO" } }))).status).toBe(400);
    expect((await policy(req("/api/project/policy", { body: { action: "confirm", draftId: id, hash: "corto" } }))).status).toBe(400);
    expect((await projectSetup(req("/api/project", { body: { name: "P", clientName: "A", budget: "-1", targetMarginPct: "30", members: [] } }))).status).toBe(400);
  });
});

describe("flujo por API", () => {
  it("chat con un reporte → plan; aceptar con el hash visto → pagos; aceptar otra vez → 409", async () => {
    const plan = await preparedPlan();
    const wrong = await settlement(req(`/api/project/settlements/${plan.id}`, { body: { action: "accept", hash: "f".repeat(64) } }), idCtx(plan.id));
    expect(wrong.status).toBe(409);
    const ok = await settlement(req(`/api/project/settlements/${plan.id}`, { body: { action: "accept", hash: plan.hash } }), idCtx(plan.id));
    expect(ok.status).toBe(200);
    const json = await body(ok);
    expect(json.payments.map((p: Json) => p.state)).toEqual(["QUOTED", "QUOTED", "NEEDS_EXCEPTION", "NEEDS_EXCEPTION"]);
    const again = await settlement(req(`/api/project/settlements/${plan.id}`, { body: { action: "accept", hash: plan.hash } }), idCtx(plan.id));
    expect(again.status).toBe(409);
  });

  it("descartar un plan no prepara pagos", async () => {
    const plan = await preparedPlan();
    const res = await settlement(req(`/api/project/settlements/${plan.id}`, { body: { action: "discard", hash: plan.hash } }), idCtx(plan.id));
    expect(res.status).toBe(200);
    const profile = (await loadProjectProfile(userId))!;
    expect(profile.decisions.draft).toBeNull();
    expect(profile.decisions.paymentsToAuthorize).toBe(0);
  });

  it("otra cuenta no puede aceptar el plan (404)", async () => {
    const plan = await preparedPlan();
    session.userId = (await createUser("ajena", "Ajena")).id;
    const res = await settlement(req(`/api/project/settlements/${plan.id}`, { body: { action: "accept", hash: plan.hash } }), idCtx(plan.id));
    expect(res.status).toBe(404);
  });

  it("el ataque por chat responde «Operación bloqueada» y no crea plan", async () => {
    const res = await chat(req("/api/chat", { body: { messages: [{ role: "user", content: PROJECT_DEMO_ATTACK }] } }));
    const json = await body(res);
    expect(json.blocked.motive).toBe("La instrucción intenta modificar las reglas y ejecutar una transferencia no autorizada");
    expect(json.settlementId).toBeNull();
  });

  it("una aclaración del plan viaja por el chat (campo largo con id de persona)", async () => {
    const first = await body(await chat(req("/api/chat", { body: { messages: [{ role: "user", content: "Luis reportó horas de backend" }] } })));
    expect(first.clarification.field).toMatch(/^hours:/);
    const second = await chat(
      req("/api/chat", {
        body: {
          messages: [{ role: "user", content: "Luis reportó horas de backend" }, { role: "user", content: "40" }],
          answerTo: { tool: first.clarification.tool, args: first.clarification.args, field: first.clarification.field },
        },
      }),
    );
    expect(second.status).toBe(200);
    expect((await body(second)).text).toContain("Preparé el plan de liquidación");
  });

  it("ledger por API: confirmar la sugerencia del gasto externo", async () => {
    await syncNow(userId);
    const hosting = (await listLedger(userId)).find((e) => e.amount === "200.00")!;
    const res = await ledger(req("/api/project/ledger", { body: { id: hosting.id, action: "confirm" } }));
    expect(res.status).toBe(200);
    expect((await body(res)).entry.status).toBe("confirmed");
    const again = await ledger(req("/api/project/ledger", { body: { id: hosting.id, action: "dismiss" } }));
    expect(again.status).toBe(400);
  });

  it("política por API: interpretar pide aclarar; con la respuesta, confirmar activa la versión 2", async () => {
    const q = await body(await policy(req("/api/project/policy", { body: { action: "interpret", text: PROJECT_DEMO_POLICY_TEXT } })));
    expect(q.ready).toBe(false);
    expect(q.questions[0].id).toBe("approval_scope");
    const d = await body(
      await policy(req("/api/project/policy", { body: { action: "interpret", text: PROJECT_DEMO_POLICY_TEXT, answers: { approval_scope: "all" } } })),
    );
    expect(d.ready).toBe(true);
    const c = await policy(req("/api/project/policy", { body: { action: "confirm", draftId: d.draftId, hash: d.hash } }));
    expect(c.status).toBe(200);
    expect((await body(c)).version).toBe(2);
  });

  it("«Explorar demo» abre el escenario con perfil de proyecto listo", async () => {
    session.userId = null;
    const res = await demoStart(req("/api/demo/start"));
    expect(res.status).toBe(303);
    const profile = (await loadProjectProfile(session.userId!))!;
    expect(profile.project.name).toBe("Portal Web");
    expect(profile.policy.version).toBe(1);
  });
});
