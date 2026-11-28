import { NextRequest, NextResponse } from "next/server";
import { transition, type PaymentState } from "@/lib/engine/payments";
import { getPayment, updatePayment, writeAudit } from "@/lib/db/queries";
import { previewTransferPayment } from "@/lib/engine/executor";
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
    paymentId?: string;
    action?: "approve" | "reject" | "pay_agreed";
    agreedAmount?: string;
  };

  if (!body.paymentId || !body.action) {
    return NextResponse.json({ error: "Datos incompletos" }, { status: 400 });
  }

  const payment = await getPayment(session.userId, body.paymentId);
  if (!payment) {
    return NextResponse.json({ error: "Pago no encontrado" }, { status: 404 });
  }

  if (String(payment.state) !== "NEEDS_EXCEPTION") {
    return NextResponse.json(
      { error: "Este pago no necesita excepción" },
      { status: 400 },
    );
  }

  if (body.action === "reject") {
    const updated = await updatePayment(session.userId, payment.id, {
      state: transition("NEEDS_EXCEPTION", "CANCELLED"),
    });
    await writeAudit({
      userId: session.userId,
      actor: "user",
      action: "payment.exception_rejected",
      payload: { paymentId: payment.id },
    });
    return NextResponse.json({ payment: updated });
  }

  if (body.action === "pay_agreed" && body.agreedAmount) {
    await updatePayment(session.userId, payment.id, {
      amount: body.agreedAmount,
      state: transition("NEEDS_EXCEPTION", "READY"),
      exception_approved_at: null,
    });
    const quoted = await previewTransferPayment({
      userId: session.userId,
      paymentId: payment.id,
    });
    return NextResponse.json({ payment: quoted });
  }

  // approve exception
  await updatePayment(session.userId, payment.id, {
    state: transition("NEEDS_EXCEPTION" as PaymentState, "READY"),
    exception_approved_at: new Date().toISOString(),
  });
  await writeAudit({
    userId: session.userId,
    actor: "user",
    action: "payment.exception_approved",
    payload: { paymentId: payment.id },
  });
  const quoted = await previewTransferPayment({
    userId: session.userId,
    paymentId: payment.id,
  });
  return NextResponse.json({ payment: quoted });
}
