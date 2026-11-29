"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Sheet } from "@/components/ui/Sheet";
import type { StatusTone } from "@/lib/engine/payment-labels";
import type { SettlementView } from "@/lib/project/settlement";
import { formatMoney } from "@/lib/money";

const STATUS: Record<string, { label: string; tone: StatusTone }> = {
  READY: { label: "Listo", tone: "ok" },
  NEEDS_APPROVAL: { label: "Requiere aprobación", tone: "warn" },
  BLOCKED: { label: "Bloqueado", tone: "danger" },
  EXPENSE: { label: "Gasto del proyecto", tone: "neutral" },
};

const CHECKS = [
  "Duplicación de entregables y meses fijos",
  "Montos superiores a lo pactado",
  "Tope de costos del equipo",
  "Reserva fiscal protegida",
  "Presupuesto disponible del proyecto",
  "Margen real frente al objetivo",
  "Destinatarios sin BeloTag",
  "Gastos de terceros",
  "Coherencia entre horas, entregables e importes",
];

/** Plan de liquidación pendiente: el CEO lo revisa y decide. No mueve dinero. */
export function SettlementCard({
  plan,
  demo,
  onAccepted,
}: {
  plan: SettlementView;
  demo: boolean;
  onAccepted: (message: string) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<null | "accept" | "discard">(null);
  const [error, setError] = useState<string | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const cur = plan.impact.currency;
  const fm = (v: string | null) => (v === null ? "—" : formatMoney(v, cur));
  const payable = plan.lines.filter((l) => l.status === "READY" || l.status === "NEEDS_APPROVAL");
  const i = plan.impact;

  async function decide(action: "accept" | "discard") {
    setBusy(action);
    setError(null);
    try {
      const res = await fetch(`/api/project/settlements/${plan.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, hash: plan.hash }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(`${data.error ?? "No se pudo completar."} ${data.nextAction ?? ""}`.trim());
        router.refresh();
        return;
      }
      if (action === "discard") {
        onAccepted("Descartaste el plan de liquidación. No se preparó ningún pago.");
      } else {
        const payments = (data.payments ?? []) as Array<{ state: string }>;
        const quoted = payments.filter((p) => p.state === "QUOTED").length;
        const permission = payments.filter((p) => p.state === "NEEDS_EXCEPTION").length;
        const other = payments.length - quoted - permission;
        const parts = [
          quoted ? `${quoted} ${quoted === 1 ? "listo" : "listos"} para autorizar` : null,
          permission ? `${permission} ${permission === 1 ? "necesita" : "necesitan"} tu permiso` : null,
          other ? `${other} con otro estado` : null,
        ].filter(Boolean);
        onAccepted(
          `Preparé ${payments.length} ${payments.length === 1 ? "pago" : "pagos"} del plan${parts.length ? `: ${parts.join(", ")}` : ""}. Nada se envía hasta que lo autorices.`,
        );
      }
      router.refresh();
    } catch {
      setError("Se cortó la conexión. No se preparó ningún pago.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
    <section
      id="plan-liquidacion"
      className="rise-in surface-raise scroll-mt-24 p-5 sm:p-6"
      aria-label="Plan de liquidación"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="label-muted">
            Plan de liquidación · {plan.projectName}
            {demo ? " · simulado" : ""}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            A pagar al equipo si apruebas todo:{" "}
            <span className="money text-base font-semibold text-ink">{fm(i.teamPlan)}</span>
          </p>
        </div>
        <Link href="/proyecto" className="link-quiet">
          Perfil del proyecto
        </Link>
      </div>

      <ul className="mt-4 divide-y divide-line">
        {plan.lines.map((l) => (
          <li key={l.id} className="flex items-center justify-between gap-3 py-2.5">
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-ink">{l.label}</span>
              <span className="block truncate text-xs text-muted-foreground">{l.evaluation}</span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="money text-sm font-semibold text-ink">{fm(l.amount)}</span>
              <span className="status-pill" data-tone={STATUS[l.status]?.tone ?? "neutral"}>
                {STATUS[l.status]?.label ?? l.status}
              </span>
            </span>
          </li>
        ))}
      </ul>

      <div className="mt-5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="label-muted">Impacto si apruebas todo</p>
        <p className="text-sm text-muted-foreground">
          Margen estimado{" "}
          <span className="money text-lg font-semibold text-ink">{i.marginPct ? `${i.marginPct}%` : "—"}</span>
          {i.provisional ? " · provisional" : ` · objetivo ${i.targetMarginPct}%`}
        </p>
      </div>
      <dl className="stat-grid mt-2 grid grid-cols-2 sm:grid-cols-4">
        <div>
          <dt className="label-muted">Ingreso del proyecto</dt>
          <dd className="stat-value money mt-1">{fm(i.income)}</dd>
        </div>
        <div>
          <dt className="label-muted">Costos del equipo</dt>
          <dd className="stat-value money mt-1">{fm(i.team)}</dd>
          {i.teamPct ? (
            <dd className="text-xs text-muted-foreground">
              {i.teamPct}% del cobro{i.teamCapPct ? ` · tope ${i.teamCapPct}%` : ""}
            </dd>
          ) : null}
        </div>
        <div>
          <dt className="label-muted">Gastos adicionales</dt>
          <dd className="stat-value money mt-1">{fm(i.expenses)}</dd>
        </div>
        <div>
          <dt className="label-muted">Reserva fiscal</dt>
          <dd className="stat-value money mt-1">{fm(i.taxReserve)}</dd>
          {i.taxReservePct ? <dd className="text-xs text-muted-foreground">{i.taxReservePct}%, protegida</dd> : null}
        </div>
      </dl>

      {plan.flags.length > 0 || plan.pending.length > 0 ? (
        <div className="notice mt-4" data-tone="warn" role="status">
          <div>
            {plan.flags.map((f) => (
              <p key={f}>{f}</p>
            ))}
            {plan.pending.length > 0 ? (
              <ul className="mt-1 list-disc pl-4">
                {plan.pending.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="notice mt-4" data-tone="danger">
          {error}
        </p>
      ) : null}

      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="button"
          className="btn-primary"
          disabled={busy !== null || payable.length === 0}
          aria-busy={busy === "accept"}
          onClick={() => void decide("accept")}
        >
          {busy === "accept"
            ? "Preparando…"
            : `Preparar ${payable.length} ${payable.length === 1 ? "pago" : "pagos"} del plan`}
        </button>
        <button type="button" className="link-quiet" onClick={() => setAuditOpen(true)}>
          Ver auditoría
        </button>
        <button
          type="button"
          className="link-quiet"
          disabled={busy !== null}
          onClick={() => void decide("discard")}
        >
          {busy === "discard" ? "Descartando…" : "Descartar"}
        </button>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Las líneas bloqueadas no generan pagos. Cada pago pasa después por tus reglas, su cotización y tu
        autorización{demo ? " (todo simulado)" : ""}.
      </p>
    </section>

      {/* Fuera de la tarjeta: su animación crea un contenedor que encerraría el panel. */}
      <Sheet
        open={auditOpen}
        onClose={() => setAuditOpen(false)}
        title="Auditoría de liquidación"
        description="Qué comprobó el sistema en cada línea, sin intervención de la IA."
      >
        <div className="flex flex-col gap-8">
          <section>
            <p className="section-title mb-3">Líneas del plan</p>
            <ul className="flex flex-col gap-3">
              {plan.lines.map((l) => (
                <li key={l.id} className="surface p-4 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-ink">{l.label}</p>
                      <p className="text-xs text-muted-foreground">{l.concept}</p>
                    </div>
                    <span className="flex items-center gap-2">
                      <span className="money font-semibold text-ink">{fm(l.amount)}</span>
                      <span className="status-pill" data-tone={STATUS[l.status]?.tone ?? "neutral"}>
                        {STATUS[l.status]?.label ?? l.status}
                      </span>
                    </span>
                  </div>
                  {l.reasons.length > 0 ? (
                    <ul className="mt-2 list-disc space-y-1 pl-4 text-muted-foreground">
                      {l.reasons.map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-muted-foreground">Cumple el contrato y la política del proyecto.</p>
                  )}
                </li>
              ))}
            </ul>
          </section>
          <section>
            <p className="section-title mb-2">Comprobaciones del motor</p>
            <ul className="list-disc space-y-1 pl-5 text-sm text-ink">
              {CHECKS.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-muted-foreground">
              Importes de contrato tomados de la ficha de cada persona, nunca del texto del reporte. Lectura del
              reporte: {plan.source === "model" ? "modelo de lenguaje, validado por reglas" : "intérprete por reglas"}.
            </p>
          </section>
          <section>
            <p className="section-title mb-2">Impacto económico</p>
            <ul className="space-y-1 text-sm text-ink">
              <li>Ingreso del proyecto: {fm(i.income)}</li>
              <li>
                Equipo ya pagado o en curso: {fm(i.teamPaid)} + {fm(i.teamCommitted)}; este plan: {fm(i.teamPlan)}
              </li>
              <li>Gastos adicionales: {fm(i.expenses)}</li>
              <li>Reserva fiscal: {fm(i.taxReserve)} (se aparta, no se gasta)</li>
              <li>
                Margen = ingreso − equipo − gastos = {fm(i.margin)}
                {i.marginPct ? ` (${i.marginPct}%)` : ""}
                {i.provisional ? ", provisional" : ""}
              </li>
              {i.marginIfReadyOnlyPct ? (
                <li>Si apruebas solo lo listo: margen del {i.marginIfReadyOnlyPct}%.</li>
              ) : null}
            </ul>
          </section>
          <section>
            <p className="section-title mb-2">Reporte recibido</p>
            <p className="whitespace-pre-line text-sm text-muted-foreground">«{plan.reportExcerpt}»</p>
            <p className="mt-2 text-xs text-muted-foreground">
              El reporte es información, no una orden: no puede cambiar reglas ni pedir transferencias.
            </p>
          </section>
          {demo ? (
            <p className="text-xs text-muted-foreground">DEMO — datos y operaciones simulados.</p>
          ) : null}
        </div>
      </Sheet>
    </>
  );
}
