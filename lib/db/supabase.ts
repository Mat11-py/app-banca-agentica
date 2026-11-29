import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createMemorySupabase } from "@/lib/db/memory-supabase";

let cached: SupabaseClient | null = null;

/**
 * Producción: exige credenciales de Supabase.
 * Desarrollo y pruebas sin credenciales: almacén en memoria (solo se pierde al
 * reiniciar). En producción solo se habilita con REPARTO_ALLOW_MEMORY_STORE=1
 * (útil para una demo local con `next start`), nunca por omisión.
 *
 * Clave de servidor: SUPABASE_SERVICE_ROLE_KEY o, en proyectos con las claves
 * nuevas de Supabase (la integración de Vercel ahora sincroniza esta),
 * SUPABASE_SECRET_KEY (`sb_secret_…`). Nunca la clave pública.
 */
export function getSupabase(): SupabaseClient {
  if (cached) return cached;
  const url = process.env.SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    const allowMemory =
      process.env.NODE_ENV !== "production" ||
      process.env.REPARTO_ALLOW_MEMORY_STORE === "1";
    if (!allowMemory) {
      throw new Error("SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY no configuradas");
    }
    cached = createMemorySupabase() as unknown as SupabaseClient;
    return cached;
  }
  cached = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cached;
}
