"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PolicyEditor } from "@/components/proyecto/PolicyEditor";
import {
  ProjectSetup,
  type SetupCollaborator,
  type SetupCurrent,
} from "@/components/proyecto/ProjectSetup";
import { Sheet } from "@/components/ui/Sheet";
import { formatWhen } from "@/lib/llm/explain";
import { formatMoney } from "@/lib/money";
import type { LedgerItem, MemberCard, ProfileView } from "@/lib/project/view";

type Panel =
  | { kind: "rules" }
  | { kind: "policy" }
  | { kind: "history" }
  | { kind: "movements" }
  | { kind: "margin" }
  | { kind: "alerts" }
  | { kind: "setup" }
  | { kind: "member"; member: MemberCard }
  | { kind: "assign"; item: LedgerItem }
  | null;

const CATEGORY_OPTIONS = [
  { value: "PASS_THROUGH", label: "Gasto del proyecto" },
  { value: "TEAM_PAYOUT", label: "Pago al equipo" },
  { value: "TAX_RESERVE", label: "Reserva fiscal" },
];

export function ProyectoClient({
  profile,
  demo,
  setup,
}: {
  profile: ProfileView;
  demo: boolean;
  setup: { collaborators: SetupCollaborator[]; current: SetupCurrent | null };
}) {
  const router = useRouter();
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: "ok" | "danger" } | null>(null);
  const [category, setCategory] = useState("PASS_THROUGH");
  const [collaboratorId, setCollaboratorId] = useState("");
  const { project, figures: f } = profile;
  const fm = (v: string | null) => (v === null ? "—" : formatMoney(v, f.currency));
  const close = () => setPanel(null);

  async function ledger(payload: Record<string, unknown>, key: string, done: string) {
    setBusy(key);
    setNotice(null);
    try {
      const res = await fetch("/api/project/ledger", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`${data.error ?? "No se pudo guardar."} ${data.nextAction ?? ""}`.trim());
      setNotice({ text: done, tone: "ok" });
      setPanel(null);
      router.refresh();
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : "No se pudo guardar.", tone: "danger" });
    } finally {
      setBusy(null);
    }
  }

  const d = profile.decisions;
  const nothingPending =
    !d.draft && d.paymentsNeedingPermission === 0 && d.paymentsToAuthorize === 0 && d.ledger.length === 0;

  return (
    <div className="flex flex-col gap-10">
      {/* 1. ¿Qué proyecto estoy gestionando? */}
      <header className="rise-in">
        <p className="label-muted">Perfil del proyecto</p>
        <h1 className="page-title mt-1">
          {project.name} — {project.clientName}
        </h1>
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <span className="status-pill" data-tone="primary">
            {project.statusLabel}
          </span>
          <span>Margen objetivo: {f.targetMarginPct}%</span>
        </p>
      </header>

      {/* 2. ¿Cuánto dinero genera? */}
      <section className="rise-in flex flex-col gap-6" aria-label="Resumen financiero">
        <div>
          <p className="label-muted">Cobrado</p>
          <p className="hero-figure mt-3 text-ink">{fm(f.collected)}</p>
          <p className="mt-3 text-sm text-muted-foreground">
            {f.collected === f.budget ? "Presupuesto cobrado completo." : `De ${fm(f.budget)} presupuestados.`}{" "}
            Saldo asociado al proyecto:{" "}
            <span className="money font-semibold text-ink">{fm(f.associatedBalance)}</span>.
          </p>
        </div>

        {/* 3–5. ¿Cuánto puedo gastar? ¿Margen? ¿Qué debo reservar? */}
        <dl className="stat-grid grid grid-cols-1 sm:grid-cols-3">
          <div>
            <dt className="label-muted">Puedes gastar</dt>
            <dd className="stat-value money mt-1 text-xl">{fm(f.spendable)}</dd>
            <dd className="mt-0.5 text-xs text-muted-foreground">Sin bajar del margen ni tocar la reserva</dd>
          </div>
          <div>
            <dt className="label-muted">Margen</dt>
            <dd className="stat-value money mt-1 text-xl">{f.marginPct ? `${f.marginPct}%` : "—"}</dd>
            <dd className="mt-0.5 text-xs text-muted-foreground">Objetivo {f.targetMarginPct}%</dd>
          </div>
          <div>
            <dt className="label-muted">Reserva fiscal</dt>
            <dd className="stat-value money mt-1 text-xl">{fm(f.taxReserve)}</dd>
            <dd className="mt-0.5 text-xs text-muted-foreground">
              {f.taxReservePct ? `${f.taxReservePct}% de lo cobrado, protegida` : "Sin política confirmada"}
            </dd>
          </div>
        </dl>

        <ul className="flex flex-col gap-1.5 text-[0.9375rem] leading-relaxed text-ink" aria-label="Lo que dicen tus números">
          {profile.sentences.map((s) => (
            <li key={s} className="flex gap-2">
              <span aria-hidden className="text-primary">•</span>
              <span>{s}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* 6. ¿Qué necesita mi autorización? */}
      <section className="flex flex-col gap-3" aria-label="Necesita tu decisión">
        <p className="section-title">Necesita tu decisión</p>
        {nothingPending ? (
          <p className="text-sm text-muted-foreground">No hay decisiones pendientes en este proyecto.</p>
        ) : null}
        {d.draft ? (
          <Link href="/pagos#plan-liquidacion" className="surface-raise flex items-center justify-between gap-3 p-4 text-sm">
            <span>
              <span className="block font-medium text-ink">Plan de liquidación por revisar</span>
              <span className="block text-muted-foreground">
                {d.draft.lines.length} líneas · {fm(d.draft.impact.teamPlan)} al equipo
              </span>
            </span>
            <span className="link-quiet shrink-0">Revisar en Pagos</span>
          </Link>
        ) : null}
        {d.paymentsNeedingPermission + d.paymentsToAuthorize > 0 ? (
          <Link href="/pagos#pagos-lista" className="surface-raise flex items-center justify-between gap-3 p-4 text-sm">
            <span>
              <span className="block font-medium text-ink">Pagos del proyecto</span>
              <span className="block text-muted-foreground">
                {[
                  d.paymentsNeedingPermission
                    ? `${d.paymentsNeedingPermission} ${d.paymentsNeedingPermission === 1 ? "necesita" : "necesitan"} tu permiso`
                    : null,
                  d.paymentsToAuthorize
                    ? `${d.paymentsToAuthorize} ${d.paymentsToAuthorize === 1 ? "listo" : "listos"} para autorizar`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
            <span className="link-quiet shrink-0">Ir a Pagos</span>
          </Link>
        ) : null}
        {d.ledger.map((item) => (
          <div key={item.id} className="surface-raise p-4 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium text-ink">
                  {item.direction === "in" ? "Cobro recibido" : "Pago externo"}
                  {item.counterparty ? ` · ${item.counterparty}` : ""}
                </p>
                <p className="text-muted-foreground">
                  {item.statusLabel}
                  {item.at ? ` · ${formatWhen(item.at)}` : ""} · ref. {item.beloTxId.slice(0, 8)}
                </p>
              </div>
              <span className="money shrink-0 font-semibold text-ink">{fm(item.amount)}</span>
            </div>
            {item.question ? <p className="mt-2 text-ink">{item.question}</p> : null}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {item.status === "proposed" && item.category ? (
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  disabled={busy !== null}
                  aria-busy={busy === `c-${item.id}`}
                  onClick={() =>
                    void ledger({ id: item.id, action: "confirm" }, `c-${item.id}`, "Movimiento asignado al proyecto.")
                  }
                >
                  {item.direction === "in" ? `Asignar a ${project.name}` : `Sí, es ${item.categoryLabel.toLowerCase()}`}
                </button>
              ) : null}
              {item.direction === "out" ? (
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  disabled={busy !== null}
                  onClick={() => {
                    setCategory(item.category ?? "PASS_THROUGH");
                    setCollaboratorId("");
                    setPanel({ kind: "assign", item });
                  }}
                >
                  Asignar como…
                </button>
              ) : item.status === "unassigned" ? (
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  disabled={busy !== null}
                  onClick={() =>
                    void ledger(
                      { id: item.id, action: "assign", category: "INCOME" },
                      `a-${item.id}`,
                      "Cobro asignado al proyecto.",
                    )
                  }
                >
                  Es de {project.name}
                </button>
              ) : null}
              <button
                type="button"
                className="link-quiet"
                disabled={busy !== null}
                onClick={() =>
                  void ledger({ id: item.id, action: "dismiss" }, `d-${item.id}`, "Marcado como fuera del proyecto.")
                }
              >
                No es del proyecto
              </button>
            </div>
          </div>
        ))}
        {notice ? (
          <p className="notice" data-tone={notice.tone} role={notice.tone === "danger" ? "alert" : "status"}>
            {notice.text}
          </p>
        ) : null}
      </section>

      {/* B. Equipo y compromisos */}
      <section className="flex flex-col gap-3" aria-label="Equipo y compromisos">
        <p className="section-title">Equipo y compromisos</p>
        <ul className="surface divide-y divide-line overflow-hidden">
          {profile.team.map((m) => (
            <li key={m.collaboratorId}>
              <button
                type="button"
                onClick={() => setPanel({ kind: "member", member: m })}
                className="flex w-full flex-col gap-1 px-4 py-3.5 text-left transition-colors hover:bg-primary-tint sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5"
              >
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-ink">
                    {m.name}
                    {m.country ? <span className="text-muted-foreground"> ({m.country})</span> : null}
                  </span>
                  <span className="block text-xs text-muted-foreground">{m.modality}</span>
                </span>
                <span className="text-sm text-ink sm:shrink-0 sm:text-right">{m.condition}</span>
              </button>
            </li>
          ))}
          {profile.team.length === 0 ? (
            <li className="px-4 py-3.5 text-sm text-muted-foreground">Todavía no hay personas en el proyecto.</li>
          ) : null}
        </ul>
      </section>

      {/* C. Política financiera */}
      <section className="flex flex-col gap-3" aria-label="Política financiera">
        <p className="section-title">Política financiera</p>
        {profile.policy.sentences.length > 0 ? (
          <ul className="list-disc space-y-1 pl-5 text-sm text-ink">
            {profile.policy.sentences.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        ) : (
          <p className="notice" data-tone="warn">
            Todavía no confirmaste una política: los pagos del proyecto quedan bloqueados hasta que lo hagas.
          </p>
        )}
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <button type="button" className="link-quiet" onClick={() => setPanel({ kind: "rules" })}>
            Ver reglas completas
          </button>
          <button type="button" className="link-quiet" onClick={() => setPanel({ kind: "policy" })}>
            {profile.policy.sentences.length > 0 ? "Cambiar política" : "Escribir mi política"}
          </button>
        </div>
      </section>

      <nav aria-label="Más detalles" className="flex flex-wrap gap-x-6 gap-y-2 border-t border-line pt-6">
        <button type="button" className="link-quiet" onClick={() => setPanel({ kind: "movements" })}>
          Detalle de movimientos
        </button>
        <button type="button" className="link-quiet" onClick={() => setPanel({ kind: "margin" })}>
          Cálculo del margen
        </button>
        <button type="button" className="link-quiet" onClick={() => setPanel({ kind: "history" })}>
          Historial de cambios
        </button>
        <button type="button" className="link-quiet" onClick={() => setPanel({ kind: "alerts" })}>
          Alertas técnicas{profile.alerts.length ? ` (${profile.alerts.length})` : ""}
        </button>
        {!demo ? (
          <button type="button" className="link-quiet" onClick={() => setPanel({ kind: "setup" })}>
            Editar proyecto
          </button>
        ) : null}
      </nav>

      {demo ? (
        <p className="text-xs text-muted-foreground">
          Datos sintéticos de demostración. Ningún movimiento de esta demo llega a Belo.
        </p>
      ) : null}

      <Sheet
        open={panel?.kind === "rules"}
        onClose={close}
        title="Reglas completas"
        description="Lo que el sistema comprueba antes de preparar un pago del proyecto."
      >
        <div className="flex flex-col gap-7 text-sm">
          <section>
            <p className="section-title mb-2">
              Política del proyecto{profile.policy.version ? ` · versión ${profile.policy.version}` : ""}
            </p>
            {profile.policy.sentences.length > 0 ? (
              <ul className="list-disc space-y-1 pl-5 text-ink">
                {profile.policy.sentences.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">Sin política confirmada.</p>
            )}
            {profile.policy.assumptions.length > 0 ? (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
                {profile.policy.assumptions.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            ) : null}
            {profile.policy.rawText ? (
              <p className="mt-3 text-muted-foreground">
                Lo que escribiste: «{profile.policy.rawText}»
                {profile.policy.confirmedAt ? ` · confirmada el ${formatWhen(profile.policy.confirmedAt)}` : ""}
              </p>
            ) : null}
          </section>
          <section>
            <p className="section-title mb-2">Siempre, sin excepción</p>
            <ul className="list-disc space-y-1 pl-5 text-ink">
              {profile.alwaysRules.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </section>
          <section>
            <p className="section-title mb-2">Reglas de tu cuenta (también se aplican)</p>
            <ul className="list-disc space-y-1 pl-5 text-ink">
              {profile.accountRules.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
            <p className="mt-2 text-muted-foreground">
              La política del proyecto suma controles y nunca relaja estas reglas. Se cambian en Caja → Reglas.
            </p>
          </section>
        </div>
      </Sheet>

      <Sheet
        open={panel?.kind === "policy"}
        onClose={close}
        title="Política financiera"
        description="Escríbela con tus palabras. Revisa la interpretación y confírmala."
      >
        {panel?.kind === "policy" ? (
          <PolicyEditor initialText={profile.policy.rawText ?? ""} onDone={close} />
        ) : null}
      </Sheet>

      <Sheet
        open={panel?.kind === "member"}
        onClose={close}
        title={panel?.kind === "member" ? panel.member.name : "Persona"}
        description={panel?.kind === "member" ? `${panel.member.modality}${panel.member.country ? ` · ${panel.member.country}` : ""}` : undefined}
      >
        {panel?.kind === "member" ? <MemberSheet member={panel.member} fm={fm} /> : null}
      </Sheet>

      <Sheet
        open={panel?.kind === "assign"}
        onClose={close}
        title="Asignar movimiento"
        description="Tú decides qué es. Lo confirmado ya no se modifica."
      >
        {panel?.kind === "assign" ? (
          <form
            className="flex flex-col gap-5 text-sm"
            onSubmit={(e) => {
              e.preventDefault();
              void ledger(
                {
                  id: panel.item.id,
                  action: "assign",
                  category,
                  ...(category === "TEAM_PAYOUT" ? { collaboratorId: collaboratorId || null } : {}),
                },
                `as-${panel.item.id}`,
                "Movimiento asignado al proyecto.",
              );
            }}
          >
            <p className="text-ink">
              {panel.item.counterparty ?? "Movimiento"} · <span className="money font-semibold">{fm(panel.item.amount)}</span>
            </p>
            <label className="field">
              <span className="font-medium">Categoría</span>
              <select className="field-input" value={category} onChange={(e) => setCategory(e.target.value)}>
                {CATEGORY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </label>
            {category === "TEAM_PAYOUT" ? (
              <label className="field">
                <span className="font-medium">Persona</span>
                <select className="field-input" required value={collaboratorId} onChange={(e) => setCollaboratorId(e.target.value)}>
                  <option value="">Elige…</option>
                  {profile.team.map((m) => (
                    <option key={m.collaboratorId} value={m.collaboratorId}>{m.name}</option>
                  ))}
                </select>
              </label>
            ) : null}
            <div>
              <button type="submit" className="btn-primary" disabled={busy !== null}>
                Confirmar asignación
              </button>
            </div>
          </form>
        ) : null}
      </Sheet>

      <Sheet open={panel?.kind === "movements"} onClose={close} title="Detalle de movimientos" description="Movimientos de Belo y su relación con el proyecto.">
        {profile.movements.length === 0 ? (
          <p className="text-sm text-muted-foreground">Todavía no hay movimientos registrados.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {profile.movements.map((m) => (
              <li key={m.id} className="flex items-start justify-between gap-3 py-2.5">
                <span className="min-w-0">
                  <span className="block truncate font-medium text-ink">
                    {m.concept ?? m.counterparty ?? (m.direction === "in" ? "Cobro" : "Pago")}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {m.status === "confirmed" ? m.categoryLabel : m.statusLabel} · {m.sourceLabel}
                    {m.at ? ` · ${formatWhen(m.at)}` : ""}
                  </span>
                </span>
                <span className="money shrink-0 font-semibold text-ink">
                  {m.direction === "in" ? "+" : "−"}
                  {fm(m.amount)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Sheet>

      <Sheet open={panel?.kind === "margin"} onClose={close} title="Cálculo del margen" description="De dónde sale cada cifra del perfil.">
        <ul className="flex flex-col gap-2 text-sm text-ink">
          {profile.marginCalc.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </Sheet>

      <Sheet open={panel?.kind === "history"} onClose={close} title="Historial de cambios" description="Versiones de la política y decisiones sobre el proyecto.">
        <div className="flex flex-col gap-7 text-sm">
          <section>
            <p className="section-title mb-2">Versiones de la política</p>
            {profile.policyHistory.length === 0 ? (
              <p className="text-muted-foreground">Sin versiones confirmadas.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {profile.policyHistory.map((v) => (
                  <li key={v.version} className="surface p-4">
                    <p className="font-medium text-ink">
                      Versión {v.version} {v.status === "active" ? "· vigente" : "· reemplazada"}
                      {v.confirmedAt ? <span className="text-muted-foreground"> · {formatWhen(v.confirmedAt)}</span> : null}
                    </p>
                    <ul className="mt-1.5 list-disc space-y-1 pl-4 text-muted-foreground">
                      {v.sentences.map((s) => (
                        <li key={s}>{s}</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <p className="section-title mb-2">Eventos</p>
            {profile.history.length === 0 ? (
              <p className="text-muted-foreground">Sin eventos todavía.</p>
            ) : (
              <ul className="divide-y divide-line">
                {profile.history.map((h, idx) => (
                  <li key={idx} className="flex justify-between gap-3 py-2">
                    <span>{h.label}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{h.at}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-muted-foreground">Solo se agregan eventos: no se editan ni se borran.</p>
          </section>
        </div>
      </Sheet>

      <Sheet open={panel?.kind === "alerts"} onClose={close} title="Alertas técnicas" description="Datos que pueden cambiar las cifras.">
        {profile.alerts.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin alertas.</p>
        ) : (
          <ul className="list-disc space-y-2 pl-5 text-sm text-ink">
            {profile.alerts.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        )}
      </Sheet>

      <Sheet open={panel?.kind === "setup"} onClose={close} title="Editar proyecto" description="Datos del proyecto y modalidad de cada persona.">
        {panel?.kind === "setup" ? (
          <ProjectSetup collaborators={setup.collaborators} current={setup.current} onDone={close} />
        ) : null}
      </Sheet>
    </div>
  );
}

function MemberSheet({ member: m, fm }: { member: MemberCard; fm: (v: string | null) => string }) {
  return (
    <div className="flex flex-col gap-7 text-sm">
      <section>
        <p className="section-title mb-2">Condiciones de pago</p>
        <p className="text-ink">{m.condition}</p>
        <p className="mt-1 text-muted-foreground">
          {m.payModel === "hourly"
            ? `Se liquida por horas reportadas: horas × ${fm(m.rate)}.`
            : m.payModel === "fixed_monthly"
              ? "Se paga una vez por mes, en la corrida o en una liquidación."
              : m.payModel === "deliverables_extras"
                ? "Se paga por entregable; los extras necesitan tu aprobación."
                : "Se paga por entregable pactado."}
        </p>
      </section>
      <section>
        <p className="section-title mb-2">Medio de pago</p>
        <p className="text-ink">{m.paymentMethod}</p>
        {!m.hasBelotag ? (
          <p className="mt-1 text-muted-foreground">Sin BeloTag: cada pago necesita tu aprobación según la política.</p>
        ) : null}
      </section>
      {m.deliverables.length > 0 ? (
        <section>
          <p className="section-title mb-2">Entregables</p>
          <ul className="divide-y divide-line">
            {m.deliverables.map((x) => (
              <li key={x.name} className="flex items-center justify-between gap-3 py-2">
                <span>{x.name}</span>
                <span className="flex items-center gap-2">
                  <span className="money font-medium">{fm(x.amount)}</span>
                  <span className="status-pill" data-tone={x.status.startsWith("Pagado") ? "ok" : x.status === "Pendiente" ? "neutral" : "primary"}>
                    {x.status}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section>
        <p className="section-title mb-2">Horas, entregables y extras liquidados</p>
        {m.work.length === 0 ? (
          <p className="text-muted-foreground">Todavía no hay liquidaciones aceptadas.</p>
        ) : (
          <ul className="divide-y divide-line">
            {m.work.map((w, idx) => (
              <li key={idx} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0 truncate">{w.label}</span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="money font-medium">{fm(w.amount)}</span>
                  <span className="text-xs text-muted-foreground">{w.status}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <p className="section-title mb-2">Historial de pagos del proyecto</p>
        {m.history.length === 0 ? (
          <p className="text-muted-foreground">Sin pagos completados.</p>
        ) : (
          <ul className="divide-y divide-line">
            {m.history.map((h, idx) => (
              <li key={idx} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0 truncate">{h.label}</span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="money font-medium">{fm(h.amount)}</span>
                  <span className="text-xs text-muted-foreground">{h.at ? formatWhen(h.at) : ""}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
