import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { projectErrorStatus } from "@/lib/project/errors";
import { decideLedger } from "@/lib/project/ledger";
import { fail, guardMutation, parseBody, paymentErrorBody } from "@/lib/security/guard";

export const runtime = "nodejs";

const Body = z.discriminatedUnion("action", [
  z.object({ id: z.string().uuid(), action: z.literal("confirm") }).strict(),
  z.object({ id: z.string().uuid(), action: z.literal("dismiss") }).strict(),
  z
    .object({
      id: z.string().uuid(),
      action: z.literal("assign"),
      category: z.enum(["INCOME", "TEAM_PAYOUT", "PASS_THROUGH", "TAX_RESERVE"]),
      collaboratorId: z.string().uuid().nullable().optional(),
    })
    .strict(),
]);

/** El CEO confirma, asigna o descarta la relación de un movimiento con el proyecto. */
export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "project-ledger", limit: 30 });
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, Body);
  if (!body.ok) return body.response;
  try {
    const { id, ...decision } = body.data;
    const entry = await decideLedger(guard.session.userId, id, decision);
    return NextResponse.json({ entry });
  } catch (err) {
    const e = paymentErrorBody(err);
    return fail(e.message, projectErrorStatus(err), { nextAction: e.nextAction });
  }
}
