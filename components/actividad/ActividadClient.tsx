"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { ProofSheet } from "@/components/actividad/ProofSheet";
import { StateBars } from "@/components/charts";
import { Sheet } from "@/components/ui/Sheet";
import { paymentStateLabel, paymentStateTone } from "@/lib/engine/payment-labels";
import { formatWhen } from "@/lib/llm/explain";
import { formatMoney } from "@/lib/money";

export type ActivityItem = {
  id: string;
  kind: "payment" | "request";
  recipient: string;
  concept: string;
  amount: string | null;
  currency: string | null;
  state: string;
  bucket: "done" | "pending" | "blocked" | "rejected";
  at: string | null;
  message: string | null;
};

const FILTERS = [
  { key: "all", label: "Todo" },
  { key: "done", label: "Realizadas" },
  { key: "pending", label: "Pendientes" },
  { key: "blocked", label: "Bloqueadas" },
  { key: "rejected", label: "Rechazadas" },
] as const;

type FilterKey = (typeof FILTERS)[number]["key"];

export function ActividadClient({
  items,
  history,
  demo,
  connectionStatus,
  canPay,
}: {
  items: ActivityItem[];
  history: Array<{ at: string; actor: string; label: string }>;
  demo: boolean;
  connectionStatus: string;
  canPay: boolean;
}) {
  const [filter, setFilter] = useState<FilterKey>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [more, setMore] = useState(false);

  const counts = {
    done: items.filter((i) => i.bucket === "done").length,
    pending: items.filter((i) => i.bucket === "pending").length,
    blocked: items.filter((i) => i.bucket === "blocked").length,
    rejected: items.filter((i) => i.bucket === "rejected").length,
  };
  const visible = items.filter((i) => filter === "all" || i.bucket === filter);
  const opened = items.find((i) => i.id === openId) ?? null;

  return (
    <div className="flex flex-col gap-8">
      <header>
        <h1 className="page-title">Actividad</h1>
        <p className="page-lede mt-1">
          Qué pasó con cada movimiento y por qué.
          {demo ? " Son movimientos simulados." : ""}
        </p>
      </header>

      {items.length > 0 ? <StateBars counts={counts} /> : null}

      <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar actividad">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            className="chip"
            data-active={filter === f.key}
            aria-pressed={filter === f.key}
            onClick={() => setFilter(f.key)}
          >
            {f.label}
            {f.key !== "all" ? (
              <span className="ml-1.5 opacity-70">{counts[f.key]}</span>
            ) : null}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <p className="surface px-5 py-10 text-center text-sm text-muted-foreground">
          {items.length === 0
            ? "Todavía no hay movimientos. Cuando prepares o autorices pagos, aparecerán aquí."
            : "No hay movimientos en esta categoría."}
        </p>
      ) : (
        <ul className="surface divide-y divide-line overflow-hidden">
          {visible.map((i) => (
            <li key={i.id}>
              <button
                type="button"
                onClick={() => setOpenId(i.id)}
                className="flex w-full items-center justify-between gap-4 px-4 py-3.5 text-left transition-colors hover:bg-primary-tint sm:px-5"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-ink">{i.recipient}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {i.concept}
                    {i.at ? ` · ${formatWhen(i.at)}` : ""}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  {i.amount && i.currency ? (
                    <span className="money text-sm font-semibold text-ink">
                      {formatMoney(i.amount, i.currency)}
                    </span>
                  ) : null}
                  <span className="status-pill" data-tone={paymentStateTone(i.state)}>
                    {paymentStateLabel(i.state, demo)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <nav className="border-t border-line pt-6">
        <button type="button" className="link-quiet" onClick={() => setMore(true)}>
          Exportar, historial técnico y conexión
        </button>
      </nav>

      {opened ? (
        <ProofSheet
          item={opened}
          demo={demo}
          onClose={() => setOpenId(null)}
        />
      ) : null}

      <Sheet
        open={more}
        onClose={() => setMore(false)}
        title="Exportar y detalles"
        description="Conciliación, historial completo y conexión con Belo."
      >
        <div className="flex flex-col gap-8">
          <section>
            <p className="section-title">Conciliación del mes</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Un CSV con cada pago, su decisión de reglas y su resultado.
            </p>
            <a href="/api/reconciliation/export" className="btn-secondary mt-3 gap-2">
              <Download aria-hidden className="size-4" />
              Descargar CSV
            </a>
          </section>

          <section>
            <p className="section-title">Conexión con Belo</p>
            {demo ? (
              <p className="mt-1 text-sm text-muted-foreground">
                Modo demo: no hay conexión con Belo. La cotización, la aprobación y el resultado
                son simulados, y ninguna operación de la demo puede llegar a Belo.
              </p>
            ) : (
              <div className="mt-2 flex flex-col gap-2 text-sm">
                <p>
                  Estado:{" "}
                  <span className="status-pill" data-tone={connectionStatus === "connected" ? "ok" : "warn"}>
                    {connectionStatus === "connected" ? "Conectado" : "Necesita reconectar"}
                  </span>
                </p>
                <p>
                  Permiso para pagar:{" "}
                  <span className="status-pill" data-tone={canPay ? "ok" : "warn"}>
                    {canPay ? "Activo" : "Falta"}
                  </span>
                </p>
                {!canPay ? (
                  <a href="/api/belo/login" className="btn-secondary mt-1 w-fit">
                    Reconectar con Belo
                  </a>
                ) : null}
              </div>
            )}
          </section>

          <section>
            <p className="section-title">Historial técnico</p>
            {history.length === 0 ? (
              <p className="mt-1 text-sm text-muted-foreground">Sin eventos todavía.</p>
            ) : (
              <ul className="mt-2 divide-y divide-line text-sm">
                {history.map((h, idx) => (
                  <li key={idx} className="flex justify-between gap-3 py-2">
                    <span>{h.label}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{h.at}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-muted-foreground">
              Solo se agregan eventos: no se pueden editar ni borrar desde la aplicación.
            </p>
          </section>
        </div>
      </Sheet>
    </div>
  );
}