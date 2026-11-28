import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { PagosClient } from "@/components/PagosClient";
import { getBeloConnection, listCollaborators } from "@/lib/db/queries";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function PagosPage() {
  const session = await getSession();
  if (!session) redirect("/");

  const connection = await getBeloConnection(session.userId);
  if (!connection) redirect("/");

  const collaborators = await listCollaborators(session.userId);

  return (
    <AppShell scopesOk={connection.scopes_ok}>
      <PagosClient initialCollaborators={collaborators} />
    </AppShell>
  );
}
