import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { resolveException } from "@/lib/engine/payroll";
import { presentPayment } from "@/lib/engine/present";
import { fail, guardMutation, paymentErrorBody, parseBody } from "@/lib/security/guard";

export const runtime = "nodejs";

// El cliente solo dice QUÉ pago y QUÉ decisión. Nunca un importe.
const Body = z
  .object({
    paymentId: z.string().uuid(),
    action: z.enum(["approve", "reject", "pay_agreed"]),
  })
  .strict();

export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "exception", limit: 20 });
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, Body);
  if (!body.ok) return body.response;
  try {
    const payment = await resolveException({
      userId: guard.session.userId,
      paymentId: body.data.paymentId,
      action: body.data.action,
    });
    return NextResponse.json({ payment: presentPayment(payment) });
  } catch (err) {
    return fail(paymentErrorBody(err).message, 400, paymentErrorBody(err));
  }
}