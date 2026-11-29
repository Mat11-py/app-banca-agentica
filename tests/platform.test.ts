/**
 * Plataforma: límite compartido entre instancias, limpieza de demos viejas y
 * envío en dos pasos (autorizar y, por separado, enviar).
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/session", () => ({
  SESSION_COOKIE: "reparto_session",
  getSession: async () => (session.userId ? { userId: session.userId } : null),
  setSessionCookie: async () => undefined,
  clearSessionCookie: async () => undefined,
}));

import { GET as cleanupRoute } from "@/app/api/cron/cleanup-demo/route";
import { POST as confirmRoute } from "@/app/api/payments/[id]/confirm/route";
import {
  createUser,
  isDemoUser,
  listCollaborators,
  updatePayment,
} from "@/lib/db/queries";
import { getSupabase } from "@/lib/db/supabase";
import { cleanupDemoUsers } from "@/lib/demo/cleanup";
import { createDemoWorld } from "@/lib/demo/seed";
import { preparePayrollRun } from "@/lib/engine/payroll";
import { rateLimit, resetRateLimits } from "@/lib/security/guard";
import { authorize, confirmCallsOf, freshStore, newDemo, paymentOf } from "./helpers";

beforeEach(() => {
  freshStore();
});

describe("límite de solicitudes compartido", () => {
  it("cuenta en la base: otra instancia (sin memoria local) ve el mismo límite", async () => {
    expect(await rateLimit("k1", 2, 60_000)).toBe(true);
    expect(await rateLimit("k1", 2, 60_000)).toBe(true);
    resetRateLimits(); // simula otra instancia con la memoria vacía
    expect(await rateLimit("k1", 2, 60_000)).toBe(false);
    expect(await rateLimit("otra-clave", 2, 60_000)).toBe(true);
  });

  it("los eventos fuera de la ventana no cuentan", async () => {
    await getSupabase()
      .from("rate_events")
      .insert([
        { key: "k2", created_at: new Date(Date.now() - 120_000).toISOString() },
        { key: "k2", created_at: new Date(Date.now() - 120_000).toISOString() },
      ]);
    expect(await rateLimit("k2", 1, 60_000)).toBe(true);
  });
});

describe("limpieza de escenarios demo", () => {
  it("borra solo demos de más de 24 h, con todo lo suyo, y nunca cuentas reales", async () => {
    const oldDemo = await createDemoWorld();
    const real = await createUser("cuenta-real", "Real");
    const db = getSupabase();
    // Envejece la demo y la cuenta real por igual.
    const past = new Date(Date.now() - 25 * 60 * 60_000).toISOString();
    await db.from("users").update({ created_at: past }).eq("id", oldDemo);
    await db.from("users").update({ created_at: past }).eq("id", real.id);
    const freshDemo = await createDemoWorld();

    expect(await cleanupDemoUsers()).toBe(1);
    expect(await listCollaborators(oldDemo)).toEqual([]);
    const audit = (await db.from("audit_log").select("*").eq("user_id", oldDemo)) as unknown as { data: unknown[] };
    expect(audit.data).toEqual([]);
    expect((await listCollaborators(freshDemo)).length).toBe(3);
    const realRow = (await db.from("users").select("*").eq("id", real.id).maybeSingle()) as unknown as {
      data: { id: string } | null;
    };
    expect(realRow.data?.id).toBe(real.id);
    expect(await isDemoUser(oldDemo)).toBe(false);
  });

  it("la ruta del cron exige el secreto", async () => {
    process.env.CRON_SECRET = "cron-test-secret";
    const call = (auth?: string) =>
      cleanupRoute(
        new NextRequest("http://localhost/api/cron/cleanup-demo", {
          headers: auth ? { authorization: auth } : {},
        }),
      );
    expect((await call()).status).toBe(401);
    expect((await call("Bearer otro")).status).toBe(401);
    expect((await call("Bearer cron-test-secret")).status).toBe(200);
    delete process.env.CRON_SECRET;
  });
});

describe("envío en dos pasos: autorizado y sin enviar se puede enviar después", () => {
  const post = (id: string) =>
    confirmRoute(
      new NextRequest(`http://localhost/api/payments/${id}/confirm`, {
        method: "POST",
        headers: { "content-type": "application/json", host: "localhost", origin: "http://localhost" },
        body: "{}",
      }),
      { params: Promise.resolve({ id }) },
    );

  it("un pago que quedó autorizado (por ejemplo, tras un corte) se envía una sola vez", async () => {
    const userId = await newDemo();
    session.userId = userId;
    const { payments } = await preparePayrollRun(userId);
    const id = String(payments[0].id);
    await authorize(userId, id);
    expect((await paymentOf(userId, id)).state).toBe("USER_APPROVED");

    const first = await post(id);
    expect(first.status).toBe(200);
    expect((await first.json()).payment.state).toBe("AWAITING_BELO_APPROVAL");
    expect((await post(id)).status).toBe(400);
    expect(await confirmCallsOf(userId, id)).toBe(1);
  });

  it("si la cotización venció mientras tanto, no se envía y se pide una nueva", async () => {
    const userId = await newDemo();
    session.userId = userId;
    const { payments } = await preparePayrollRun(userId);
    const id = String(payments[0].id);
    await authorize(userId, id);
    await updatePayment(userId, id, { quote_expires_at: new Date(Date.now() - 1000).toISOString() });
    const res = await post(id);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.moneyMoved).toBe(false);
    expect(json.payment.state).toBe("QUOTE_EXPIRED");
    expect(await confirmCallsOf(userId, id)).toBe(0);
  });

  it("no se puede enviar un pago que no autorizaste", async () => {
    const userId = await newDemo();
    session.userId = userId;
    const { payments } = await preparePayrollRun(userId);
    const id = String(payments[0].id);
    expect((await post(id)).status).toBe(400);
    expect(await confirmCallsOf(userId, id)).toBe(0);
  });
});
