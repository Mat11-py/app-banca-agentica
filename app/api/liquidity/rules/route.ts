import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { writeAudit } from "@/lib/db/queries";
import { saveLiquiditySettings } from "@/lib/liquidity/queries";
import { FxRulesSchema, LiquidityRulesSchema } from "@/lib/liquidity/rules";
import { fail, guardMutation, parseBody } from "@/lib/security/guard";

export const runtime = "nodejs";

const Body = z
  .object({
    fxRules: FxRulesSchema.optional(),
    liquidityRules: LiquidityRulesSchema.optional(),
  })
  .strict()
  .refine((b) => b.fxRules || b.liquidityRules, "Nada que guardar");

/** Solo la persona cambia estas reglas: la IA no tiene ninguna herramienta para hacerlo. */
export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "liquidity-rules", limit: 20 });
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, Body);
  if (!body.ok) return body.response;
  try {
    const saved = await saveLiquiditySettings(guard.session.userId, body.data);
    await writeAudit({
      userId: guard.session.userId,
      actor: "user",
      action: body.data.fxRules ? "fx.rules_saved" : "liquidity.rules_saved",
      payload: { version: saved.version },
    });
    return NextResponse.json({ version: saved.version });
  } catch {
    return fail("Esas reglas no son válidas. No se guardó nada.", 400);
  }
}