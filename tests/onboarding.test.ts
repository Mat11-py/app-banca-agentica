/** Bienvenida visual: una sola aparición por contexto, persistente y sin mezclar demo con cuenta real. */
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

import { POST as demoReset } from "@/app/api/demo/reset/route";
import { POST as demoStart } from "@/app/api/demo/start/route";
import { POST as complete } from "@/app/api/onboarding/route";
import { createUser } from "@/lib/db/queries";
import {
  DEMO_ONBOARDING_COOKIE,
  getOnboardingRow,
  onboardingToShow,
} from "@/lib/onboarding";
import { freshStore, newDemo } from "./helpers";

function post(handler: (r: NextRequest) => Promise<Response>, origin = "http://localhost") {
  return handler(
    new NextRequest("http://localhost/api/x", {
      method: "POST",
      headers: { "content-type": "application/json", host: "localhost", origin },
      body: "{}",
    }),
  );
}

async function shown(userId: string, demoCookieDone = false) {
  return onboardingToShow({ user: await getOnboardingRow(userId), demoCookieDone });
}

beforeEach(() => {
  freshStore();
  session.userId = null;
});

describe("decisión (función pura)", () => {
  it("cuenta real: se muestra hasta que hay fecha de finalización", () => {
    expect(onboardingToShow({ user: { is_demo: false, onboarding_completed_at: null }, demoCookieDone: false })).toBe("account");
    expect(onboardingToShow({ user: { is_demo: false, onboarding_completed_at: "2031-01-01T00:00:00Z" }, demoCookieDone: false })).toBeNull();
  });
  it("una cookie demo no afecta a una cuenta real", () => {
    expect(onboardingToShow({ user: { is_demo: false, onboarding_completed_at: null }, demoCookieDone: true })).toBe("account");
  });
  it("demo: se oculta con la marca del usuario o con la cookie del navegador", () => {
    expect(onboardingToShow({ user: { is_demo: true, demo_onboarding_completed: false }, demoCookieDone: false })).toBe("demo");
    expect(onboardingToShow({ user: { is_demo: true, demo_onboarding_completed: true }, demoCookieDone: false })).toBeNull();
    expect(onboardingToShow({ user: { is_demo: true, demo_onboarding_completed: false }, demoCookieDone: true })).toBeNull();
  });
  it("sin usuario no se muestra nada", () => {
    expect(onboardingToShow({ user: null, demoCookieDone: false })).toBeNull();
  });
});

describe("cuenta registrada", () => {
  it("una cuenta recién creada la ve; al completarla u omitirla queda guardada en la base", async () => {
    const user = await createUser("fp-nueva", "Nueva");
    session.userId = user.id;
    expect(await shown(user.id)).toBe("account");

    const res = await post(complete);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, context: "account" });
    // No deja cookie demo: el estado de la cuenta vive en la base (sirve en cualquier dispositivo).
    expect(res.headers.get("set-cookie") ?? "").not.toContain(DEMO_ONBOARDING_COOKIE);

    const row = await getOnboardingRow(user.id);
    expect(row?.onboarding_completed_at).toBeTruthy();
    expect(await shown(user.id)).toBeNull();
    // "Otro dispositivo": sin cookies, la decisión sale solo de la base.
    expect(await shown(user.id, false)).toBeNull();
  });

  it("completar dos veces no cambia la fecha original", async () => {
    const user = await createUser("fp-dos", "Dos");
    session.userId = user.id;
    await post(complete);
    const first = (await getOnboardingRow(user.id))?.onboarding_completed_at;
    await new Promise((r) => setTimeout(r, 5));
    await post(complete);
    expect((await getOnboardingRow(user.id))?.onboarding_completed_at).toBe(first);
  });

  it("completar la de una cuenta no marca nada de demo, y viceversa", async () => {
    const user = await createUser("fp-sola", "Sola");
    const demo = await newDemoKeepingStore();
    session.userId = user.id;
    await post(complete);
    expect((await getOnboardingRow(demo))?.demo_onboarding_completed).toBeFalsy();
    expect(await shown(demo)).toBe("demo");

    session.userId = demo;
    await post(complete);
    const other = await createUser("fp-otra", "Otra");
    expect(await shown(other.id)).toBe("account");
  });
});

describe("modo demo", () => {
  it("primer ingreso a la demo la muestra; al completarla deja la marca y una cookie del navegador", async () => {
    const userId = await newDemo();
    session.userId = userId;
    expect(await shown(userId)).toBe("demo");
    const res = await post(complete);
    expect(await res.json()).toMatchObject({ context: "demo" });
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`${DEMO_ONBOARDING_COOKIE}=done`);
    expect(cookie.toLowerCase()).toContain("httponly");
    expect((await getOnboardingRow(userId))?.demo_onboarding_completed).toBe(true);
    expect(await shown(userId)).toBeNull();
    // Una cuenta demo no recibe fecha de cuenta real.
    expect((await getOnboardingRow(userId))?.onboarding_completed_at ?? null).toBeNull();
  });

  it("reiniciar la demo no la vuelve a mostrar, aun sin cookie", async () => {
    const first = await newDemo();
    session.userId = first;
    await post(complete);
    expect((await post(demoReset)).status).toBe(200);
    const second = session.userId!;
    expect(second).not.toBe(first);
    expect(await shown(second, false)).toBeNull();
  });

  it("si no la completó, reiniciar no la oculta", async () => {
    const first = await newDemo();
    session.userId = first;
    await post(demoReset);
    expect(await shown(session.userId!)).toBe("demo");
  });

  it("volver a entrar a la demo desde el inicio: la cookie del navegador la mantiene oculta", async () => {
    const res = await post(demoStart);
    expect(res.status).toBe(303);
    const userId = session.userId!;
    expect(await shown(userId, false)).toBe("demo");
    expect(await shown(userId, true)).toBeNull();
  });
});

describe("seguridad", () => {
  it("sin sesión: 401; origen ajeno: 403", async () => {
    expect((await post(complete)).status).toBe(401);
    const id = (await createUser("fp-x", "X")).id;
    session.userId = id;
    expect((await post(complete, "https://evil.example")).status).toBe(403);
    expect(await shown(id)).toBe("account");
  });
});

/** Crea una demo sin reiniciar el almacén (para tener demo y cuenta real a la vez). */
async function newDemoKeepingStore() {
  const { createDemoWorld } = await import("@/lib/demo/seed");
  return createDemoWorld();
}
