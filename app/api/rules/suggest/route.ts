import { NextResponse } from "next/server";
import { getSupabase } from "@/lib/db/supabase";
import { interpretRules } from "@/lib/llm/interpret-rules";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

export async function POST() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Sesión requerida" }, { status: 401 });
  }
  if (!process.env.GROQ_API_KEY) {
    return NextResponse.json(
      { error: "El intérprete aún no tiene modelo configurado." },
      { status: 503 },
    );
  }

  const { data: profile } = await getSupabase()
    .from("agency_profile")
    .select("*")
    .eq("user_id", session.userId)
    .maybeSingle();

  const text = `Sugiere reglas de tesorería para una agencia digital.
Nombre: ${profile?.agency_name ?? "Estudio Nómada"}
País: ${profile?.base_country ?? "PE"}
Equipo: ${profile?.team_size ?? "8"}
Clientes: ${JSON.stringify(profile?.clients ?? ["Cliente US A", "Cliente US B"])}
Cobros en USDT. Separar nómina, impuestos y operación.
Incluye tope fuera de nómina y solo destinos registrados.
Para impuestos: avisa que hay que revisarlo con el contador.`;

  try {
    const result = await interpretRules({
      text,
      agencyProfile: profile ?? undefined,
    });
    if (!result.ambiguities.includes("Revisa los porcentajes de impuestos con tu contador antes de activar.")) {
      result.ambiguities.push(
        "Revisa los porcentajes de impuestos con tu contador antes de activar.",
      );
    }
    return NextResponse.json(result);
  } catch {
    return NextResponse.json(
      { error: "No pude sugerir reglas ahora." },
      { status: 502 },
    );
  }
}
