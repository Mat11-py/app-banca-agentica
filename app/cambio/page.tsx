import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { CambioClient } from "@/components/CambioClient";
import { getBeloConnection } from "@/lib/db/queries";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function CambioPage() {
  const session = await getSession();
  if (!session) redirect("/");
  const connection = await getBeloConnection(session.userId);
  if (!connection) redirect("/");
  return (
    <AppShell scopesOk={connection.scopes_ok}>
      <CambioClient />
    </AppShell>
  );
}
