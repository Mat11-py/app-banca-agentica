"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AgentBox } from "@/components/caja/AgentBox";
import { ObligationsPanel } from "@/components/caja/ObligationsPanel";
import { RulesPanel } from "@/components/caja/RulesPanel";
import {
  BudgetMeter,
  CashBar,
  DecisionDiagram,
  DistributionBar,
  FlowDiagram,
} from "@/components/charts";
import { Sheet } from "@/components/ui/Sheet";
import type { RuleSuggestion, Signal } from "@/lib/agent/insights";
import type { CajaData } from "@/lib/engine/caja";
import { d, formatMoney } from "@/lib/money";

type PanelId = "understand" | "rules" | "obligations" | "how" | null;

export function CajaClient({
  data,
  demo,
  agencyName,
  signals,
  suggestions,
}: {
  data: CajaData;
  demo: boolean;
  agencyName: string | null;
  signals: Signal[];
  suggestions: RuleSuggestion[];
}) {
  const router = useRouter();
  const [panel, setPanel] = useState<PanelId>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { cash, currency } = data;

  async function call(url: string, payload: unknown, key: string) {
    setBusy(key);
    setError(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? "No se pudo completar. No se movió dinero.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo completar.");
    } finally {
      setBusy(null);
    }
  }

  const prompts = demo
    ? [
        "Organiza los ingresos y prepara los pagos de este mes",
        "Paga 300 USDT a Ana por sus honorarios",
        "Paga 3000 USDT a Bruno",
      ]
    : [
        "Organiza los ingresos y prepara los pagos de este mes",
        "¿Cuánto tengo disponible?",
      ];

  const incomeTotal = cash?.ingresos ?? "0.00";

  return (
    <div className="flex flex-col gap-10">
      <section className="rise-in flex flex-col gap-6">
        <div>
          <p className="label-muted">
            {agencyName ? `${agencyName} · ` : ""}Disponible para distribuir
          </p>
          {cash ? (
            <>
              <p className="hero-figure mt-3 text-ink">
                {formatMoney(cash.disponible, currency)}
              </p>
              <p className="mt-3 text-sm text-muted-foreground">
                Tu saldo menos lo reservado y lo comprometido. El saldo no es dinero libre.
              </p>
              {d(cash.corridaReservada).gt(0) ? (
                <p className="mt-1 text-sm text-ink">
                  {formatMoney(cash.corridaReservada, currency)} ya están preparados en pagos sin enviar: quedan{" "}
                  <span className="money font-semibold">{formatMoney(cash.disponibleTrasCorrida, currency)}</span> para pagos nuevos.
                </p>
              ) : null}
            </>
          ) : (
            <p className="mt-3 text-lg text-ink">
              No pude leer tu saldo ahora, así que no calculo nada. No se movió dinero.
            </p>
          )}
        </div>

        {cash ? (
          <>
            <CashBar
              cash={{
                currency,
                saldo: cash.saldo,
                reservas: cash.reservas,
                compromisos: cash.compromisos,
                disponible: cash.disponible,
              }}
            />
            <dl className="grid grid-cols-2 gap-6 border-t border-line pt-5 text-sm">
              <div>
                <dt className="label-muted">Saldo en Belo{demo ? " (simulado)" : ""}</dt>
                <dd className="money mt-1 text-lg font-semibold text-ink">
                  {formatMoney(cash.saldo, currency)}
                </dd>
              </div>
              <div>
                <dt className="label-muted">Ingresos del mes</dt>
                <dd className="money mt-1 text-lg font-semibold text-ink">
                  {formatMoney(incomeTotal, currency)}
                </dd>
              </div>
            </dl>
            <BudgetMeter
              used={data.budget.used}
              cap={data.budget.cap}
              currency={data.budget.currency}
            />
          </>
        ) : null}
      </section>

      {signals.length > 0 ? (
        <ul className="rise-in flex flex-col gap-2" aria-label="Avisos del agente">
          {signals.map((sg) => (
            <li
              key={sg.id}
              className="notice"
              data-tone={sg.tone === "info" ? undefined : sg.tone}
              role={sg.tone === "danger" ? "alert" : "status"}
            >
              <p>{sg.text}</p>
            </li>
          ))}
        </ul>
      ) : null}

      {suggestions.map((sg) => (
        <section key={sg.id} className="rise-in surface-raise p-5 sm:p-6" aria-label="Sugerencia de regla">
          <p className="label-muted">Sugerencia del agente · requiere tu aprobación</p>
          <p className="mt-2 text-[0.9375rem] leading-relaxed text-ink">{sg.text}</p>
          <p className="mt-2 text-sm text-muted-foreground">
            Cambia solo esta regla y crea una versión nueva. No envía ningún pago.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-primary"
              disabled={busy !== null}
              aria-busy={busy === `sg-${sg.id}`}
              onClick={() => void call("/api/rules/suggestion", { id: sg.id, action: "accept" }, `sg-${sg.id}`)}
            >
              Aprobar cambio
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={busy !== null}
              onClick={() => void call("/api/rules/suggestion", { id: sg.id, action: "dismiss" }, `sgx-${sg.id}`)}
            >
              Mantener mi regla
            </button>
          </div>
        </section>
      ))}

      {data.proposals.map((p) => (
        <section key={p.id} className="rise-in surface-raise p-5 sm:p-6" aria-label="Propuesta de distribución">
          <p className="label-muted">Nuevo ingreso · {p.client}</p>
          <p className="money mt-1 text-2xl font-semibold text-ink">
            {formatMoney(p.amount, p.currency)}
          </p>
          <p className="mt-2 text-sm text-muted-foreground">
            Así lo repartiría según tus reglas. No cambia nada hasta que lo aceptes.
          </p>
          <div className="mt-4">
            <DistributionBar slices={p.slices} showPercent />
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-primary"
              disabled={busy !== null}
              aria-busy={busy === `accept-${p.id}`}
              onClick={() => void call("/api/distribution", { proposalId: p.id, action: "accept" }, `accept-${p.id}`)}
            >
              Aceptar distribución
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={busy !== null}
              onClick={() => void call("/api/distribution", { proposalId: p.id, action: "dismiss" }, `dismiss-${p.id}`)}
            >
              Ahora no
            </button>
          </div>
        </section>
      ))}

      <AgentBox demo={demo} suggestions={prompts} />

      {error ? (
        <p role="alert" className="notice" data-tone="danger">
          {error}
        </p>
      ) : null}

      <nav aria-label="Más detalles" className="flex flex-wrap gap-x-6 gap-y-2 border-t border-line pt-6">
        <button type="button" className="link-quiet" onClick={() => setPanel("understand")}>
          Entender mi distribución
        </button>
        <button type="button" className="link-quiet" onClick={() => setPanel("rules")}>
          Reglas
        </button>
        <button type="button" className="link-quiet" onClick={() => setPanel("obligations")}>
          Compromisos
        </button>
        <button type="button" className="link-quiet" onClick={() => setPanel("how")}>
          Cómo funciona
        </button>
      </nav>

      {demo ? (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-[14px] border border-dashed border-line px-4 py-3 text-sm">
          <span className="label-muted">Herramientas de la demo</span>
          <button
            type="button"
            className="link-quiet"
            disabled={busy !== null}
            onClick={() => void call("/api/demo/income", {}, "income")}
          >
            {busy === "income" ? "Simulando…" : "Simular nuevo ingreso"}
          </button>
          <button
            type="button"
            className="link-quiet"
            disabled={busy !== null}
            onClick={() => void call("/api/demo/reset", {}, "reset")}
          >
            {busy === "reset" ? "Reiniciando…" : "Reiniciar demo"}
          </button>
        </div>
      ) : null}

      <Sheet
        open={panel === "understand"}
        onClose={() => setPanel(null)}
        title="Entender mi distribución"
        description="De dónde sale el dinero disponible y cómo se reparte."
      >
        {cash ? (
          <div className="flex flex-col gap-8">
            <section>
              <p className="section-title mb-3">Flujo del dinero</p>
              <FlowDiagram
                currency={currency}
                ingreso={incomeTotal}
                reservas={cash.reservas}
                compromisos={cash.compromisos}
                disponible={cash.disponible}
                pagos={data.paymentsPrepared.total}
              />
            </section>
            <section>
              <p className="section-title mb-3">Cómo se repartieron tus ingresos</p>
              {data.slices.length > 0 ? (
                <DistributionBar slices={data.slices} showPercent />
              ) : (
                <p className="text-sm text-muted-foreground">
                  Todavía no aceptaste ninguna distribución este mes.
                </p>
              )}
              <p className="mt-3 text-sm text-muted-foreground">
                Los sobres son una separación lógica: no mueven dinero entre cuentas.
                Impuestos y operación cuentan como reservas.
              </p>
            </section>
            <section>
              <p className="section-title mb-3">Ingresos del mes</p>
              {data.incomes.length === 0 ? (
                <p className="text-sm text-muted-foreground">Aún no entró ningún cobro este mes.</p>
              ) : (
                <ul className="divide-y divide-line text-sm">
                  {data.incomes.map((i, idx) => (
                    <li key={`${i.client}-${idx}`} className="flex justify-between gap-3 py-2">
                      <span className="truncate">{i.client}</span>
                      <span className="money font-medium">{formatMoney(i.amount, i.currency)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {demo ? (
              <p className="text-xs text-muted-foreground">
                Datos sintéticos de demostración. No son cifras reales.
              </p>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No pude leer tu saldo ahora.</p>
        )}
      </Sheet>

      <Sheet
        open={panel === "rules"}
        onClose={() => setPanel(null)}
        title="Reglas"
        description="Lo que el sistema comprueba antes de cada pago."
      >
        <RulesPanel rules={data.rules} version={data.rulesVersion} />
      </Sheet>

      <Sheet
        open={panel === "obligations"}
        onClose={() => setPanel(null)}
        title="Compromisos"
        description="Dinero ya comprometido que no está disponible."
      >
        <ObligationsPanel initial={data.obligations} currency={currency} />
      </Sheet>

      <Sheet
        open={panel === "how"}
        onClose={() => setPanel(null)}
        title="Cómo funciona"
        description="Quién decide cada paso."
      >
        <div className="flex flex-col gap-8">
          <DecisionDiagram />
          <p className="text-sm text-muted-foreground">
            La IA interpreta lo que escribes y prepara propuestas. Las reglas del sistema
            deciden si algo está permitido. Tú autorizas con los datos exactos. Belo ejecuta
            y pide su propia aprobación. El agente no puede enviar dinero.
          </p>
          {demo ? (
            <p className="notice" data-tone="warn">
              En la demo no hay conexión con Belo: la cotización, la aprobación y el resultado
              son simulados y así se indican.
            </p>
          ) : null}
        </div>
      </Sheet>
    </div>
  );
}
