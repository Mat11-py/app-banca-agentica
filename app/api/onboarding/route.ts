import { NextRequest, NextResponse } from "next/server";
import { writeAudit } from "@/lib/db/queries";
import {
  DEMO_ONBOARDING_COOKIE,
  DEMO_ONBOARDING_MAX_AGE,
  completeOnboarding,
} from "@/lib/onboarding";
import { fail, guardMutation } from "@/lib/security/guard";

export const runtime = "nodejs";

/** Completar u omitir la bienvenida. Ambas cuentan como vista. */
export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "onboarding", limit: 10 });
  if (!guard.ok) return guard.response;
  const context = await completeOnboarding(guard.session.userId);
  if (!context) return fail("Sesión no válida", 401);
  await writeAudit({
    userId: guard.session.userId,
    actor: "user",
    action: "onboarding.completed",
    payload: { context },
  }).catch(() => undefined);
  const res = NextResponse.json({ ok: true, context });
  if (context === "demo") {
    // Este navegador ya vio la bienvenida de la demo, aunque vuelva a entrar o la reinicie.
    res.cookies.set(DEMO_ONBOARDING_COOKIE, "done", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: DEMO_ONBOARDING_MAX_AGE,
    });
  }
  return res;
}