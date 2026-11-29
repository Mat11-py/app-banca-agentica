import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAgencyProfile, upsertAgencyProfile, writeAudit } from "@/lib/db/queries";
import { parseObligations } from "@/lib/engine/cash";
import { fail, guardMutation, parseBody } from "@/lib/security/guard";

export const runtime = "nodejs";

const Body = z
  .object({
    obligations: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(60),
          amount: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/),
          currency: z.string().trim().toUpperCase().regex(/^[A-Za-z]{2,10}$/),
        }),
      )
      .max(30),
  })
  .strict();

/** Compromisos fijos (alquiler, software…): restan del dinero disponible. */
export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "obligations", limit: 20 });
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, Body);
  if (!body.ok) return body.response;
  const { userId } = guard.session;
  const current = await getAgencyProfile(userId);
  const obligations = parseObligations(body.data.obligations);
  if (obligations.length !== body.data.obligations.length) {
    return fail("Alguno de los compromisos no es válido.", 400);
  }
  await upsertAgencyProfile(userId, {
    agency_name: current?.agency_name ?? null,
    base_country: current?.base_country ?? null,
    team_size: current?.team_size ?? null,
    clients: current?.clients ?? [],
    fixed_obligations: obligations,
  });
  await writeAudit({
    userId,
    actor: "user",
    action: "obligations.saved",
    payload: { count: obligations.length },
  });
  return NextResponse.json({ obligations });
}