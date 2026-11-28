import { NextResponse } from "next/server";
import { toUserFacingError } from "@/lib/belo/errors";
import { beloRead } from "@/lib/belo/tools";
import {
  getBeloConnection,
  markConnectionStatus,
  writeAudit,
} from "@/lib/db/queries";
import { syncIncomingDeposits } from "@/lib/engine/sync-income";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Necesitas iniciar sesión" }, { status: 401 });
  }

  const connection = await getBeloConnection(session.userId);
  if (!connection || connection.status === "disconnected") {
    return NextResponse.json(
      { error: "Conecta tu cuenta de Belo para continuar" },
      { status: 401 },
    );
  }

  try {
    const [balances, transactions] = await Promise.all([
      beloRead.getBalances(session.userId),
      beloRead.listTransactions(session.userId, { limit: 20, page: 1 }),
    ]);

    await syncIncomingDeposits(session.userId, transactions).catch(() => undefined);

    await writeAudit({
      userId: session.userId,
      actor: "system",
      action: "sync.ok",
      payload: { balanceCount: balances.length },
    }).catch(() => undefined);

    return NextResponse.json({
      balances,
      transactions,
      scopesOk: connection.scopes_ok,
      status: connection.status,
    });
  } catch (err) {
    const facing = toUserFacingError(err, { operation: "read" });
    if (/permiso|reconect/i.test(facing.userMessage)) {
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
