import { redirect } from "next/navigation";
import { CircleExclamationPoint } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { LogoutButton } from "@/components/LogoutButton";
import { getBeloConnection } from "@/lib/db/queries";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function ConexionPage() {
  const session = await getSession();
  if (!session) redirect("/");

  const connection = await getBeloConnection(session.userId);
  const status = connection?.status;
  const statusLabel =
    status === "connected"
      ? "Conectado"
      : status === "needs_reconnect"
        ? "Necesita reconectar"
        : "Desconectado";
  const statusTone =
    status === "connected" ? "ok" : status === "needs_reconnect" ? "warn" : "danger";
  const canPay = Boolean(connection?.scopes_ok);

  return (
    <AppShell scopesOk={connection?.scopes_ok}>
      <div className="page-stack mx-auto max-w-xl">
        <header className="page-header">
          <h1 className="page-title">Conexión con Belo</h1>
          <p className="page-lede">
            Revisa permisos o reconecta si estás en modo lectura.
          </p>
        </header>

        <section className="surface-raise p-5 text-sm">
          <dl className="grid grid-cols-[auto_1fr] items-center gap-x-6 gap-y-3">
            <dt className="text-muted-foreground">Estado</dt>
            <dd>
              <span className="status-pill" data-tone={statusTone}>
                {statusLabel}
              </span>
            </dd>
            <dt className="text-muted-foreground">Permisos para pagar</dt>
            <dd>
              <span className="status-pill" data-tone={canPay ? "ok" : "warn"}>
                {canPay ? "Activos" : "Faltan o sin verificar"}
              </span>
            </dd>
          </dl>
          {!canPay ? (
            <div className="notice mt-4" data-tone="warn">
              <CircleExclamationPoint aria-hidden />
              <p>
                Puedes ver saldos y movimientos, pero no pagar. Reconecta y
                marca <strong>Transferir</strong> en Belo.
              </p>
            </div>
          ) : null}
        </section>

        <div className="flex flex-wrap gap-3">
          <a
            href="/api/belo/login"
            className={canPay ? "btn-secondary" : "btn-primary"}
          >
            Reconectar para cambiar permisos
          </a>
          <LogoutButton />
        </div>
      </div>
    </AppShell>
  );
}
