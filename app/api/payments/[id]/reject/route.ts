import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { rejectPayment } from "@/lib/engine/executor";
import { presentPayment } from "@/lib/engine/present";
import { fail, guardMutation, paymentErrorBody } from "@/lib/security/guard";

export const runtime = "nodejs";

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const guard = await guardMutation(req, { name: "reject", limit: 30 });
  if (!guard.ok) return guard.response;
  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success) return fail("Pago no válido", 400);
  try {
    const payment = await rejectPayment({ userId: guard.session.userId, paymentId: id });
    return NextResponse.json({ payment: presentPayment(payment) });
  } catch (err) {
    return fail(paymentErrorBody(err).message, 400, paymentErrorBody(err));
  }
}
