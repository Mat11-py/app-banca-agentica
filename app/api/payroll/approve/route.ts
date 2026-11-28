import { NextRequest, NextResponse } from "next/server";
import {
  confirmPayment,
  markUserApproved,
} from "@/lib/engine/executor";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

function originOk(req: NextRequest) {
  const origin = req.headers.get("origin");
  const app = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  if (!origin || !app) return process.env.NODE_ENV !== "production";
  return origin.replace(/\/$/, "") === app;
}

export async function POST(req: NextRequest) {
  if (!originOk(req)) {
    return NextResponse.json({ error: "Origen no permitido" }, { status: 403 });
  }
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Sesión requerida" }, { status: 401 });
  }

  const body = (await req.json()) as {
    payments?: Array<{ id: string; previewId: string }>;
  };
  if (!body.payments?.length) {
    return NextResponse.json({ error: "Sin pagos" }, { status: 400 });
  }

  const results = [];
  for (const item of body.payments) {
    try {
      await markUserApproved({
        userId: session.userId,
        paymentId: item.id,
        previewIdSeen: item.previewId,
      });
      const confirmed = await confirmPayment({
        userId: session.userId,
        paymentId: item.id,
        previewIdSeen: item.previewId,
      });
      results.push({ id: item.id, ok: true, payment: confirmed });
    } catch (err) {
      const message =
        err && typeof err === "object" && "userMessage" in err
          ? String((err as { userMessage: string }).userMessage)
          : err instanceof Error
            ? err.message
            : "No se pudo enviar";
      const nextAction =
        err && typeof err === "object" && "nextAction" in err
          ? String((err as { nextAction: string }).nextAction)
          : "Revisa el pago y prueba de nuevo.";
      const moneyMoved =
        err && typeof err === "object" && "moneyMoved" in err
          ? Boolean((err as { moneyMoved: boolean }).moneyMoved)
          : false;
      results.push({
        id: item.id,
        ok: false,
        moneyMoved,
        message,
        nextAction,
      });
    }
  }

  return NextResponse.json({ results });
}
