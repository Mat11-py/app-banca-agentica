import { NextResponse } from "next/server";
import { z } from "zod";
import { buildProof } from "@/lib/engine/proof";
import { fail } from "@/lib/security/guard";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) return fail("Sesión requerida", 401);
  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success) return fail("Pago no válido", 400);
  const proof = await buildProof(session.userId, id);
  if (!proof) return fail("No encontré ese pago.", 404);
  return NextResponse.json({ proof });
}
