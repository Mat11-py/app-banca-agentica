import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { confirmPayment } from "@/lib/engine/executor";
import { getPayment } from "@/lib/db/queries";
import { presentPayment } from "@/lib/engine/present";
import { fail, guardMutation, paymentErrorBody } from "@/lib/security/guard";

export const runtime = "nodejs";

/**
 * Paso 2 por separado: envía a Belo un pago que ya autorizaste y quedó sin
 * enviar (por ejemplo, si se cortó la conexión). Repite todas las comprobaciones;
 * si la cotización venció o cambió, no envía nada.
 */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const guard = await guardMutation(req, { name: "confirm", limit: 20 });
  if (!guard.ok) return guard.response;
  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success) return fail("Pago no válido", 400);
  const { userId } = guard.session;
  try {
    const payment = await confirmPayment({ userId, paymentId: id });
    return NextResponse.json({ payment: payment ? presentPayment(payment) : null });
  } catch (err) {
    const row = await getPayment(userId, id).catch(() => null);
    return fail(paymentErrorBody(err).message, 400, {
      ...paymentErrorBody(err),
      payment: row ? presentPayment(row) : null,
    });
  }
}