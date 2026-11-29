import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isDemoUser } from "@/lib/db/queries";
import { demoAddIncome, demoDecideApproval } from "@/lib/demo/adapter";
import { refreshFxConversion } from "@/lib/engine/executor";
import { syncNow } from "@/lib/engine/sync";
import { getConversion } from "@/lib/liquidity/queries";
import { presentConversion, settleDemoRedemption } from "@/lib/liquidity/service";
import { fail, guardMutation, paymentErrorBody, parseBody } from "@/lib/security/guard";

export const runtime = "nodejs";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("income") }).strict(),
  z
    .object({
      action: z.literal("belo_decision"),
      conversionId: z.string().uuid(),
      decision: z.enum(["approve", "reject"]),
    })
    .strict(),
  z.object({ action: z.literal("settle_redemption"), moveId: z.string().uuid() }).strict(),
]);

/** Herramientas exclusivas de la demo. Para cuentas reales responde 403 sin hacer nada. */
export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "demo-liquidity", limit: 20 });
  if (!guard.ok) return guard.response;
  const { userId } = guard.session;
  if (!(await isDemoUser(userId))) return fail("Esta acción es solo del modo demo.", 403);
  const body = await parseBody(req, Body);
  if (!body.ok) return body.response;
  const b = body.data;
  try {
    if (b.action === "income") {
      await demoAddIncome(userId, {
        amount: "6000.00",
        currency: "USDT",
        counterparty: "Acme Studio — anticipo (cliente demo)",
      });
      await syncNow(userId);
      return NextResponse.json({ ok: true });
    }
    if (b.action === "belo_decision") {
      const c = await getConversion(userId, b.conversionId);
      if (!c?.belo_transaction_id) return fail("Esa conversión no espera aprobación simulada.", 400);
      await demoDecideApproval(userId, String(c.belo_transaction_id), b.decision);
      const row = await refreshFxConversion(userId, b.conversionId);
      return NextResponse.json({ conversion: row ? presentConversion(row) : null });
    }
    const move = await settleDemoRedemption(userId, b.moveId);
    return NextResponse.json({ move });
  } catch (err) {
    return fail(paymentErrorBody(err).message, 400, paymentErrorBody(err));
  }
}