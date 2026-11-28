import { NextRequest, NextResponse } from "next/server";
import { deleteBeloConnection, writeAudit } from "@/lib/db/queries";
import { clearSessionCookie, getSession } from "@/lib/session";

export const runtime = "nodejs";

function originAllowed(req: NextRequest) {
  const origin = req.headers.get("origin");
  const app = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  if (!origin || !app) return false;
  return origin.replace(/\/$/, "") === app;
}

export async function POST(req: NextRequest) {
  if (!originAllowed(req)) {
    return NextResponse.json({ error: "Origen no permitido" }, { status: 403 });
  }

  const session = await getSession();
  if (session) {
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
