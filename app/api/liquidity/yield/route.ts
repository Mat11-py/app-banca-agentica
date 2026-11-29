import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  approveYieldMove,
  proposeYieldAllocation,
  proposeYieldRedemption,
  rejectYieldMove,
} from "@/lib/liquidity/service";
import { fail, guardMutation, paymentErrorBody, parseBody } from "@/lib/security/guard";

export const runtime = "nodejs";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("propose_allocation") }).strict(),
  z.object({ action: z.literal("propose_redemption") }).strict(),
  z
    .object({
      action: z.literal("approve"),
      moveId: z.string().uuid(),
      termsHash: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
  z.object({ action: z.literal("reject"), moveId: z.string().uuid() }).strict(),
]);

export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "liquidity-yield", limit: 20 });
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, Body);
  if (!body.ok) return body.response;
  const { userId } = guard.session;
  const b = body.data;
  try {
    const move =
      b.action === "propose_allocation"
        ? await proposeYieldAllocation(userId)
        : b.action === "propose_redemption"
          ? await proposeYieldRedemption(userId)
          : b.action === "approve"
            ? await approveYieldMove({ userId, moveId: b.moveId, termsHashSeen: b.termsHash })
            : await rejectYieldMove(userId, b.moveId);
    return NextResponse.json({ move });
  } catch (err) {
    return fail(paymentErrorBody(err).message, 400, paymentErrorBody(err));
  }
}