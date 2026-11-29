import { NextResponse } from "next/server";
import { toUserFacingError } from "@/lib/belo/errors";
import { depositAddressRows } from "@/lib/belo/deposit-addresses";
import { readerFor } from "@/lib/belo/gateway";
import { fail } from "@/lib/security/guard";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

export async function GET() {
  const session = await getSession();
  if (!session) return fail("Sesión requerida", 401);
  try {
    const reader = await readerFor(session.userId);
    const raw = await reader.getDepositAddresses(session.userId);
    return NextResponse.json({ addresses: depositAddressRows(raw) });
  } catch (err) {
    const facing = toUserFacingError(err, { operation: "read" });
    return fail(`No se movió dinero. ${facing.userMessage} ${facing.nextAction}`, 502);
  }
}