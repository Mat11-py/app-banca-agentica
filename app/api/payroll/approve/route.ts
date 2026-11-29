import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPayment } from "@/lib/db/queries";
import {
  approvePayment,
  confirmPayment,
  quoteOf,
} from "@/lib/engine/executor";
import { presentPayment } from "@/lib/engine/present";
import { add, d } from "@/lib/money";
import { fail, guardMutation, paymentErrorBody, parseBody } from "@/lib/security/guard";

export const runtime = "nodejs";

const Body = z.object({
  payments: z
    .array(z.object({ id: z.string().uuid(), quoteHash: z.string().length(64) }))
    .min(1)
    .max(25),
  /** Lo que el usuario vio en el botón: cuántos pagos y qué total se autoriza. */
  expected: z.object({
    count: z.number().int().positive(),
    total: z.string().regex(/^\d+(\.\d{1,2})?$/),
    currency: z.string().min(1).max(10),
  }),
});

/**
 * Autoriza y envía a Belo. Todo se valida en servidor contra la cotización
 * exacta; el cliente solo prueba qué vio (hash, cuenta y total).
 */
export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "approve", limit: 10 });
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, Body);
  if (!body.ok) return body.response;
  const { userId } = guard.session;
  const { payments, expected } = body.data;

  if (new Set(payments.map((p) => p.id)).size !== payments.length) {
    return fail("Hay pagos repetidos en la autorización. No se movió dinero.", 400);
  }

  // El total autorizado debe ser exactamente el que se mostró.
  let total = "0.00";
  for (const item of payments) {
    const row = await getPayment(userId, item.id);
    const quote = row ? quoteOf(row) : null;
    if (!row || !quote || quote.currency !== expected.currency) {
      return fail(
        "Los pagos cambiaron desde que los revisaste. No se movió dinero.",
        409,
        { nextAction: "Actualiza la pantalla y revisa de nuevo." },
      );
    }
    total = add(total, quote.totalDebit);
  }
  if (payments.length !== expected.count || total !== d(expected.total).toFixed(2)) {
    return fail(
      "El total cambió desde que lo revisaste. No se movió dinero.",
      409,
      { nextAction: "Actualiza la pantalla y autoriza de nuevo." },
    );
  }

  const results = [];
  for (const item of payments) {
    try {
      await approvePayment({ userId, paymentId: item.id, quoteHashSeen: item.quoteHash });
      const confirmed = await confirmPayment({ userId, paymentId: item.id });
      results.push({
        id: item.id,
        ok: true,
        payment: confirmed ? presentPayment(confirmed) : null,
      });
    } catch (err) {
      const row = await getPayment(userId, item.id).catch(() => null);
      results.push({
        id: item.id,
        ok: false,
        ...paymentErrorBody(err),
        payment: row ? presentPayment(row) : null,
      });
    }
  }
  return NextResponse.json({ results });
}