import { NextRequest, NextResponse } from "next/server";
import { loadAllViews, loadRunViews } from "@/lib/engine/views";
import { fail } from "@/lib/security/guard";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return fail("Sesión requerida", 401);
  const scope = req.nextUrl.searchParams.get("scope") === "all" ? "all" : "run";
  const payments =
    scope === "all"
      ? await loadAllViews(session.userId)
      : await loadRunViews(session.userId);
  return NextResponse.json({ payments });
}