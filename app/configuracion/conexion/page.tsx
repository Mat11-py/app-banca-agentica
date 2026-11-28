import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { LogoutButton } from "@/components/LogoutButton";
import { getBeloConnection } from "@/lib/db/queries";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function ConexionPage() {
  const session = await getSession();
  if (!session) redirect("/");

  const connection = await getBeloConnection(session.userId);

  return (
    <AppShell scopesOk={connection?.scopes_ok}>
      <div className="page-stack mx-auto max-w-xl">
        <header className="page-header">
          <h1 className="page-title">Conexión con Belo</h1>
          <p className="page-lede">
            Revisá permisos o reconectá si estás en modo lectura.
          </p>
        </header>

        <div className="surface-raise p-5 text-sm">
          <p>
            Estado:{" "}
            <strong>
              {connection?.status === "connected"
                ? "Conectado"
                : connection?.status === "needs_reconnect"
                  ? "Necesita reconectar"
                  : "Desconectado"}
            </strong>
          </p>
          <p className="mt-2 text-muted-foreground">
            Permisos para pagar:{" "}
            {connection?.scopes_ok ? "activos" : "faltan o no verificados"}
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <Link href="/api/belo/login" className="btn-primary">
            Reconectar para cambiar permisos
          </Link>
          <LogoutButton />
        </div>
      </div>
    </AppShell>
  );
}
