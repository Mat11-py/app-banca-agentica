import { NextResponse } from "next/server";
import { refreshPaymentStatus } from "@/lib/engine/executor";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Sesión requerida" }, { status: 401 });
  }
  const { id } = await ctx.params;
  try {
    const payment = await refreshPaymentStatus(session.userId, id);
    return NextResponse.json({ payment });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "No se pudo actualizar el estado",
      },
      { status: 502 },
    );
  }
}
