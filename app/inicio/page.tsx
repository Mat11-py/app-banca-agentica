import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { toUserFacingError } from "@/lib/belo/errors";
import { beloRead } from "@/lib/belo/tools";
import {
  getBeloConnection,
  listAllocations,
  listIncomeTags,
} from "@/lib/db/queries";
import { ENVELOPE_LABELS, type Envelope } from "@/lib/engine/allocations";
import { syncIncomingDeposits } from "@/lib/engine/sync-income";
import { add, formatMoney } from "@/lib/money";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function InicioPage() {
  const session = await getSession();
  if (!session) redirect("/");

  const connection = await getBeloConnection(session.userId);
  if (!connection || connection.status === "disconnected") {
    redirect("/");
  }

  let balances: Array<{ currency: string; amount: string }> = [];
  let loadError: { message: string; nextAction: string } | null = null;
  let transactions: unknown[] = [];

  try {
    balances = await beloRead.getBalances(session.userId);
  } catch (err) {
    const facing = toUserFacingError(err, { operation: "read" });
    loadError = {
      message: facing.userMessage,
      nextAction: facing.nextAction,
    };
  }

  try {
    const raw = await beloRead.listTransactions(session.userId, {
      limit: 20,
      page: 1,
    });
    if (Array.isArray(raw)) transactions = raw;
    else if (raw && typeof raw === "object" && "data" in raw) {
      const data = (raw as { data: unknown }).data;
      if (Array.isArray(data)) transactions = data;
    }
    await syncIncomingDeposits(session.userId, raw).catch(() => undefined);
  } catch {
    // best-effort
  }

  const allocations = await listAllocations(session.userId).catch(() => []);
  const incomeTags = await listIncomeTags(session.userId).catch(() => []);

  const envelopeTotals: Record<Envelope, { amount: string; currency: string }> =
    {
      payroll: { amount: "0.00", currency: "USD" },
      taxes: { amount: "0.00", currency: "USD" },
      operations: { amount: "0.00", currency: "USD" },
      free: { amount: "0.00", currency: "USD" },
    };
  for (const row of allocations) {
    const env = row.envelope as Envelope;
    if (!envelopeTotals[env]) continue;
    envelopeTotals[env] = {
      amount: add(envelopeTotals[env].amount, String(row.amount)),
      currency: String(row.currency || envelopeTotals[env].currency),
    };
  }

  const lastIncome = incomeTags[0] as
    | {
        amount?: string | number;
        currency?: string;
        client_name?: string | null;
      }
    | undefined;

  return (
    <AppShell scopesOk={connection.scopes_ok}>
      <div className="page-stack">
        <header className="page-header">
          <h1 className="page-title">Inicio</h1>
          <p className="page-lede">
            Caja, sobres y cobros según tus reglas.
          </p>
        </header>

        {connection.scopes_ok === false ? (
          <div className="rounded-[14px] border border-warn/35 bg-warn-soft px-4 py-3.5 text-sm text-warn-ink">
            Estás en modo lectura.{" "}
            <Link
              href="/configuracion/conexion"
              className="font-medium underline underline-offset-2"
            >
              Reconectar para poder pagar
            </Link>
          </div>
        ) : null}

        {lastIncome?.amount ? (
          <div className="rounded-[14px] border border-primary-line bg-primary-tint px-4 py-3.5 text-sm text-primary-ink">
            Llegó{" "}
            <span className="money font-medium">
              {formatMoney(
                String(lastIncome.amount),
                lastIncome.currency || "USD",
              )}
            </span>
            {lastIncome.client_name ? ` de ${lastIncome.client_name}` : ""}. Se
            separó en sobres según tus reglas.
          </div>
        ) : null}

        {loadError ? (
          <div className="surface px-4 py-4 text-sm">
            <p className="text-ink">{loadError.message}</p>
            <p className="mt-1 text-muted-foreground">{loadError.nextAction}</p>
            <p className="mt-2 text-xs text-muted-foreground">
              No se movió dinero.
            </p>
          </div>
        ) : (
          <section className="surface-raise p-5 sm:p-6">
            <h2 className="text-sm font-medium text-muted-foreground">
              Caja total
            </h2>
            <ul className="mt-5 flex flex-col gap-4">
              {balances.length === 0 ? (
                <li className="text-sm text-muted-foreground">
                  No hay saldos para mostrar.
                </li>
              ) : (
                balances.map((b) => (
                  <li
                    key={b.currency}
                    className="flex items-baseline justify-between gap-4 border-b border-line pb-3 last:border-0 last:pb-0"
                  >
                    <span className="text-sm text-muted-foreground">
                      {b.currency}
                    </span>
                    <span className="money font-display text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
                      {formatMoney(b.amount, b.currency)}
                    </span>
                  </li>
                ))
              )}
            </ul>
          </section>
        )}

        <section>
          <div className="mb-3 flex items-end justify-between gap-3">
            <h2 className="text-sm font-medium text-muted-foreground">
              Sobres
            </h2>
            <p className="text-xs text-muted-foreground">
              Lógicos · no mueven plata
            </p>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {(Object.keys(ENVELOPE_LABELS) as Envelope[]).map((key) => (
              <li key={key} className="surface px-4 py-4">
                <p className="text-xs font-medium uppercase tracking-[0.04em] text-muted-foreground">
                  {ENVELOPE_LABELS[key]}
                </p>
                <p className="money mt-2 font-display text-xl font-semibold tracking-tight">
                  {formatMoney(
                    envelopeTotals[key].amount,
                    envelopeTotals[key].currency,
                  )}
                </p>
              </li>
            ))}
          </ul>
        </section>

        <div className="grid gap-6 lg:grid-cols-2">
          <section className="surface-quiet p-5">
            <h2 className="text-sm font-medium text-muted-foreground">
              Cobros del mes
            </h2>
            <ul className="mt-4 flex flex-col gap-0 text-sm">
              {incomeTags.length === 0 ? (
                <li className="text-muted-foreground">
                  Todavía no hay cobros etiquetados.
                </li>
              ) : (
                incomeTags.slice(0, 8).map((tag) => (
                  <li
                    key={String(tag.transaction_id)}
                    className="flex justify-between gap-3 border-b border-line py-2.5 last:border-0"
                  >
                    <span>{tag.client_name || "Sin cliente"}</span>
                    <span className="money text-muted-foreground">
                      {formatMoney(String(tag.amount), String(tag.currency))}
                    </span>
                  </li>
                ))
              )}
            </ul>
          </section>

          <section className="surface-quiet p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-medium text-muted-foreground">
                Movimientos recientes
              </h2>
              <Link
                href="/movimientos"
                className="text-sm text-primary-ink underline-offset-2 hover:underline"
              >
                Ver todos
              </Link>
            </div>
            <ul className="mt-4 flex flex-col text-sm">
              {transactions.length === 0 ? (
                <li className="text-muted-foreground">Sin movimientos aún.</li>
              ) : (
                transactions.slice(0, 6).map((tx, i) => {
                  const row = tx as {
                    id?: string;
                    type?: string;
                    status?: string;
                    currency?: string;
                    amount?: string;
                  };
                  return (
                    <li
                      key={row.id ?? String(i)}
                      className="flex justify-between gap-3 border-b border-line py-2.5 last:border-0"
                    >
                      <span>
                        {row.type ?? "movimiento"} · {row.status ?? "—"}
                      </span>
                      <span className="money text-muted-foreground">
                        {row.amount && row.currency
                          ? formatMoney(row.amount, row.currency)
                          : "—"}
                      </span>
                    </li>
                  );
                })
              )}
            </ul>
          </section>
        </div>
      </div>
    </AppShell>
  );
}
