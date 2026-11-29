import { NextRequest, NextResponse } from "next/server";
import { isDemoUser } from "@/lib/db/queries";
import { demoAddIncome } from "@/lib/demo/adapter";
import { syncNow } from "@/lib/engine/sync";
import { fail, guardMutation } from "@/lib/security/guard";

export const runtime = "nodejs";

/** Simula un cobro nuevo para mostrar la distribución proactiva. Solo demo. */
export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "demo-income", limit: 10 });
  if (!guard.ok) return guard.response;
  const { userId } = guard.session;
  if (!(await isDemoUser(userId))) return fail("Esta acción es solo del modo demo.", 403);
  await demoAddIncome(userId, {
    amount: "1200.00",
    currency: "USDT",
    counterparty: "Brisa Labs (cliente demo)",
  });
  await syncNow(userId);
  return NextResponse.json({ ok: true });
}