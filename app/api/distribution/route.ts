import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { decideDistribution } from "@/lib/engine/distribution";
import { fail, guardMutation, paymentErrorBody, parseBody } from "@/lib/security/guard";

export const runtime = "nodejs";

const Body = z
  .object({
    proposalId: z.string().uuid(),
    action: z.enum(["accept", "dismiss"]),
  })
  .strict();

export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "distribution", limit: 30 });
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, Body);
  if (!body.ok) return body.response;
  try {
    await decideDistribution({
      userId: guard.session.userId,
      proposalId: body.data.proposalId,
      action: body.data.action,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return fail(paymentErrorBody(err).message, 400, paymentErrorBody(err));
  }
}