import { NextRequest, NextResponse } from "next/server";
import { deleteBeloConnection, isDemoUser, writeAudit } from "@/lib/db/queries";
import { fail, originOk } from "@/lib/security/guard";
import { clearSessionCookie, getSession } from "@/lib/session";

export const runtime = "nodejs";

/** Cierra la sesión. En cuentas reales también borra los tokens guardados de Belo. */
export async function POST(req: NextRequest) {
  if (!originOk(req)) return fail("Origen no permitido", 403);
  const session = await getSession();
  if (session && !(await isDemoUser(session.userId))) {
    await deleteBeloConnection(session.userId).catch(() => undefined);
    await writeAudit({
      userId: session.userId,
      actor: "user",
      action: "belo.disconnected",
    }).catch(() => undefined);
  }
  await clearSessionCookie();
  return NextResponse.json({ ok: true });
}