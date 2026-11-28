import { getSupabase } from "@/lib/db/supabase";
import { replaceUsdCurrency } from "@/lib/engine/usdt";
import { RulesSchema } from "@/lib/engine/rules.schema";

const TABLES = [
  "collaborators",
  "allocations",
  "income_tags",
  "payments",
] as const;

/** Pasa a USDT los saldos lógicos y las reglas guardadas que todavía dicen USD. */
export async function migrateStoredUsd(userId: string) {
  const db = getSupabase();
  for (const table of TABLES) {
    const { error } = await db
      .from(table)
      .update({ currency: "USDT" })
      .eq("user_id", userId)
      .eq("currency", "USD");
    if (error) throw error;
  }

  const { data, error } = await db
    .from("treasury_rules")
    .select("id, rules")
    .eq("user_id", userId);
  if (error) throw error;

  for (const row of data ?? []) {
    const replaced = replaceUsdCurrency(row.rules);
    if (!replaced.changed) continue;
    const parsed = RulesSchema.safeParse(replaced.value);
    if (!parsed.success) continue;
    const update = await db
      .from("treasury_rules")
      .update({ rules: parsed.data })
      .eq("id", row.id)
      .eq("user_id", userId);
    if (update.error) throw update.error;
  }
}
