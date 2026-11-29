import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { projectErrorStatus } from "@/lib/project/errors";
import { confirmPolicy, interpretPolicy } from "@/lib/project/policy-service";
import { fail, guardMutation, parseBody, paymentErrorBody } from "@/lib/security/guard";

export const runtime = "nodejs";

const Body = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("interpret"),
      text: z.string().trim().min(1).max(2000),
      answers: z.record(z.string().max(40), z.string().max(40)).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("confirm"),
      draftId: z.string().uuid(),
      hash: z.string().length(64),
    })
    .strict(),
]);

/**
 * interpret: del texto a un borrador (o a preguntas). confirm: activa
 * exactamente el borrador revisado. Nunca mueve dinero.
 */
export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "project-policy", limit: 20 });
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, Body);
  if (!body.ok) return body.response;
  const { userId } = guard.session;
  try {
    if (body.data.action === "interpret") {
      return NextResponse.json(
        await interpretPolicy(userId, { text: body.data.text, answers: body.data.answers }),
      );
    }
    return NextResponse.json(await confirmPolicy(userId, body.data.draftId, body.data.hash));
  } catch (err) {
    const e = paymentErrorBody(err);
    return fail(e.message, projectErrorStatus(err), { nextAction: e.nextAction });
  }
}
