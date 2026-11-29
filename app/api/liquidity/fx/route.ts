import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  approveFxConversion,
  confirmFxConversion,
  rejectFxConversion,
  refreshFxConversion,
} from "@/lib/engine/executor";
import { getConversion } from "@/lib/liquidity/queries";
import { prepareFxConversion, presentConversion } from "@/lib/liquidity/service";
import { fail, guardMutation, paymentErrorBody, parseBody } from "@/lib/security/guard";

export const runtime = "nodejs";

// El cliente nunca envía importes ni tipos de cambio: solo qué hacer y qué cotización vio.
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("prepare"), obligationId: z.string().uuid() }).strict(),
  z
    .object({
      action: z.literal("approve"),
      conversionId: z.string().uuid(),
      quoteHash: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
  z.object({ action: z.literal("confirm"), conversionId: z.string().uuid() }).strict(),
  z.object({ action: z.literal("reject"), conversionId: z.string().uuid() }).strict(),
  z.object({ action: z.literal("refresh"), conversionId: z.string().uuid() }).strict(),
]);

export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "liquidity-fx", limit: 20 });
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, Body);
  if (!body.ok) return body.response;
  const { userId } = guard.session;
  const b = body.data;
  try {
    let row: Record<string, unknown> | null;
    if (b.action === "prepare") {
      row = await prepareFxConversion(userId, b.obligationId);
    } else if (b.action === "approve") {
      // Un solo clic: aprobar la cotización exacta y enviarla a Belo, que pide su propia aprobación.
      await approveFxConversion({ userId, conversionId: b.conversionId, quoteHashSeen: b.quoteHash });
      row = await confirmFxConversion({ userId, conversionId: b.conversionId });
    } else if (b.action === "confirm") {
      row = await confirmFxConversion({ userId, conversionId: b.conversionId });
    } else if (b.action === "reject") {
      row = await rejectFxConversion({ userId, conversionId: b.conversionId });
    } else {
      row = await refreshFxConversion(userId, b.conversionId);
    }
    return NextResponse.json({ conversion: row ? presentConversion(row) : null });
  } catch (err) {
    const id = "conversionId" in b ? b.conversionId : null;
    const row = id ? await getConversion(userId, id).catch(() => null) : null;
    return fail(paymentErrorBody(err).message, 400, {
      ...paymentErrorBody(err),
      conversion: row ? presentConversion(row) : null,
    });
  }
}