/**
 * Bienvenida visual: una sola aparición por contexto.
 *
 * - Cuenta real: `users.onboarding_completed_at` en la base. Persiste entre
 *   sesiones y dispositivos.
 * - Demo: cada "Explorar demo" o "Reiniciar demo" crea un usuario demo nuevo, así
 *   que el estado vive en `users.demo_onboarding_completed` (se traspasa al
 *   reiniciar) y en una cookie del navegador (cubre volver a entrar a la demo).
 *   Nunca se mezcla con el estado de una cuenta real.
 *
 * La decisión se toma en el servidor antes de pintar la página: la bienvenida
 * no aparece de forma fugaz mientras se consulta el estado.
 */
import { getSupabase } from "@/lib/db/supabase";

export const DEMO_ONBOARDING_COOKIE = "reparto_demo_onboarding";
export const DEMO_ONBOARDING_MAX_AGE = 60 * 60 * 24 * 365;

export type OnboardingContext = "account" | "demo";

export type OnboardingRow = {
  is_demo?: boolean | null;
  onboarding_completed_at?: string | null;
  demo_onboarding_completed?: boolean | null;
};

/** Qué bienvenida mostrar, o null si ya se completó u omitió. */
export function onboardingToShow(input: {
  user: OnboardingRow | null;
  demoCookieDone: boolean;
}): OnboardingContext | null {
  const { user, demoCookieDone } = input;
  if (!user) return null;
  if (user.is_demo) {
    return user.demo_onboarding_completed || demoCookieDone ? null : "demo";
  }
  return user.onboarding_completed_at ? null : "account";
}

export async function getOnboardingRow(userId: string): Promise<OnboardingRow | null> {
  const { data, error } = await getSupabase()
    .from("users")
    .select("is_demo, onboarding_completed_at, demo_onboarding_completed")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  return (data as OnboardingRow | null) ?? null;
}

/** Marca la bienvenida como vista. Idempotente: no pisa la fecha original. */
export async function completeOnboarding(userId: string): Promise<OnboardingContext | null> {
  const row = await getOnboardingRow(userId);
  if (!row) return null;
  const db = getSupabase();
  if (row.is_demo) {
    const { error } = await db
      .from("users")
      .update({ demo_onboarding_completed: true })
      .eq("id", userId)
      .eq("is_demo", true);
    if (error) throw error;
    return "demo";
  }
  if (!row.onboarding_completed_at) {
    const { error } = await db
      .from("users")
      .update({ onboarding_completed_at: new Date().toISOString() })
      .eq("id", userId)
      .eq("is_demo", false);
    if (error) throw error;
  }
  return "account";
}

/** Al reiniciar la demo se crea otro usuario demo: hereda que ya vio la bienvenida. */
export async function carryDemoOnboarding(fromUserId: string, toUserId: string) {
  const row = await getOnboardingRow(fromUserId);
  if (!row?.is_demo || !row.demo_onboarding_completed) return;
  const { error } = await getSupabase()
    .from("users")
    .update({ demo_onboarding_completed: true })
    .eq("id", toUserId)
    .eq("is_demo", true);
  if (error) throw error;
}
