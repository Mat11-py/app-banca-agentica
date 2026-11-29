import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { decideSuggestion } from "@/lib/agent/insights";
import { fail, guardMutation, paymentErrorBody, parseBody } from "@/lib/security/guard";

export const runtime = "nodejs";

// Solo el id y la decisión: el valor nuevo lo recalcula el servidor.
const Body = z
  .object({
    id: z.string().regex(/^[0-9a-f]{32}$/),
    action: z.enum(["accept", "dismiss"]),
  })
  .strict();

export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "rules-suggestion", limit: 10 });
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, Body);
  if (!body.ok) return body.response;
  try {
    const { suggestion, rule } = await decideSuggestion({
      userId: guard.session.userId,
      suggestionId: body.data.id,
      action: body.data.action,
    });
    return NextResponse.json({
      ok: true,
      proposedCap: suggestion.proposedCap,
      version: rule?.version ?? null,
    });
  } catch (err) {
    return fail(paymentErrorBody(err).message, 409, paymentErrorBody(err));
  }
}