import { NextResponse } from "next/server";
import { loadLiquidityPage } from "@/lib/liquidity/view";
import { fail, rateLimit } from "@/lib/security/guard";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

export async function GET() {
  const session = await getSession();
  if (!session) return fail("Sesión requerida", 401);
  if (!(await rateLimit(`liquidity:${session.userId}`, 60, 60_000))) {
    return fail("Demasiadas consultas. Espera un momento.", 429);
  }
  return NextResponse.json(await loadLiquidityPage(session.userId));
}