import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPayment, isDemoUser } from "@/lib/db/queries";
import { demoDecideApproval } from "@/lib/demo/adapter";
import { refreshPaymentStatus } from "@/lib/engine/executor";
import { presentPayment } from "@/lib/engine/present";
import { fail, guardMutation, parseBody } from "@/lib/security/guard";

export const runtime = "nodejs";

const Body = z
  .object({
    paymentId: z.string().uuid(),
    decision: z.enum(["approve", "reject"]),
  })
  .strict();

/**
 * Simula la decisión que en producción toma la persona dentro de la app de Belo.
 * Solo existe para usuarios demo; para cuentas reales responde 403 sin hacer nada.
 */
export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "demo-belo", limit: 20 });
  if (!guard.ok) return guard.response;
  const { userId } = guard.session;
  if (!(await isDemoUser(userId))) return fail("Esta acción es solo del modo demo.", 403);
  const body = await parseBody(req, Body);
  if (!body.ok) return body.response;

  const payment = await getPayment(userId, body.data.paymentId);
  if (!payment?.belo_transaction_id || payment.state === "SUCCESS") {
    return fail("Ese pago no espera una aprobación simulada.", 400);
  }
  await demoDecideApproval(userId, String(payment.belo_transaction_id), body.data.decision);
  const refreshed = await refreshPaymentStatus(userId, body.data.paymentId);
  return NextResponse.json({ payment: refreshed ? presentPayment(refreshed) : null });
}