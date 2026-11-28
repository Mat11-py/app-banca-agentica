import Link from "next/link";
import { redirect } from "next/navigation";
import { CircleExclamationPoint, Info } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { DepositAddressesButton } from "@/components/DepositAddressesButton";
import { toUserFacingError } from "@/lib/belo/errors";
import { beloRead } from "@/lib/belo/tools";
import {
  getActiveRules,
  getAgencyProfile,
  getBeloConnection,
  getPayrollRun,
  listAllocations,
  listIncomeTags,
  listPaymentsForRun,
} from "@/lib/db/queries";
import { ENVELOPE_LABELS, type Envelope } from "@/lib/engine/allocations";
import { DEFAULT_RULES } from "@/lib/engine/default-rules";
import { isOutgoingTransfer } from "@/lib/engine/income";
import {
  envelopeBalances,
  envelopeShareLabel,
} from "@/lib/engine/month-envelopes";
import {
  txStatusLabel,
  txStatusTone,
  txTypeLabel,
} from "@/lib/engine/payment-labels";
import { summarizePayroll } from "@/lib/engine/payroll-summary";
import { RulesSchema, type Rules } from "@/lib/engine/rules.schema";
import { syncIncomingDeposits } from "@/lib/engine/sync-income";
import { currencyName, formatMoney, gt } from "@/lib/money";
import { getSession } from "@/lib/session";
import { isInLimaPeriod, isWithinLastDays, limaPeriod } from "@/lib/time";

export const dynamic = "force-dynamic";

const ENVELOPES = Object.keys(ENVELOPE_LABELS) as Envelope[];

function movementLabel(tx: Record<string, unknown>): string {
  if (String(tx.type ?? "") === "transfer" && !isOutgoingTransfer(tx)) {
    return "Cobro recibido";
  }
  return txTypeLabel(typeof tx.type === "string" ? tx.type : undefined);
}

function moneyOf(tx: Record<string, unknown>): { amount: string; currency: string } | null {
  const amount = typeof tx.amount === "string" ? tx.amount : "";
  const currency =
    typeof tx.currency === "string"
      ? tx.currency
      : typeof tx.currencyCode === "string"
        ? tx.currencyCode
        : "";
  if (!amount || !currency) return null;
  return { amount, currency };
}

export default async function InicioPage() {
  const session = await getSession();
  if (!session) redirect("/");

  const connection = await getBeloConnection(session.userId);
  if (!connection || connection.status === "disconnected") {
    redirect("/");
  }

  const period = limaPeriod();
  const profile = await getAgencyProfile(session.userId).catch(() => null);
  const agencyName =
    profile && typeof profile.agency_name === "string" && profile.agency_name.trim()
      ? profile.agency_name.trim()
      : null;

  let balances: Array<{ currency: string; amount: string }> = [];
  let loadError: { message: string; nextAction: string } | null = null;
  let transactions: Array<Record<string, unknown>> = [];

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
    if (Array.isArray(raw)) transactions = raw as Array<Record<string, unknown>>;
    else if (raw && typeof raw === "object" && "data" in raw) {
      const data = (raw as { data: unknown }).data;
      if (Array.isArray(data)) {
        transactions = data as Array<Record<string, unknown>>;
      }
    }
    await syncIncomingDeposits(session.userId, raw).catch(() => undefined);
  } catch {
    // best-effort
  }

  const allocations = await listAllocations(session.userId).catch(() => []);
  const incomeTags = await listIncomeTags(session.userId).catch(() => []);
  const active = await getActiveRules(session.userId).catch(() => null);
  let rules: Rules = DEFAULT_RULES;
  if (active?.rules) {
    const parsed = RulesSchema.safeParse(active.rules);
    if (parsed.success) rules = parsed.data;
  }

  const run = await getPayrollRun(session.userId, period).catch(() => null);
  const payments = run?.id
    ? await listPaymentsForRun(session.userId, String(run.id)).catch(() => [])
    : [];
  const summary = summarizePayroll(payments);
  const successPayroll = payments
    .filter((payment) => String(payment.state) === "SUCCESS")
    .map((payment) => ({
      amount: String(payment.amount),
      currency: String(payment.currency),
    }));

  const envelopes = envelopeBalances({
    allocations: allocations.map((row) => ({
      envelope: String(row.envelope),
      amount: String(row.amount),
      currency: String(row.currency || "USDT"),
      createdAt: String(row.created_at ?? ""),
    })),
    successPayroll,
    period,
  });

  const monthIncome = incomeTags.filter((tag) =>
    isInLimaPeriod(tag.created_at, period),
  );
  const lastIncome = incomeTags[0] as
    | {
        amount?: string | number;
        currency?: string;
        client_name?: string | null;
        created_at?: string;
      }
    | undefined;
  const showBanner = Boolean(
    lastIncome?.amount && isWithinLastDays(lastIncome.created_at, 7),
  );

  return (
    <AppShell agencyName={agencyName} scopesOk={connection.scopes_ok}>
      <div className="page-stack">
        <header className="page-header">
          <h1 className="page-title">
            {agencyName ? `Hola, ${agencyName}` : "Hola"}
          </h1>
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

        {showBanner && lastIncome?.amount ? (
          <div className="notice">
            <Info aria-hidden />
            <div className="flex flex-1 flex-wrap items-center justify-between gap-3">
              <p>
                Llegó{" "}
                <span className="money font-semibold">
                  {formatMoney(
                    String(lastIncome.amount),
                    lastIncome.currency || "USDT",
                  )}
                </span>
                {lastIncome.client_name ? ` de ${lastIncome.client_name}` : ""}.
                Se separó en sobres según tus reglas.
              </p>
              <Link href="/pagos" className="btn-secondary shrink-0">
                Revisar corrida de pagos
              </Link>
            </div>
          </div>
        ) : null}

        <section className="surface-raise p-5 sm:p-6">
          <h2 className="section-title">Pendiente de tu aprobación</h2>
          {run ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                {summary.total} {summary.total === 1 ? "pago" : "pagos"}:{" "}
                {summary.comply} cumplen, {summary.exception} necesitan
                excepción y {summary.awaitingBelo} esperan aprobación en Belo.
              </p>
              <Link href="/pagos" className="btn-primary shrink-0">
                Revisar y aprobar
              </Link>
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                Aún no preparas la nómina de este mes.
              </p>
              <Link href="/pagos" className="btn-primary shrink-0">
                Preparar corrida
              </Link>
            </div>
          )}
        </section>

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
            <h2 className="label-muted">Caja</h2>
            {balances.some((balance) => {
              try {
                return gt(balance.amount, "0");
              } catch {
                return false;
              }
            }) ? (
              <ul className="mt-4 flex flex-col">
                {balances.flatMap((balance) => {
                  try {
                    if (!gt(balance.amount, "0")) return [];
                  } catch {
                    return [];
                  }
                  const name = currencyName(balance.currency);
                  return [
                    <li
                      key={balance.currency}
                      className="flex items-baseline justify-between gap-4 border-b border-line py-3 first:pt-0 last:border-0 last:pb-0"
                    >
                      <span className="text-sm text-muted-foreground">
                        {name ? (
                          <>
                            {name}{" "}
                            <span className="text-xs">{balance.currency}</span>
                          </>
                        ) : (
                          balance.currency
                        )}
                      </span>
                      <span className="stat-value text-xl">
                        {formatMoney(balance.amount, balance.currency)}
                      </span>
                    </li>,
                  ];
                })}
              </ul>
            ) : (
              <div className="mt-4">
                <p className="text-sm text-muted-foreground">
                  Tu cuenta Belo está en cero. Para probar, recibe un pago o
                  deposita un monto chico.
                </p>
                <DepositAddressesButton />
              </div>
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
            {ENVELOPES.map((key) => {
              const lines = envelopes[key];
              return (
                <li key={key}>
                  <p className="label-muted">{ENVELOPE_LABELS[key]}</p>
                  {lines.length === 0 ? (
                    <p className="stat-value mt-1.5 text-xl">
                      {formatMoney("0.00", "USDT")}
                    </p>
                  ) : (
                    lines.map((line) => (
                      <p
                        key={line.currency}
                        className="stat-value mt-1.5 text-xl"
                      >
                        {formatMoney(line.amount, line.currency)}
                      </p>
                    ))
                  )}
                  <p className="mt-1 text-xs text-muted-foreground">
                    {envelopeShareLabel(rules, key)}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>

        <div className="grid gap-4 lg:grid-cols-2">
          <section className="surface p-5">
            <h2 className="section-title">Cobros del mes</h2>
            {monthIncome.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">
                Cuando entre un cobro lo vas a ver aquí, con su cliente.
              </p>
            ) : (
              <ul className="mt-3 flex flex-col text-sm">
                {monthIncome.slice(0, 8).map((tag) => (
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
                  const money = moneyOf(tx);
                  return (
                    <li
                      key={typeof tx.id === "string" ? tx.id : String(i)}
                      className="flex items-center justify-between gap-3 border-b border-line py-2.5 last:border-0"
                    >
                      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <span>{movementLabel(tx)}</span>
                        <span
                          className="status-pill"
                          data-tone={txStatusTone(
                            typeof tx.status === "string" ? tx.status : undefined,
                          )}
                        >
                          {txStatusLabel(
                            typeof tx.status === "string" ? tx.status : undefined,
                          )}
                        </span>
                      </span>
                      <span className="money shrink-0 font-medium">
                        {money ? formatMoney(money.amount, money.currency) : "—"}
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
