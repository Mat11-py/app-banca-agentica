/** Rutas API de Liquidez (handlers reales de Next, sesión simulada). */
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

import { POST as demoLiquidity } from "@/app/api/demo/liquidity/route";
import { GET as liquidityGet } from "@/app/api/liquidity/route";
import { POST as fxRoute } from "@/app/api/liquidity/fx/route";
import { PATCH as obligationsPatch, POST as obligationsPost } from "@/app/api/liquidity/obligations/route";
import { POST as rulesRoute } from "@/app/api/liquidity/rules/route";
import { POST as yieldRoute } from "@/app/api/liquidity/yield/route";
import { createUser } from "@/lib/db/queries";
import { DEMO_FX_RULES } from "@/lib/demo/seed";
import { newDemo } from "./helpers";

type Json = Record<string, unknown> & { [k: string]: never | unknown };

function post(handler: (r: NextRequest) => Promise<Response>, body: unknown, origin = "http://localhost", method = "POST") {
  return handler(
    new NextRequest("http://localhost/api/x", {
      method,
      headers: { "content-type": "application/json", host: "localhost", origin },
      body: JSON.stringify(body),
    }),
  );
}

let userId: string;
beforeEach(async () => {
  userId = await newDemo();
  session.userId = userId;
});

async function page() {
  const res = await liquidityGet();
  expect(res.status).toBe(200);
  return (await res.json()) as {
    demo: boolean;
    fx: { proposal: { id: string; quoteHash: string; state: string } | null; obligations: Array<{ id: string }> };
  };
}

describe("seguridad", () => {
  it("sin sesión: 401; origen ajeno: 403", async () => {
    session.userId = null;
    expect((await liquidityGet()).status).toBe(401);
    session.userId = userId;
    expect((await post(fxRoute, { action: "prepare", obligationId: crypto.randomUUID() }, "https://evil.example")).status).toBe(403);
    expect((await post(yieldRoute, { action: "propose_allocation" }, "https://evil.example")).status).toBe(403);
    expect((await post(rulesRoute, { fxRules: DEMO_FX_RULES }, "https://evil.example")).status).toBe(403);
  });

  it("el cliente no puede enviar importes ni tipos de cambio", async () => {
    const p = await page();
    const res = await post(fxRoute, {
      action: "approve",
      conversionId: p.fx.proposal!.id,
      quoteHash: p.fx.proposal!.quoteHash,
      fromAmount: "1.00",
    });
    expect(res.status).toBe(400);
  });

  it("entradas inválidas: 400", async () => {
    expect((await post(obligationsPost, { description: "x", currency: "PEN", amount: "0", dueDate: "2031-01-01" })).status).toBe(400);
    expect((await post(obligationsPost, { description: "x", currency: "XYZ", amount: "10", dueDate: "2031-01-01" })).status).toBe(400);
    const badRule = { rules: [{ ...DEMO_FX_RULES.rules[0], deadlineDaysBefore: 20, startDaysBefore: 5 }] };
    expect((await post(rulesRoute, { fxRules: badRule })).status).toBe(400);
  });

  it("las herramientas demo responden 403 a una cuenta real; mover a rendimiento también se rechaza", async () => {
    session.userId = (await createUser("real-rutas", "Real")).id;
    expect((await post(demoLiquidity, { action: "income" })).status).toBe(403);
    const res = await post(yieldRoute, { action: "propose_allocation" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as Json).message).toMatch(/Belo no permite que Reparto mueva dinero/);
  });
});

describe("flujo por API", () => {
  it("revisar y aprobar conversión → Belo (simulado) → completada", async () => {
    const p = await page();
    const approved = await post(fxRoute, { action: "approve", conversionId: p.fx.proposal!.id, quoteHash: p.fx.proposal!.quoteHash });
    expect(approved.status).toBe(200);
    expect(((await approved.json()) as { conversion: { state: string } }).conversion.state).toBe("AWAITING_BELO_APPROVAL");
    const decided = await post(demoLiquidity, { action: "belo_decision", conversionId: p.fx.proposal!.id, decision: "approve" });
    expect(((await decided.json()) as { conversion: { state: string } }).conversion.state).toBe("SUCCESS");
    // Aprobar otra vez la misma cotización no hace nada.
    expect((await post(fxRoute, { action: "approve", conversionId: p.fx.proposal!.id, quoteHash: p.fx.proposal!.quoteHash })).status).toBe(400);
  });

  it("registrar una factura, cotizarla a pedido y anular otra", async () => {
    const created = await post(obligationsPost, { description: "Hosting", currency: "PEN", amount: "300.00", dueDate: "2099-01-01" });
    expect(created.status).toBe(200);
    const id = ((await created.json()) as { obligation: { id: string } }).obligation.id;
    // Vence lejos: fuera de la ventana de vigilancia, no se puede cotizar todavía.
    const res = await post(fxRoute, { action: "prepare", obligationId: id });
    expect(res.status).toBe(400);
    expect(((await res.json()) as Json).message).toMatch(/Se vigila desde/);
    expect((await post(obligationsPatch, { id }, "http://localhost", "PATCH")).status).toBe(200);
    expect((await post(obligationsPatch, { id }, "http://localhost", "PATCH")).status).toBe(400);
  });

  it("cobro simulado → propuesta de liquidez → aprobación con su huella", async () => {
    await post(demoLiquidity, { action: "income" });
    const proposed = await post(yieldRoute, { action: "propose_allocation" });
    const move = ((await proposed.json()) as { move: { id: string; terms_hash: string } }).move;
    const approved = await post(yieldRoute, { action: "approve", moveId: move.id, termsHash: move.terms_hash });
    expect(((await approved.json()) as { move: { state: string } }).move.state).toBe("SUCCESS");
  });

  it("guardar reglas válidas sube la versión", async () => {
    const res = await post(rulesRoute, { fxRules: { rules: [{ ...DEMO_FX_RULES.rules[0], targetRate: "3.75" }] } });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { version: number }).version).toBe(2);
  });
});
