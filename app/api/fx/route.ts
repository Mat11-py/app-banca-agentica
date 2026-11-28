import { NextResponse } from "next/server";
import { listFxSnapshots } from "@/lib/db/queries";
import { fetchPublicPrices } from "@/lib/fx/public-price";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Sesión requerida" }, { status: 401 });
  }
  try {
    const [{ source, pairs }, history] = await Promise.all([
      fetchPublicPrices(),
      listFxSnapshots(30).catch(() => []),
    ]);
    return NextResponse.json({
      source,
      pairs,
      history,
      note: "Precios públicos. El agente explica, no predice.",
    });
  } catch {
    return NextResponse.json(
      { error: "No pude obtener precios ahora." },
      { status: 502 },
    );
  }
}
