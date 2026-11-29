import { NextRequest, NextResponse } from "next/server";
import type { ZodType } from "zod";
import { getSupabase } from "@/lib/db/supabase";
import { getSession, type SessionPayload } from "@/lib/session";

/**
 * Defensas comunes de las rutas que cambian estado:
 * origen (CSRF), sesión, límite de solicitudes y validación de entrada.
 */

export function requestOrigins(req: NextRequest): string[] {
  const allowed = new Set<string>();
  const app = process.env.NEXT_PUBLIC_APP_URL;
  if (app) {
    try {
      allowed.add(new URL(app).origin);
    } catch {
      // URL de entorno inválida: se ignora.
    }
  }
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  if (host) {
    const proto =
      req.headers.get("x-forwarded-proto") ||
      (process.env.NODE_ENV === "production" ? "https" : "http");
    allowed.add(`${proto}://${host}`);
  }
  return [...allowed];
}

/** Un POST de otro sitio trae un Origin distinto del propio y se rechaza. */
export function originOk(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) {
    // Los navegadores siempre envían Origin en POST. Sin él solo se tolera fuera de producción.
    return process.env.NODE_ENV !== "production";
  }
  return requestOrigins(req).includes(origin.replace(/\/$/, ""));
}

type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();

/** Respaldo en memoria por instancia, solo si la base no responde. */
function memoryRateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= limit;
}

export function resetRateLimits() {
  buckets.clear();
}

const RATE_RETENTION_MS = 2 * 60 * 60_000;

/**
 * Límite compartido entre instancias: cada solicitud deja un evento en
 * `rate_events` y se cuentan los de la ventana. No es un contador atómico
 * (dos solicitudes simultáneas pueden pasar ambas en el borde); su objetivo es
 * frenar abusos, no proteger dinero: eso lo hacen las transiciones atómicas.
 */
export async function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
): Promise<boolean> {
  try {
    const db = getSupabase();
    const now = Date.now();
    const inserted = await db
      .from("rate_events")
      .insert({ key, created_at: new Date(now).toISOString() });
    if (inserted.error) throw inserted.error;
    const { count, error } = await db
      .from("rate_events")
      .select("id", { count: "exact", head: true })
      .eq("key", key)
      .gte("created_at", new Date(now - windowMs).toISOString());
    if (error || count === null || count === undefined) {
      throw error ?? new Error("sin conteo");
    }
    if (Math.random() < 0.02) {
      // Limpieza ocasional de eventos viejos; si falla no importa.
      void Promise.resolve(
        db
          .from("rate_events")
          .delete()
          .lt("created_at", new Date(now - RATE_RETENTION_MS).toISOString()),
      ).catch(() => undefined);
    }
    return count <= limit;
  } catch {
    return memoryRateLimit(key, limit, windowMs);
  }
}

export function clientIp(req: NextRequest): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "local"
  );
}

export function fail(message: string, status: number, extra?: object) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export type Guarded =
  | { ok: true; session: SessionPayload }
  | { ok: false; response: NextResponse };

/** Origen + sesión + límite. Úsalo al inicio de toda ruta que muta estado. */
export async function guardMutation(
  req: NextRequest,
  opts: { name: string; limit?: number; windowMs?: number },
): Promise<Guarded> {
  if (!originOk(req)) {
    return { ok: false, response: fail("Origen no permitido", 403) };
  }
  const session = await getSession();
  if (!session) {
    return { ok: false, response: fail("Sesión requerida", 401) };
  }
  const allowed = await rateLimit(
    `${opts.name}:${session.userId}`,
    opts.limit ?? 30,
    opts.windowMs ?? 60_000,
  );
  if (!allowed) {
    return {
      ok: false,
      response: fail(
        "Demasiadas solicitudes. No se movió dinero. Espera un momento.",
        429,
      ),
    };
  }
  return { ok: true, session };
}

export async function parseBody<T>(
  req: NextRequest,
  schema: ZodType<T>,
): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    raw = {};
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      response: fail("Los datos enviados no son válidos. No se movió dinero.", 400),
    };
  }
  return { ok: true, data: parsed.data };
}

/** Convierte un error de pago en la respuesta de 3 partes que ve el usuario. */
export function paymentErrorBody(err: unknown) {
  const e = (err ?? {}) as {
    userMessage?: string;
    nextAction?: string;
    moneyMoved?: boolean;
    message?: string;
  };
  return {
    moneyMoved: Boolean(e.moneyMoved),
    message: e.userMessage ?? "No se pudo completar la operación.",
    nextAction: e.nextAction ?? "Revisa el pago y prueba de nuevo.",
  };
}
