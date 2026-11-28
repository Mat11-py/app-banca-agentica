"use client";

import { useMemo, useState } from "react";
import { paymentStateLabel } from "@/lib/engine/payment-labels";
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
          className="btn-secondary"
        >
          Descargar CSV
        </a>
      </div>

      <div className="flex flex-wrap gap-2">
        {filters.map((f) => (
          <button
            key={f.id}
            type="button"
            data-active={filter === f.id}
            className="chip"
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
        <ul className="surface divide-y divide-line overflow-hidden">
          {filteredPayments.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className={[
                  "flex w-full justify-between gap-3 px-4 py-3.5 text-left text-sm transition-colors",
                  selected?.id === p.id
                    ? "bg-primary-tint"
                    : "hover:bg-primary-tint/50",
                ].join(" ")}
                onClick={() => setSelected(p)}
              >
                <span>
                  <span className="font-medium">{p.collaboratorName}</span>
                  <span className="text-muted-foreground">
                    {" "}
                    · {paymentStateLabel(p.state)}
                  </span>
                </span>
                <span className="money text-muted-foreground">
                  {formatMoney(p.amount, p.currency)}
                </span>
              </button>
            </li>
          ))}
          {filteredTx.map((tx, i) => (
            <li
              key={tx.id || String(i)}
              className="flex justify-between gap-3 px-4 py-3.5 text-sm"
            >
              <span>
                {tx.type}
                {tx.client ? ` · ${tx.client}` : ""} · {tx.status}
              </span>
              <span className="money text-muted-foreground">
                {tx.amount && tx.currency
                  ? formatMoney(tx.amount, tx.currency)
                  : "—"}
              </span>
            </li>
          ))}
          {filteredPayments.length === 0 && filteredTx.length === 0 ? (
            <li className="px-4 py-8 text-sm text-muted-foreground">
              Sin movimientos para este filtro.
            </li>
          ) : null}
        </ul>

        <aside className="surface-raise h-fit p-5 text-sm lg:sticky lg:top-6">
          <h2 className="font-display text-base font-semibold tracking-tight">
            Recibo explicado
          </h2>
          {selected ? (
            <div className="mt-4 space-y-3 text-muted-foreground">
              <p className="text-ink">
                <strong>{selected.collaboratorName}</strong>
              </p>
              <p className="money">
                {formatMoney(selected.amount, selected.currency)} ·{" "}
                {selected.addressType} {selected.address}
              </p>
              <p>Estado: {paymentStateLabel(selected.state)}</p>
              {selected.ruleDecision ? (
                <p>Regla: {selected.ruleDecision}</p>
              ) : null}
              <p className="leading-relaxed text-ink">
                {selected.explanation ||
                  `Pagaste ${formatMoney(selected.amount, selected.currency)} a ${selected.collaboratorName}. Quedó registrado en tu historial.`}
              </p>
            </div>
          ) : (
            <p className="mt-4 text-muted-foreground">
              Elegí un pago del equipo para ver el recibo.
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}
