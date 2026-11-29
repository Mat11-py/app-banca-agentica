import { NextRequest, NextResponse } from "next/server";
import { projectErrorStatus } from "@/lib/project/errors";
import { ProjectSetupSchema, saveProjectSetup } from "@/lib/project/setup";
import { fail, guardMutation, parseBody, paymentErrorBody } from "@/lib/security/guard";

export const runtime = "nodejs";

/** Crea o actualiza el proyecto activo y la modalidad de cada persona. No mueve dinero. */
export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "project-setup", limit: 10 });
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, ProjectSetupSchema);
  if (!body.ok) return body.response;
  try {
    const project = await saveProjectSetup(guard.session.userId, body.data);
    return NextResponse.json({ project });
  } catch (err) {
    const e = paymentErrorBody(err);
    return fail(e.message, projectErrorStatus(err), { nextAction: e.nextAction });
  }
}
