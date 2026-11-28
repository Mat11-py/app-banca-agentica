import { NextRequest, NextResponse } from "next/server";
import { getSupabase } from "@/lib/db/supabase";
import { fetchPublicPrices } from "@/lib/fx/public-price";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization");
  const secret = process.env.CRON_SECRET;
  if (!secret || auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  try {
    const { pairs } = await fetchPublicPrices();
    if (pairs.length === 0) {
      return NextResponse.json({ saved: 0, note: "sin pares" });
    }
    const rows = pairs.map((p) => ({
      pair: p.pair,
      bid: p.bid,
      ask: p.ask,
      mid: p.mid,
      fetched_at: new Date().toISOString(),
    }));
    const { error } = await getSupabase().from("fx_snapshots").insert(rows);
    if (error) throw error;
    return NextResponse.json({ saved: rows.length });
  } catch {
    return NextResponse.json(
      { error: "No se pudieron guardar precios" },
      { status: 502 },
    );
  }
}
