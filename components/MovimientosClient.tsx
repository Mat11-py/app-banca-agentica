"use client";

import { useMemo, useState } from "react";
import { Download } from "lucide-react";
import {
  paymentStateLabel,
  paymentStateTone,
  ruleDecisionLabel,
  txStatusLabel,
  txStatusTone,
  txTypeLabel,
} from "@/lib/engine/payment-labels";
import { formatMoney } from "@/lib/money";

type Tx = {
  id: string;
  type: string;
  status: string;
  amount: string | null;
  currency: string | null;
  client: string | null;
};

type Pay = {
  id: string;
  state: string;
  amount: string;
  currency: string;
  addressType: string;
  address: string;
  explanation: string | null;
  ruleDecision: string | null;
  collaboratorName: string;
};

type Filter = "all" | "deposits" | "payroll" | "swaps" | "blocked";

export function MovimientosClient({
  period,
  transactions,
  payments,
}: {
  period: string;
  transactions: Tx[];
  payments: Pay[];
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<Pay | null>(payments[0] ?? null);

  const filteredTx = useMemo(() => {
    return transactions.filter((tx) => {
      if (filter === "all") return true;
      if (filter === "deposits") return tx.type === "deposit";
      if (filter === "swaps") return tx.type === "swap";
      if (filter === "payroll") return tx.type === "transfer";
      if (filter === "blocked") return false;
      return true;
    });
  }, [transactions, filter]);

  const filteredPayments = useMemo(() => {
    if (filter === "deposits" || filter === "swaps") return [];
    if (filter === "blocked")
      return payments.filter((p) => p.state === "BLOCKED");
    return payments;
  }, [payments, filter]);

  const filters: Array<{ id: Filter; label: string }> = [
    { id: "all", label: "Todos" },
    { id: "deposits", label: "Cobros" },
    { id: "payroll", label: "Pagos al equipo" },
    { id: "swaps", label: "Conversiones" },
    { id: "blocked", label: "Bloqueados" },
  ];

  return (
    <div className="page-stack">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <header className="page-header">
          <h1 className="page-title">Movimientos</h1>
          <p className="page-lede">Historial, recibos y conciliación del mes.</p>
        </header>
        <a
          href={`/api/reconciliation/export?period=${period}`}
          className="btn-secondary gap-2"
        >
          <Download aria-hidden className="size-4" strokeWidth={1.75} />
          Descargar CSV del mes
        </a>
      </div>

      <div
        role="group"
        aria-label="Filtrar movimientos"
        className="flex flex-wrap gap-2"
      >
        {filters.map((f) => (
          <button
            key={f.id}
            type="button"
            data-active={filter === f.id}
            aria-pressed={filter === f.id}
            className="chip"
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)]">
        <ul className="surface divide-y divide-line overflow-hidden">
          {filteredPayments.map((p) => {
            const isSelected = selected?.id === p.id;
            return (
              <li key={p.id}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  className={[
                    "flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm transition-colors focus-visible:-outline-offset-2",
                    isSelected ? "bg-primary-tint" : "hover:bg-primary-tint/50",
                  ].join(" ")}
                  onClick={() => setSelected(p)}
                >
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="truncate font-medium">
                      {p.collaboratorName}
                    </span>
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      Pago al equipo
                      <span
                        className="status-pill"
                        data-tone={paymentStateTone(p.state)}
                      >
                        {paymentStateLabel(p.state)}
                      </span>
                    </span>
                  </span>
                  <span className="money shrink-0 font-semibold">
                    {formatMoney(p.amount, p.currency)}
                  </span>
                </button>
              </li>
            );
          })}
          {filteredTx.map((tx, i) => (
            <li
              key={tx.id || String(i)}
              className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
            >
              <span className="flex min-w-0 flex-col gap-1">
                <span className="truncate font-medium">
                  {txTypeLabel(tx.type)}
                  {tx.client ? (
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      · {tx.client}
                    </span>
                  ) : null}
                </span>
                <span>
                  <span className="status-pill" data-tone={txStatusTone(tx.status)}>
                    {txStatusLabel(tx.status)}
                  </span>
                </span>
              </span>
              <span className="money shrink-0 font-semibold">
                {tx.amount && tx.currency
                  ? formatMoney(tx.amount, tx.currency)
                  : "—"}
              </span>
            </li>
          ))}
          {filteredPayments.length === 0 && filteredTx.length === 0 ? (
            <li className="px-4 py-10 text-center text-sm text-muted-foreground">
              No hay movimientos con este filtro. Prueba con «Todos».
            </li>
          ) : null}
        </ul>

        <aside
          aria-labelledby="recibo-title"
          className="surface-raise p-5 text-sm lg:sticky lg:top-6"
        >
          <h2 id="recibo-title" className="section-title">
            Recibo explicado
          </h2>
          {selected ? (
            <>
              <p className="mt-3 font-medium text-ink">
                {selected.collaboratorName}
              </p>
              <p className="stat-value mt-1 text-2xl">
                {formatMoney(selected.amount, selected.currency)}
              </p>
              <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 border-t border-line pt-4">
                <dt className="text-muted-foreground">Estado</dt>
                <dd>
                  <span
                    className="status-pill"
                    data-tone={paymentStateTone(selected.state)}
                  >
                    {paymentStateLabel(selected.state)}
                  </span>
                </dd>
                <dt className="text-muted-foreground">Destino</dt>
                <dd className="min-w-0 break-words">
                  {selected.addressType} · {selected.address}
                </dd>
                {selected.ruleDecision ? (
                  <>
                    <dt className="text-muted-foreground">Tus reglas</dt>
                    <dd>{ruleDecisionLabel(selected.ruleDecision)}</dd>
                  </>
                ) : null}
              </dl>
              <p className="mt-4 rounded-[10px] bg-bg px-3 py-2.5 leading-relaxed text-ink">
                {selected.explanation ||
                  `Pagaste ${formatMoney(selected.amount, selected.currency)} a ${selected.collaboratorName}. Quedó registrado en tu historial.`}
              </p>
            </>
          ) : (
            <p className="mt-3 text-muted-foreground">
              Elegí un pago del equipo para ver su recibo explicado.
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}
