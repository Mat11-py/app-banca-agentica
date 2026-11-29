import { NextResponse } from "next/server";
import { z } from "zod";
import { refreshPaymentStatus } from "@/lib/engine/executor";
import { presentPayment } from "@/lib/engine/present";
import { fail, rateLimit } from "@/lib/security/guard";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) return fail("Sesión requerida", 401);
  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success) return fail("Pago no válido", 400);
  if (!(await rateLimit(`status:${session.userId}`, 120, 60_000))) {
    return fail("Demasiadas consultas. Espera un momento.", 429);
  }
  try {
    const payment = await refreshPaymentStatus(session.userId, id);
    if (!payment) return fail("No encontré ese pago.", 404);
    return NextResponse.json({ payment: presentPayment(payment) });
  } catch {
    return fail("No pude consultar el estado ahora. No se movió dinero.", 502);
  }
}