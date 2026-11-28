import { NextResponse } from "next/server";
import { toUserFacingError } from "@/lib/belo/errors";
import { depositAddressRows } from "@/lib/belo/deposit-addresses";
import { beloRead } from "@/lib/belo/tools";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Sesión requerida" }, { status: 401 });
  }
  try {
    const raw = await beloRead.getDepositAddresses(session.userId);
    return NextResponse.json({ addresses: depositAddressRows(raw) });
  } catch (err) {
    const facing = toUserFacingError(err, { operation: "read" });
    return NextResponse.json(
      {
        error: `No se movió dinero. ${facing.userMessage} ${facing.nextAction}`,
      },
      { status: 502 },
    );
  }
}
