import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { projectErrorStatus } from "@/lib/project/errors";
import { acceptSettlement, discardSettlement } from "@/lib/project/settlement";
import { fail, guardMutation, parseBody, paymentErrorBody } from "@/lib/security/guard";

export const runtime = "nodejs";

const Body = z
  .object({
    action: z.enum(["accept", "discard"]),
    hash: z.string().length(64),
  })
  .strict();

/**
 * accept: prepara los pagos del plan que el CEO revisó (hash). No envía nada:
 * cada pago sigue en Pagos con sus reglas, su cotización y su autorización.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const guard = await guardMutation(req, { name: "project-settlement", limit: 10 });
  if (!guard.ok) return guard.response;
  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success) return fail("Plan inválido.", 400);
  const body = await parseBody(req, Body);
  if (!body.ok) return body.response;
  const { userId } = guard.session;
  try {
    if (body.data.action === "discard") {
      await discardSettlement(userId, id);
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json(await acceptSettlement(userId, id, body.data.hash));
  } catch (err) {
    const e = paymentErrorBody(err);
    return fail(e.message, projectErrorStatus(err), { nextAction: e.nextAction });
  }
}
