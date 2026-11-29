/**
 * Borra escenarios demo viejos. Solo toca usuarios con `is_demo = true`;
 * la cascada de la base elimina sus pagos, reglas, estado simulado y auditoría.
 */
import { forgetDemoUser } from "@/lib/db/queries";
import { getSupabase } from "@/lib/db/supabase";

export const DEMO_TTL_MS = 24 * 60 * 60_000;

export async function cleanupDemoUsers(olderThanMs = DEMO_TTL_MS, now = Date.now()) {
  const db = getSupabase();
  const cutoff = new Date(now - olderThanMs).toISOString();
  const { data, error } = await db
    .from("users")
    .select("id")
    .eq("is_demo", true)
    .lt("created_at", cutoff)
    .limit(500);
  if (error) throw error;
  const ids = (data ?? []).map((r) => String((r as { id: string }).id));
  if (ids.length === 0) return 0;
  const removed = await db.from("users").delete().eq("is_demo", true).in("id", ids);
  if (removed.error) throw removed.error;
  ids.forEach(forgetDemoUser);
  return ids.length;
}