import { NextResponse } from "next/server";
import { toUserFacingError } from "@/lib/belo/errors";
import {
  getBeloConnection,
  isDemoUser,
  markConnectionStatus,
  writeAudit,
} from "@/lib/db/queries";
import { syncNow } from "@/lib/engine/sync";
import { fail, rateLimit } from "@/lib/security/guard";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

export async function GET() {
  const session = await getSession();
  if (!session) return fail("Necesitas iniciar sesión", 401);
  if (!(await rateLimit(`sync:${session.userId}`, 30, 60_000))) {
    return fail("Demasiadas consultas. Espera un momento.", 429);
  }

  const demo = await isDemoUser(session.userId);
  const connection = demo ? null : await getBeloConnection(session.userId);
  if (!demo && (!connection || connection.status === "disconnected")) {
    return fail("Conecta tu cuenta de Belo para continuar", 401);
  }

  try {
    const { balances, transactions } = await syncNow(session.userId);
    await writeAudit({
      userId: session.userId,
      actor: "system",
      action: "sync.ok",
      payload: { balanceCount: balances.length, simulated: demo },
    }).catch(() => undefined);
    return NextResponse.json({
      balances,
      transactions,
      scopesOk: demo ? true : connection?.scopes_ok,
      status: demo ? "demo" : connection?.status,
    });
  } catch (err) {
    const facing = toUserFacingError(err, { operation: "read" });
    if (!demo && /permiso|reconect/i.test(facing.userMessage)) {
      await markConnectionStatus(session.userId, "needs_reconnect", false);
    }
    console.error("[sync]", err instanceof Error ? err.message : "error");
    return NextResponse.json(
      {
        moneyMoved: facing.moneyMoved,
        message: facing.userMessage,
        nextAction: facing.nextAction,
      },
      { status: 502 },
    );
  }
}