import { NextRequest, NextResponse } from "next/server";
import { RulesSchema } from "@/lib/engine/rules.schema";
import { replaceUsdCurrency } from "@/lib/engine/usdt";
import { getSupabase } from "@/lib/db/supabase";
import { writeAudit } from "@/lib/db/queries";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Sesión requerida" }, { status: 401 });
  }
  const body = (await req.json()) as {
    rawText?: string;
    rules?: unknown;
    ambiguities?: string[];
  };
  if (body.ambiguities?.length) {
    return NextResponse.json(
      { error: "Resolvé las aclaraciones antes de activar" },
      { status: 400 },
    );
  }
  const rules = RulesSchema.parse(
    replaceUsdCurrency(RulesSchema.parse(body.rules)).value,
  );

  const db = getSupabase();
  await db
    .from("treasury_rules")
    .update({ status: "superseded" })
    .eq("user_id", session.userId)
    .eq("status", "active");

  const { data: last } = await db
    .from("treasury_rules")
    .select("version")
    .eq("user_id", session.userId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();

  const version = (last?.version ?? 0) + 1;
  const { data, error } = await db
    .from("treasury_rules")
    .insert({
      user_id: session.userId,
      version,
      raw_text: body.rawText ?? "",
      rules,
      ambiguities: [],
      status: "active",
      confirmed_at: new Date().toISOString(),
    })
    .select("*")
    .single();
  if (error) throw error;

  await writeAudit({
    userId: session.userId,
    actor: "user",
    action: "rules.activated",
    payload: { version },
  });

  return NextResponse.json({ rule: data });
}
