import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { interpretRules } from "@/lib/llm/interpret-rules";
import { fail, guardMutation, parseBody } from "@/lib/security/guard";

export const runtime = "nodejs";

const Body = z.object({ text: z.string().trim().min(1).max(2000) });

export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "rules-interpret", limit: 10 });
  if (!guard.ok) return guard.response;
  if (!process.env.GROQ_API_KEY) {
    return fail(
      "Falta configurar la clave del modelo de lenguaje para interpretar reglas.",
      503,
    );
  }
  const body = await parseBody(req, Body);
  if (!body.ok) return body.response;
  try {
    const result = await interpretRules({ text: body.data.text });
    return NextResponse.json(result);
  } catch {
    return fail("No pude interpretar las reglas. Prueba de nuevo.", 502);
  }
}