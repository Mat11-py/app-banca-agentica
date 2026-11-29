import { NextRequest, NextResponse } from "next/server";
import { isDemoUser } from "@/lib/db/queries";
import { createProjectDemoWorld } from "@/lib/demo/project-seed";
import { carryDemoOnboarding } from "@/lib/onboarding";
import { fail, guardMutation } from "@/lib/security/guard";
import { setSessionCookie } from "@/lib/session";

export const runtime = "nodejs";

/** Reinicia la demo: escenario nuevo e idéntico al inicial. Solo para usuarios demo. */
export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "demo-reset", limit: 10 });
  if (!guard.ok) return guard.response;
  if (!(await isDemoUser(guard.session.userId))) {
    return fail("Esta acción es solo del modo demo.", 403);
  }
  const userId = await createProjectDemoWorld();
  // La demo nueva hereda que ya viste la bienvenida.
  await carryDemoOnboarding(guard.session.userId, userId).catch(() => undefined);
  await setSessionCookie(userId);
  return NextResponse.json({ ok: true });
}