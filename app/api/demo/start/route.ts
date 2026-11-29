import { NextRequest, NextResponse } from "next/server";
import { createDemoWorld } from "@/lib/demo/seed";
import { clientIp, fail, originOk, rateLimit } from "@/lib/security/guard";
import { setSessionCookie } from "@/lib/session";

export const runtime = "nodejs";

/** Entra al modo demo sin cuenta de Belo: crea un escenario sintético aislado. */
export async function POST(req: NextRequest) {
  if (!originOk(req)) return fail("Origen no permitido", 403);
  if (!(await rateLimit(`demo-start:${clientIp(req)}`, 20, 60 * 60_000))) {
    return fail("Demasiados intentos. Prueba más tarde.", 429);
  }
  const userId = await createDemoWorld();
  await setSessionCookie(userId);
  return NextResponse.redirect(new URL("/caja", req.url), 303);
}