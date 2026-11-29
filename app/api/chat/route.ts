import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { runAgent } from "@/lib/agent";
import { clientChatMessages } from "@/lib/llm/chat-messages";
import { fail, guardMutation } from "@/lib/security/guard";

export const runtime = "nodejs";

const AnswerTo = z
  .object({
    tool: z.enum([
      "get_cash_summary",
      "propose_distribution",
      "prepare_payroll_run",
      "propose_payment",
      "draft_rule_change",
      "prepare_settlement",
    ]),
    args: z
      .record(z.string().max(60), z.unknown())
      .refine((a) => JSON.stringify(a).length <= 4000, "Aclaración demasiado grande"),
    field: z.string().max(60),
  })
  .nullable()
  .optional();

/** El agente interpreta y prepara. Nunca ejecuta: no tiene herramientas de escritura financiera. */
export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "chat", limit: 20 });
  if (!guard.ok) return guard.response;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    raw = {};
  }
  const parsed = clientChatMessages(raw);
  if (!parsed.ok || parsed.messages.length === 0) {
    return fail(
      "No se movió dinero. El mensaje no es válido. Envíalo de nuevo, más corto.",
      400,
    );
  }
  const answerTo = AnswerTo.safeParse(
    (raw as { answerTo?: unknown } | null)?.answerTo ?? null,
  );
  if (!answerTo.success) return fail("La respuesta no es válida.", 400);

  try {
    const reply = await runAgent({
      userId: guard.session.userId,
      messages: parsed.messages,
      answerTo: answerTo.data ?? null,
    });
    return NextResponse.json(reply);
  } catch (err) {
    console.error("[chat]", err instanceof Error ? err.message : "error");
    return fail("No pude responder ahora. No se movió dinero. Prueba de nuevo.", 502);
  }
}