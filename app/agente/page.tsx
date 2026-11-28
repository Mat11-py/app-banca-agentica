import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { AgenteChat } from "@/components/AgenteChat";
import { getBeloConnection } from "@/lib/db/queries";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function AgentePage() {
  const session = await getSession();
  if (!session) redirect("/");
  const connection = await getBeloConnection(session.userId);
  if (!connection) redirect("/");

  return (
    <AppShell scopesOk={connection.scopes_ok}>
      <AgenteChat />
    </AppShell>
  );
}
