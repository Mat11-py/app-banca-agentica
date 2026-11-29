"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AgentBox, type AgentSuggestion } from "@/components/pagos/AgentBox";
import { SettlementCard } from "@/components/pagos/SettlementCard";
import { TeamPanel, type TeamMember } from "@/components/pagos/TeamPanel";
import { Sheet } from "@/components/ui/Sheet";
import {
  IN_FLIGHT_UI_STATES,
  paymentStateLabel,
  paymentStateTone,
} from "@/lib/engine/payment-labels";
import type { PaymentView } from "@/lib/engine/present";
import type { SettlementView } from "@/lib/project/settlement";
import { add, formatMoney } from "@/lib/money";

type Notice = { text: string; tone: "ok" | "warn" | "danger" | "info" };

function canAuthorize(p: PaymentView, now: number): boolean {
  if (p.state !== "QUOTED" || !p.quote) return false;
  if (!(p.ruleDecision === "ALLOW" || (p.ruleDecision === "NEEDS_EXCEPTION" && p.exceptionApproved))) {
    return false;
  }
  return new Date(p.quote.expiresAt).getTime() > now;
}

function minutesLeft(expiresAt: string, now: number): string {
  const ms = new Date(expiresAt).getTime() - now;
  if (ms <= 0) return "vencida";
  const min = Math.ceil(ms / 60_000);
  return min <= 1 ? "menos de 1 min" : `${min} min`;
}

export function PagosClient({
  initialPayments,
  team,
  demo,
  canPay,
  plan,
  suggestions,
}: {
  initialPayments: PaymentView[];
  team: TeamMember[];
  demo: boolean;
  canPay: boolean;
  plan: SettlementView | null;
  suggestions: AgentSuggestion[];
}) {
  const [payments, setPayments] = useState(initialPayments);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [teamOpen, setTeamOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  const reload = useCallback(async () => {
    const res = await fetch("/api/payments");
    if (res.ok) setPayments((await res.json()).payments as PaymentView[]);
  }, []);

  const merge = useCallback((updated: PaymentView | null | undefined) => {
    if (!updated) return;
    setPayments((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  }, []);

  // Seguimiento de lo que Belo todavía puede cambiar.
  const inFlightIds = useMemo(
    () => payments.filter((p) => IN_FLIGHT_UI_STATES.includes(p.state)).map((p) => p.id),
    [payments],
  );
  const inFlightKey = inFlightIds.join(",");
  useEffect(() => {
    if (!inFlightKey || demo) return;
    const ids = inFlightKey.split(",");
    const timer = setInterval(() => {
      void Promise.all(
        ids.map(async (id) => {
          const res = await fetch(`/api/payments/${id}/status`);
          if (res.ok) merge((await res.json()).payment as PaymentView);
        }),
      );
    }, 4000);
    return () => clearInterval(timer);
  }, [inFlightKey, demo, merge]);

  async function post(url: string, payload: unknown = {}) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
  }

  async function prepare() {
    setBusy("prepare");
    setNotice(null);
    const { ok, data } = await post("/api/payroll/prepare", {});
    if (!ok) {
      setNotice({ text: data.message ?? data.error ?? "No pude preparar la corrida. No se movió dinero.", tone: "danger" });
    } else {
      await reload();
      setNotice({
        text:
          data.rulesSource === "default"
            ? "Corrida preparada con las reglas por defecto."
            : "Corrida preparada con tus reglas.",
        tone: "info",
      });
    }
    setBusy(null);
  }

  // Lo que se autoriza: pagos listos de una sola moneda, con el total exacto que se muestra.
  const eligible = payments.filter((p) => canAuthorize(p, now));
  const currency = eligible[0]?.currency ?? "USDT";
  const batch = eligible.filter((p) => p.currency === currency);
  const batchTotal = batch.reduce((acc, p) => add(acc, p.quote!.totalDebit), "0.00");
  const nextExpiry = batch
    .map((p) => p.quote!.expiresAt)
    .sort()[0];

  async function authorize() {
    if (batch.length === 0) return;
    setBusy("authorize");
    setNotice(null);
    const { ok, status, data } = await post("/api/payroll/approve", {
      payments: batch.map((p) => ({ id: p.id, quoteHash: p.quote!.hash })),
      expected: { count: batch.length, total: batchTotal, currency },
    });
    if (!ok) {
      setNotice({
        text: `${data.error ?? "No se pudo autorizar."} ${data.nextAction ?? ""}`.trim(),
        tone: status === 409 ? "warn" : "danger",
      });
      await reload();
      setBusy(null);
      return;
    }
    const results = data.results as Array<{
      ok: boolean;
      moneyMoved?: boolean;
      message?: string;
      nextAction?: string;
      payment?: PaymentView | null;
    }>;
    results.forEach((r) => merge(r.payment));
    const sent = results.filter((r) => r.ok).length;
    const failed = results.filter((r) => !r.ok);
    const parts = [
      sent
        ? demo
          ? `${sent} ${sent === 1 ? "pago enviado" : "pagos enviados"} a la simulación de Belo. Falta la aprobación simulada.`
          : `${sent} ${sent === 1 ? "pago enviado" : "pagos enviados"} a Belo. Belo te pedirá aprobarlo en su app.`
        : null,
      ...failed.map(
        (r) =>
          `${r.moneyMoved ? "Puede haberse movido dinero." : "No se movió dinero."} ${r.message ?? ""} ${r.nextAction ?? ""}`.trim(),
      ),
    ].filter(Boolean);
    setNotice({ text: parts.join(" "), tone: failed.length ? "warn" : "ok" });
    setBusy(null);
  }

  async function decide(url: string, payload: unknown, key: string) {
    setBusy(key);
    setNotice(null);
    const { ok, data } = await post(url, payload);
    if (!ok) {
      setNotice({ text: `${data.message ?? data.error ?? "No se pudo completar."} ${data.nextAction ?? ""}`.trim(), tone: "danger" });
      merge(data.payment as PaymentView | undefined);
    } else {
      merge(data.payment as PaymentView);
    }
    setBusy(null);
  }

  const activeTeam = team.filter((m) => m.active);
  const empty = payments.length === 0;

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">Pagos</h1>
          <p className="page-lede mt-1">
            {empty
              ? `${activeTeam.length} ${activeTeam.length === 1 ? "persona" : "personas"} en tu equipo. Pídele tus pagos al agente, pega el reporte del equipo o prepara la corrida del mes.`
              : "Revisa cada pago antes de autorizar. Nada se envía sin tu aprobación."}
          </p>
        </div>
        <div className="flex items-center gap-4">
          <button type="button" className="link-quiet" onClick={() => setTeamOpen(true)}>
            Equipo
          </button>
          <button
            type="button"
            className={empty ? "btn-primary" : "btn-secondary"}
            onClick={prepare}
            disabled={busy !== null || activeTeam.length === 0}
            aria-busy={busy === "prepare"}
          >
            {busy === "prepare" ? "Preparando…" : empty ? "Preparar corrida" : "Volver a preparar"}
          </button>
        </div>
      </header>

      <AgentBox demo={demo} suggestions={suggestions} onChanged={() => void reload()} />

      {plan ? (
        <SettlementCard
          key={plan.id}
          plan={plan}
          demo={demo}
          onAccepted={(text) => {
            setNotice({ text, tone: "info" });
            void reload();
          }}
        />
      ) : null}

      {!canPay ? (
        <div className="notice" data-tone="warn" role="status">
          <p>
            Estás en modo lectura: ves todo, pero no puedes pagar. Reconecta con Belo y marca el permiso de transferir.
          </p>
        </div>
      ) : null}

      {notice ? (
        <div
          className="notice rise-in"
          data-tone={notice.tone === "info" ? undefined : notice.tone}
          role={notice.tone === "danger" ? "alert" : "status"}
        >
          <p>{notice.text}</p>
        </div>
      ) : null}

      {empty ? (
        <p id="pagos-lista" className="surface scroll-mt-24 px-5 py-10 text-center text-sm text-muted-foreground">
          Aún no hay pagos preparados. Pídeselos al agente o pega arriba el reporte de tu equipo.
        </p>
      ) : (
        <ul id="pagos-lista" className="flex scroll-mt-24 flex-col gap-4">
          {payments.map((p) => (
            <li key={p.id} className="surface-raise rise-in p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-base font-semibold text-ink">{p.recipient}</p>
                  <p className="truncate text-sm text-muted-foreground">
                    {p.addressType === "BELOTAG" ? p.address : `${p.addressType} · ${p.address}`}
                  </p>
                </div>
                <span className="status-pill" data-tone={paymentStateTone(p.state)}>
                  {paymentStateLabel(p.state, demo)}
                </span>
              </div>

              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
                <div className="col-span-2 sm:col-span-1">
                  <dt className="label-muted">Concepto</dt>
                  <dd className="mt-0.5 text-ink">{p.concept}</dd>
                </div>
                <div>
                  <dt className="label-muted">Importe</dt>
                  <dd className="money mt-0.5 font-semibold text-ink">{formatMoney(p.amount, p.currency)}</dd>
                </div>
                <div>
                  <dt className="label-muted">Comisión</dt>
                  <dd className="money mt-0.5 text-ink">
                    {p.quote ? formatMoney(p.quote.feeAmount, p.quote.feeCurrency) : "—"}
                  </dd>
                </div>
                <div>
                  <dt className="label-muted">Total</dt>
                  <dd className="money mt-0.5 font-semibold text-ink">
                    {p.quote ? formatMoney(p.quote.totalDebit, p.currency) : "—"}
                  </dd>
                </div>
              </dl>

              <p
                className={`mt-4 text-sm ${p.ruleDecision === "BLOCK" ? "text-danger" : p.ruleDecision === "NEEDS_EXCEPTION" && !p.exceptionApproved ? "text-warn-ink" : "text-muted-foreground"}`}
              >
                {p.state === "SUCCESS" && p.explanation ? p.explanation : p.decisionText}
              </p>

              {p.quote && p.state === "QUOTED" ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  Cotización {demo ? "simulada " : ""}vigente: {minutesLeft(p.quote.expiresAt, now)}.
                  {p.quote.destinationConfirmedByBelo ? " El destinatario cotizado coincide." : ""}
                </p>
              ) : null}

              <div className="mt-4 flex flex-wrap items-center gap-2">
                {p.state === "QUOTED" ? (
                  <button
                    type="button"
                    className="link-quiet"
                    disabled={busy !== null}
                    onClick={() => void decide(`/api/payments/${p.id}/reject`, {}, `reject-${p.id}`)}
                  >
                    Rechazar este pago
                  </button>
                ) : null}

                {p.state === "USER_APPROVED" ? (
                  <>
                    <button type="button" className="btn-primary btn-sm" disabled={busy !== null || !canPay}
                      onClick={() => void decide(`/api/payments/${p.id}/confirm`, {}, `confirm-${p.id}`)}>
                      Enviar a Belo
                    </button>
                    <span className="text-sm text-muted-foreground">
                      Ya lo autorizaste, pero no llegó a enviarse. Se revisa todo de nuevo antes de enviar.
                    </span>
                  </>
                ) : null}

                {p.state === "NEEDS_EXCEPTION" ? (
                  <>
                    {!p.settlementLineId ||
                    (p.contractAmount !== null && Number(p.amount) > Number(p.contractAmount)) ? (
                      <button type="button" className="btn-secondary btn-sm" disabled={busy !== null}
                        onClick={() => void decide("/api/payroll/exception", { paymentId: p.id, action: "pay_agreed" }, `ex-${p.id}`)}>
                        Pagar solo lo pactado
                      </button>
                    ) : null}
                    <button type="button" className="btn-quiet-warn btn-sm" disabled={busy !== null}
                      onClick={() => void decide("/api/payroll/exception", { paymentId: p.id, action: "approve" }, `ex-${p.id}`)}>
                      Autorizar excepción
                    </button>
                    <button type="button" className="btn-quiet-danger btn-sm" disabled={busy !== null}
                      onClick={() => void decide("/api/payroll/exception", { paymentId: p.id, action: "reject" }, `ex-${p.id}`)}>
                      Rechazar
                    </button>
                  </>
                ) : null}

                {demo && (p.state === "AWAITING_BELO_APPROVAL" || p.state === "PENDING") ? (
                  <>
                    <button type="button" className="btn-secondary btn-sm" disabled={busy !== null}
                      onClick={() => void decide("/api/demo/belo", { paymentId: p.id, decision: "approve" }, `belo-${p.id}`)}>
                      Simular aprobación en Belo
                    </button>
                    <button type="button" className="link-quiet" disabled={busy !== null}
                      onClick={() => void decide("/api/demo/belo", { paymentId: p.id, decision: "reject" }, `belo-${p.id}`)}>
                      Simular rechazo
                    </button>
                  </>
                ) : null}

                {!demo && (p.state === "AWAITING_BELO_APPROVAL" || p.state === "PENDING") ? (
                  <span className="text-sm text-muted-foreground">Aprueba este pago en la app de Belo.</span>
                ) : null}

                {p.state === "QUOTE_EXPIRED" || p.state === "FAILED_PREVIEW" ? (
                  <span className="text-sm text-muted-foreground">
                    No se movió dinero. Usa «Volver a preparar» para pedir una cotización nueva.
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {batch.length > 0 ? (
        <div className="sticky bottom-4 z-20">
          <div className="surface-raise flex flex-col gap-3 bg-white/95 p-4 backdrop-blur sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground">
              {demo
                ? "Simulado: ningún dinero real se mueve."
                : "Belo te pedirá una segunda aprobación en su app."}
              {nextExpiry ? ` Cotización vigente: ${minutesLeft(nextExpiry, now)}.` : ""}
            </p>
            <button
              type="button"
              className="btn-primary h-12 shrink-0 px-6"
              onClick={authorize}
              disabled={busy !== null || !canPay}
              aria-busy={busy === "authorize"}
            >
              {busy === "authorize"
                ? "Enviando…"
                : `Autorizar ${batch.length} ${batch.length === 1 ? "pago" : "pagos"} · Total ${formatMoney(batchTotal, currency)}`}
            </button>
          </div>
        </div>
      ) : null}

      <Sheet
        open={teamOpen}
        onClose={() => setTeamOpen(false)}
        title="Equipo"
        description="Personas registradas y sus importes pactados."
      >
        <TeamPanel team={team} />
      </Sheet>
    </div>
  );
}
