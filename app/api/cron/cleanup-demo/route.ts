import { NextRequest, NextResponse } from "next/server";
import { cleanupDemoUsers } from "@/lib/demo/cleanup";

export const runtime = "nodejs";

/** Cron diario: elimina escenarios demo de más de 24 horas. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  try {
    return NextResponse.json({ removed: await cleanupDemoUsers() });
  } catch {
    return NextResponse.json({ error: "No se pudo limpiar" }, { status: 502 });
  }
}