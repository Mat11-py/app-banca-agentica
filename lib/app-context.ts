import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  getAgencyProfile,
  getBeloConnection,
  isDemoUser,
} from "@/lib/db/queries";
import {
  DEMO_ONBOARDING_COOKIE,
  getOnboardingRow,
  onboardingToShow,
  type OnboardingContext,
} from "@/lib/onboarding";
import { getSession } from "@/lib/session";

export type AppContext = {
  userId: string;
  demo: boolean;
  /** Permiso para operar; en demo siempre es verdadero (todo es simulado). */
  canPay: boolean;
  connectionStatus: string;
  agencyName: string | null;
  /** Bienvenida a mostrar en esta carga, decidida en el servidor (sin parpadeo). */
  onboarding: OnboardingContext | null;
};

/** Exige sesión (demo o Belo vinculada). Si falta, vuelve a la pantalla de inicio. */
export async function requireContext(): Promise<AppContext> {
  const session = await getSession();
  if (!session) redirect("/");
  const demo = await isDemoUser(session.userId);
  const connection = demo ? null : await getBeloConnection(session.userId);
  if (!demo && (!connection || connection.status === "disconnected")) {
    redirect("/");
  }
  const profile = await getAgencyProfile(session.userId).catch(() => null);
  const jar = await cookies();
  const onboarding = onboardingToShow({
    user: await getOnboardingRow(session.userId).catch(() => null),
    demoCookieDone: jar.get(DEMO_ONBOARDING_COOKIE)?.value === "done",
  });
  return {
    userId: session.userId,
    demo,
    canPay: demo ? true : Boolean(connection?.scopes_ok),
    connectionStatus: demo ? "demo" : String(connection?.status ?? "disconnected"),
    agencyName:
      profile && typeof profile.agency_name === "string" && profile.agency_name.trim()
        ? profile.agency_name.trim()
        : null,
    onboarding,
  };
}
