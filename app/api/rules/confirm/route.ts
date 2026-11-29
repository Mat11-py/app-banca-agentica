import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { activateRules, writeAudit } from "@/lib/db/queries";
import { RulesSchema } from "@/lib/engine/rules.schema";
import { replaceUsdCurrency } from "@/lib/engine/usdt";
import { fail, guardMutation, parseBody } from "@/lib/security/guard";

export const runtime = "nodejs";

const Body = z.object({
  rawText: z.string().max(2000).optional(),
  rules: z.unknown(),
  ambiguities: z.array(z.string()).max(20).optional(),
});

/** Las reglas solo las activa el usuario, y solo si el esquema las valida. */
export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "rules-confirm", limit: 10 });
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, Body);
  if (!body.ok) return body.response;
  if (body.data.ambiguities?.length) {
    return fail("Resuelve las aclaraciones antes de activar.", 400);
  }
  const checked = RulesSchema.safeParse(body.data.rules);
  if (!checked.success) return fail("Esas reglas no son válidas. No se activó nada.", 400);
  const rules = RulesSchema.parse(replaceUsdCurrency(checked.data).value);

  const rule = await activateRules({
    userId: guard.session.userId,
    rawText: body.data.rawText ?? "",
    rules,
  });
  await writeAudit({
    userId: guard.session.userId,
    actor: "user",
    action: "rules.activated",
    payload: { version: rule.version },
  });
  return NextResponse.json({ rule });
}