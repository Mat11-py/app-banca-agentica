import Link from "next/link";
import { redirect } from "next/navigation";
import { CircleExclamationPoint, Info } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { toUserFacingError } from "@/lib/belo/errors";
import { beloRead } from "@/lib/belo/tools";
import {
  getBeloConnection,
  listAllocations,
  listIncomeTags,
} from "@/lib/db/queries";
import { ENVELOPE_LABELS, type Envelope } from "@/lib/engine/allocations";
import {
  txStatusLabel,
  txStatusTone,
  txTypeLabel,
} from "@/lib/engine/payment-labels";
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
          <div className="notice" data-tone="warn">
            <CircleExclamationPoint aria-hidden />
            <p>
              Estás en modo lectura: ves todo, pero no puedes pagar.{" "}
              <Link
                href="/configuracion/conexion"
                className="font-medium underline"
              >
                Reconectar para poder pagar
              </Link>
            </p>
          </div>
        ) : null}

        {lastIncome?.amount ? (
          <div className="notice">
            <Info aria-hidden />
            <p>
              Llegó{" "}
              <span className="money font-semibold">
                {formatMoney(
                  String(lastIncome.amount),
                  lastIncome.currency || "USD",
                )}
              </span>
              {lastIncome.client_name ? ` de ${lastIncome.client_name}` : ""}.
              Se separó en sobres según tus reglas.
            </p>
          </div>
        ) : null}

        {loadError ? (
          <div className="notice" data-tone="danger" role="alert">
            <CircleExclamationPoint aria-hidden />
            <div>
              <p className="font-medium">No se movió dinero.</p>
              <p className="mt-0.5">{loadError.message}</p>
              <p className="mt-0.5">{loadError.nextAction}</p>
            </div>
          </div>
        ) : (
          <section className="surface-raise p-5 sm:p-6">
            <h2 className="label-muted">Caja total</h2>
            {balances.length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">
                Todavía no hay saldos en tu cuenta de Belo.
              </p>
            ) : (
              <ul className="mt-4 flex flex-col">
                {balances.map((b, i) => (
                  <li
                    key={b.currency}
                    className="flex items-baseline justify-between gap-4 border-b border-line py-3 first:pt-0 last:border-0 last:pb-0"
                  >
                    <span className="text-sm font-medium text-muted-foreground">
                      {b.currency}
                    </span>
                    <span
                      className={[
                        "stat-value",
                        i === 0 ? "text-3xl" : "text-xl",
                      ].join(" ")}
                    >
                      {formatMoney(b.amount, b.currency)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section aria-labelledby="sobres-title">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2 id="sobres-title" className="section-title">
              Sobres
            </h2>
            <p className="text-xs text-muted-foreground">
              Separación lógica: no mueve plata entre cuentas
            </p>
          </div>
          <ul className="stat-grid grid-cols-2 lg:grid-cols-4">
            {(Object.keys(ENVELOPE_LABELS) as Envelope[]).map((key) => (
              <li key={key}>
                <p className="label-muted">{ENVELOPE_LABELS[key]}</p>
                <p className="stat-value mt-1.5 text-xl">
                  {formatMoney(
                    envelopeTotals[key].amount,
                    envelopeTotals[key].currency,
                  )}
                </p>
              </li>
            ))}
          </ul>
        </section>

        <div className="grid gap-4 lg:grid-cols-2">
          <section className="surface p-5">
            <h2 className="section-title">Cobros del mes</h2>
            {incomeTags.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">
                Cuando entre un cobro lo vas a ver aquí, con su cliente.
              </p>
            ) : (
              <ul className="mt-3 flex flex-col text-sm">
                {incomeTags.slice(0, 8).map((tag) => (
                  <li
                    key={String(tag.transaction_id)}
                    className="flex justify-between gap-3 border-b border-line py-2.5 last:border-0"
                  >
                    <span className="truncate">
                      {tag.client_name || "Sin cliente"}
                    </span>
                    <span className="money font-medium">
                      {formatMoney(String(tag.amount), String(tag.currency))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="surface p-5">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="section-title">Movimientos recientes</h2>
              <Link
                href="/movimientos"
                className="text-sm font-medium text-primary-ink hover:underline"
              >
                Ver todos
              </Link>
            </div>
            {transactions.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">
                Todavía no hay movimientos en tu cuenta.
              </p>
            ) : (
              <ul className="mt-3 flex flex-col text-sm">
                {transactions.slice(0, 6).map((tx, i) => {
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
                      className="flex items-center justify-between gap-3 border-b border-line py-2.5 last:border-0"
                    >
                      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <span>{txTypeLabel(row.type)}</span>
                        <span
                          className="status-pill"
                          data-tone={txStatusTone(row.status)}
                        >
                          {txStatusLabel(row.status)}
                        </span>
                      </span>
                      <span className="money shrink-0 font-medium">
                        {row.amount && row.currency
                          ? formatMoney(row.amount, row.currency)
                          : "—"}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </AppShell>
  );
}
