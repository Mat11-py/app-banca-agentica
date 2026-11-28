import { NextRequest, NextResponse } from "next/server";
import { interpretRules } from "@/lib/llm/interpret-rules";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Sesión requerida" }, { status: 401 });
  }
  if (!process.env.GROQ_API_KEY) {
    return NextResponse.json(
      {
        error:
          "Falta configurar la clave del modelo de lenguaje para interpretar reglas.",
      },
      { status: 503 },
    );
  }
  const body = (await req.json()) as { text?: string };
  if (!body.text?.trim()) {
    return NextResponse.json({ error: "Escribe tus reglas" }, { status: 400 });
  }
  try {
    const result = await interpretRules({ text: body.text });
    return NextResponse.json(result);
  } catch {
    return NextResponse.json(
      { error: "No pude interpretar las reglas. Prueba de nuevo." },
      { status: 502 },
    );
  }
}
