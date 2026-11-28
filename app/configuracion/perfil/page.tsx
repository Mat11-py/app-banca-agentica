import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { PerfilClient } from "@/components/PerfilClient";
import { getAgencyProfile, getBeloConnection } from "@/lib/db/queries";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function PerfilPage() {
  const session = await getSession();
  if (!session) redirect("/");
  const connection = await getBeloConnection(session.userId);
  if (!connection) redirect("/");
  const profile = await getAgencyProfile(session.userId);
  return (
    <AppShell scopesOk={connection.scopes_ok}>
      <PerfilClient
        initial={{
          agencyName: profile?.agency_name ?? "Estudio Nómada",
          financeOwner: profile?.finance_owner ?? "Lucía",
          baseCountry: profile?.base_country ?? "PE",
          teamSize: profile?.team_size ?? "8",
          clients: Array.isArray(profile?.clients)
            ? (profile!.clients as string[]).join(", ")
            : "Acme US, Northwind",
        }}
      />
    </AppShell>
  );
}
