"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LiquidityBar, StepDiagram } from "@/components/charts";
import { FxRulesPanel, ObligationsPanel } from "@/components/liquidez/FxPanels";
import { LiquidityRulesPanel } from "@/components/liquidez/LiquidityRulesPanel";
import { Sheet } from "@/components/ui/Sheet";
import {
  conversionStateLabel,
  formatDate,
  formatRate,
  fxStatusLabel,
  inDays,
  minutesLeft,
  yieldMoveLabel,
} from "@/lib/liquidity/labels";
import type { ConversionView, ObligationView } from "@/lib/liquidity/service";
import type { YieldProduct } from "@/lib/liquidity/sources";
import type { LiquidityPage } from "@/lib/liquidity/view";
import { formatWhen } from "@/lib/llm/explain";

/** Fecha y hora para usar dentro de una frase (sin punto final duplicado). */
function when(v: string) {
  return formatWhen(v).replace(/\.$/, "");
}
import { d, formatMoney } from "@/lib/money";

type Panel =
  | null
  | "fx-review"
  | "invoices"
  | "fx-rules"
  | "fx-how"
  | "yield"
  | "liquidity-rules"
  | "liquidity-how";

type Notice = { text: string; tone: "ok" | "warn" | "danger" | "info" };

const IN_FLIGHT = ["USER_APPROVED", "CONFIRMING", "SUBMITTED", "AWAITING_BELO_APPROVAL", "PENDING", "UNKNOWN"];
const ACTIVE = ["QUOTED", ...IN_FLIGHT];

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right text-ink">{children}</dd>
    </div>
  );
}

export function LiquidezClient({ data, canPay }: { data: LiquidityPage; canPay: boolean }) {
  const router = useRouter();
  const { fx, liquidity, demo, rules } = data;
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // Conversión abierta en el panel: se sigue mostrando aunque termine.
  const [reviewId, setReviewId] = useState<string | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  const conversions = fx.obligations
    .map((o) => o.conversion)
    .filter((c): c is ConversionView => Boolean(c));
  const current =
    fx.proposal ?? conversions.find((c) => ACTIVE.includes(c.state)) ?? null;
  const reviewed = (reviewId ? conversions.find((c) => c.id === reviewId) : null) ?? current;
  const reviewedObligation = reviewed
    ? (fx.obligations.find((o) => o.id === reviewed.obligationId) ?? null)
    : null;
  function openReview() {
    setReviewId(current?.id ?? null);
    setPanel("fx-review");
  }

  // Cuenta real: mientras Belo decide, se consulta el estado (nunca se reenvía).
  const pollId = !demo && current && IN_FLIGHT.includes(current.state) ? current.id : null;
  useEffect(() => {
    if (!pollId) return;
    const t = setInterval(() => {
      void fetch("/api/liquidity/fx", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "refresh", conversionId: pollId }),
      }).then(() => router.refresh());
    }, 5000);
    return () => clearInterval(t);
  }, [pollId, router]);

  async function call(url: string, payload: unknown, key: string, okText?: string, method = "POST") {
    setBusy(key);
    setNotice(null);
    try {
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({
          text: `${json.message ?? json.error ?? "No se pudo completar."} ${json.nextAction ?? ""}`.trim(),
          tone: "danger",
        });
      } else if (okText) {
        setNotice({ text: okText, tone: "ok" });
      }
      router.refresh();
      return res.ok;
    } finally {
      setBusy(null);
    }
  }

  // ---- Bloque FX -------------------------------------------------------------
  const exposure = fx.exposure;
  const next = fx.next;
  const coverage = current
    ? conversionStateLabel(current.state, demo)
    : next
      ? fxStatusLabel(next.evaluation.status)
      : { label: "Todo cubierto", tone: "ok" as const };
  const toConvert =
    current?.fromAmount && current.state === "QUOTED"
      ? formatMoney(current.fromAmount, current.fromCurrency)
      : next?.evaluation.estimatedFunding
        ? `≈ ${formatMoney(next.evaluation.estimatedFunding, next.fundingCurrency)}`
        : "—";
  const ref = next?.reference ?? null;
  const proposalOk =
    fx.proposal && fx.proposal.expiresAt && new Date(fx.proposal.expiresAt).getTime() > now;

  // ---- Bloque liquidez ---------------------------------------------------------
  const s = liquidity.surplus;
  const yieldInfo = liquidity.yieldInfo;
  const products = yieldInfo.status === "ok" ? yieldInfo.products : [];
  const movable = products.find((p) => p.canMove) ?? null;
  const invested = products.filter((p) => p.kind !== "balance").reduce((acc, p) => acc.plus(d(p.held)), d("0"));
  const balanceYield = products.find((p) => p.kind === "balance" && p.currency === rules.liquidity.currency) ?? null;
  const pendingMove = liquidity.pendingMove as Record<string, unknown> | null;
  const liquidityState = !s
    ? null
    : d(s.surplus).gt(0)
      ? { label: "Excedente disponible", tone: "ok" }
      : d(s.shortfall).gt(0)
        ? { label: "Compromisos por encima del saldo libre", tone: "warn" }
        : { label: "Sin excedente", tone: "neutral" };

  return (
    <div className="flex flex-col gap-10">
      <header>
        <h1 className="page-title">Liquidez</h1>
        <p className="page-lede mt-1">
          Cuánto necesitas, cuándo convertirlo y cuánto no necesitas hoy.
        </p>
      </header>

      {!canPay ? (
        <div className="notice" data-tone="warn" role="status">
          <p>Estás en modo lectura: ves todo, pero no puedes convertir. Reconecta con Belo y marca el permiso para operar.</p>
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

      {/* ---------------- COBERTURA FX ---------------- */}
      <section className="rise-in surface-raise p-5 sm:p-6" aria-labelledby="fx-title">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="fx-title" className="label-muted">Cobertura FX</h2>
            <p className="mt-1 text-sm text-muted-foreground">Tus obligaciones en moneda local, bajo control.</p>
          </div>
        </div>

        <p className="money mt-4 text-3xl font-semibold tracking-tight text-ink">
          {exposure.length === 0
            ? "Sin exposición"
            : exposure.map((e) => formatMoney(e.amount, e.currency)).join(" · ")}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {exposure.length === 0 ? "Tus facturas en moneda local están cubiertas." : "Exposición pendiente"}
        </p>

        <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-line pt-5 text-sm sm:grid-cols-4">
          <div className="col-span-2 sm:col-span-1">
            <dt className="label-muted">Próximo vencimiento</dt>
            <dd className="mt-1 text-ink">
              {next ? (
                <>
                  {formatDate(next.dueDate)}
                  <span className="block text-xs text-muted-foreground">
                    {inDays(next.evaluation.daysToDue)} · {next.description}
                  </span>
                </>
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div>
            <dt className="label-muted">Por convertir</dt>
            <dd className="money mt-1 font-semibold text-ink">{toConvert}</dd>
          </div>
          <div>
            <dt className="label-muted">Cotización actual</dt>
            <dd className="money mt-1 text-ink">
              {ref ? (
                <>
                  1 {next?.fundingCurrency} = {formatRate(ref.bid)} {next?.currency}
                  <span className="block text-xs text-muted-foreground">
                    {ref.source === "synthetic" ? "Valor sintético de la demo" : "Referencia pública de Belo"}
                  </span>
                </>
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div>
            <dt className="label-muted">Estado de cobertura</dt>
            <dd className="mt-1">
              <span className="status-pill" data-tone={coverage.tone}>{coverage.label}</span>
              {next && !proposalOk ? (
                <span className="mt-1 block text-xs text-muted-foreground">{next.evaluation.reasons[0]}</span>
              ) : null}
            </dd>
          </div>
        </dl>

        {proposalOk ? (
          <div className="mt-5 flex flex-col gap-3 rounded-[12px] bg-primary-tint px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm font-medium text-primary-ink">
              {fx.proposal!.priority
                ? "La factura vence pronto: hay una conversión lista para tu revisión."
                : "La cotización cumple tus condiciones."}
            </p>
            <button type="button" className="btn-primary shrink-0" onClick={openReview}>
              Revisar y aprobar conversión
            </button>
          </div>
        ) : current && IN_FLIGHT.includes(current.state) ? (
          <div className="mt-5 flex flex-col gap-3 rounded-[12px] border border-line px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-ink">{conversionStateLabel(current.state, demo).label}.</p>
            <button type="button" className="btn-secondary shrink-0" onClick={openReview}>
              Ver conversión
            </button>
          </div>
        ) : null}

        <nav aria-label="Detalles de cobertura" className="mt-5 flex flex-wrap gap-x-6 gap-y-2">
          <button type="button" className="link-quiet" onClick={() => setPanel("invoices")}>Facturas</button>
          <button type="button" className="link-quiet" onClick={() => setPanel("fx-rules")}>Reglas FX</button>
          <button type="button" className="link-quiet" onClick={() => setPanel("fx-how")}>Cómo funciona</button>
        </nav>
      </section>

      {/* ---------------- RENDIMIENTO DE CAJA ---------------- */}
      <section className="rise-in surface-raise p-5 sm:p-6" aria-labelledby="yield-title" style={{ animationDelay: "60ms" }}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="yield-title" className="label-muted">Rendimiento de caja</h2>
            <p className="mt-1 text-sm text-muted-foreground">Identifica el dinero que no necesitas hoy.</p>
          </div>
          {liquidityState ? (
            <span className="status-pill" data-tone={liquidityState.tone}>{liquidityState.label}</span>
          ) : null}
        </div>

        {s ? (
          <>
            <p className="money mt-4 text-3xl font-semibold tracking-tight text-ink">
              {formatMoney(s.surplus, s.currency)}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Excedente potencial en los próximos {liquidity.horizonDays} días
              {d(s.eligible).lt(d(s.surplus)) ? ` · elegible según tus reglas: ${formatMoney(s.eligible, s.currency)}` : ""}
            </p>

            <div className="mt-5">
              <LiquidityBar
                currency={s.currency}
                committed={s.committed}
                reserves={s.reserves}
                protectedAmount={s.protectedAmount}
                surplus={s.surplus}
              />
            </div>

            <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-line pt-5 text-sm sm:grid-cols-4">
              <div>
                <dt className="label-muted">Comprometido</dt>
                <dd className="money mt-1 font-semibold text-ink">{formatMoney(s.committed, s.currency)}</dd>
              </div>
              <div>
                <dt className="label-muted">Reservado y protegido</dt>
                <dd className="money mt-1 font-semibold text-ink">{formatMoney(d(s.reserves).plus(d(s.protectedAmount)).toFixed(2), s.currency)}</dd>
              </div>
              <div>
                <dt className="label-muted">Generando rendimiento</dt>
                <dd className="money mt-1 font-semibold text-ink">
                  {balanceYield
                    ? `Tu saldo, ${formatRate(balanceYield.rate, 2)} % anual`
                    : formatMoney(invested.toFixed(2), s.currency)}
                </dd>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <dt className="label-muted">Próxima necesidad</dt>
                <dd className="mt-1 text-ink">
                  {s.nextNeed ? (
                    <>
                      {formatDate(s.nextNeed.dueAt)}
                      <span className="block text-xs text-muted-foreground">
                        {s.nextNeed.label} · {formatMoney(s.nextNeed.amount, s.currency)}
                      </span>
                    </>
                  ) : (
                    "Sin pagos fechados en el horizonte"
                  )}
                </dd>
              </div>
            </dl>

            {liquidity.rescue.status === "insufficient_time" || liquidity.rescue.status === "unknown_terms" ? (
              <p className="notice mt-5" data-tone="warn" role="status">{liquidity.rescue.message}</p>
            ) : null}

            <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3">
              <button type="button" className="btn-secondary" onClick={() => setPanel("yield")}>
                Excedente potencialmente disponible
              </button>
              <button type="button" className="link-quiet" onClick={() => setPanel("liquidity-rules")}>Reglas de liquidez</button>
              <button type="button" className="link-quiet" onClick={() => setPanel("liquidity-how")}>Cómo funciona</button>
            </div>
          </>
        ) : (
          <p className="mt-4 text-sm text-ink">{liquidity.message}</p>
        )}
      </section>

      {demo ? (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-[14px] border border-dashed border-line px-4 py-3 text-sm">
          <span className="label-muted">Herramientas de la demo</span>
          <button
            type="button"
            className="link-quiet"
            disabled={busy !== null}
            onClick={() => void call("/api/demo/liquidity", { action: "income" }, "income", "Entró un cobro simulado de 6.000,00 USDT.")}
          >
            {busy === "income" ? "Simulando…" : "Simular cobro de 6.000 USDT"}
          </button>
          <button
            type="button"
            className="link-quiet"
            disabled={busy !== null}
            onClick={() => void call("/api/demo/reset", {}, "reset", "La demo volvió a su escenario inicial.")}
          >
            {busy === "reset" ? "Reiniciando…" : "Reiniciar demo"}
          </button>
        </div>
      ) : null}

      {/* ---------------- Paneles ---------------- */}
      <Sheet
        open={panel === "fx-review"}
        onClose={() => setPanel(null)}
        title="Conversión propuesta"
        description={demo ? "Cotización sintética de la demo" : "Cotización real de Belo"}
      >
        {reviewed && reviewedObligation ? (
          <FxReview
            conversion={reviewed}
            obligation={reviewedObligation}
            demo={demo}
            canPay={canPay}
            now={now}
            busy={busy}
            onAction={(payload, key, okText) => call("/api/liquidity/fx", payload, key, okText)}
            onDemoDecision={(decision) =>
              call(
                "/api/demo/liquidity",
                { action: "belo_decision", conversionId: reviewed.id, decision },
                `belo-${decision}`,
                decision === "approve" ? "Belo (simulado) aprobó la conversión." : "Belo (simulado) rechazó la conversión. No se movió dinero.",
              )
            }
          />
        ) : (
          <p className="text-sm text-muted-foreground">No hay ninguna conversión abierta.</p>
        )}
      </Sheet>

      <Sheet open={panel === "invoices"} onClose={() => setPanel(null)} title="Facturas en moneda local" description="Lo que debes pagar y cómo está cubierto.">
        <ObligationsPanel obligations={fx.obligations} demo={demo} busy={busy} call={call} />
      </Sheet>

      <Sheet open={panel === "fx-rules"} onClose={() => setPanel(null)} title="Reglas FX" description="Cuándo y cuánto convertir. Solo tú las cambias.">
        <FxRulesPanel rules={rules.fx} busy={busy} call={call} />
      </Sheet>

      <Sheet open={panel === "fx-how"} onClose={() => setPanel(null)} title="Cómo funciona la cobertura FX" description="Del vencimiento a la conversión.">
        <div className="flex flex-col gap-6">
          <StepDiagram
            highlight={3}
            steps={[
              { title: "Factura", text: "Registras lo que debes en moneda local." },
              { title: "Vencimiento", text: "El agente la vigila a medida que se acerca la fecha." },
              { title: "Cotización", text: "Consulta la cotización de Belo. No predice el mercado." },
              { title: "Regla FX", text: "El motor compara con tu tipo de cambio y tu spread máximo." },
              { title: "Aprobación", text: "Ves importe, comisión y vigencia exactos, y decides tú." },
              { title: "Conversión", text: "Belo ejecuta y pide su propia aprobación." },
            ]}
          />
          <p className="text-sm text-muted-foreground">
            Para pagar una factura en soles necesitas soles: la conversión es de USDT o USDC a la
            moneda local. Si la fecha límite llega sin alcanzar tu objetivo, se prioriza cubrir la
            factura y se te avisa; igual decides tú.
          </p>
        </div>
      </Sheet>

      <Sheet open={panel === "yield"} onClose={() => setPanel(null)} title="Excedente potencialmente disponible" description={demo ? "Producto y tasa ilustrativos de la demo" : "Información de Belo, de solo lectura"}>
        <YieldPanel
          data={data}
          movable={movable}
          pendingMove={pendingMove}
          busy={busy}
          call={call}
        />
      </Sheet>

      <Sheet open={panel === "liquidity-rules"} onClose={() => setPanel(null)} title="Reglas de liquidez" description="Lo que nunca se considera excedente. Solo tú las cambias.">
        <LiquidityRulesPanel rules={rules.liquidity} products={products} busy={busy} call={call} />
      </Sheet>

      <Sheet open={panel === "liquidity-how"} onClose={() => setPanel(null)} title="Cómo funciona la liquidez predictiva" description="Qué dinero cuenta como excedente.">
        <div className="flex flex-col gap-6">
          <StepDiagram
            highlight={3}
            steps={[
              { title: "Saldo", text: "Lo que tienes hoy en tu cuenta." },
              { title: "Compromisos próximos", text: `Nómina, facturas y pagos de los próximos ${liquidity.horizonDays} días.` },
              { title: "Reserva protegida", text: "Impuestos, operación, saldo mínimo y reserva de emergencia." },
              { title: "Excedente potencial", text: "Lo que queda. Nunca incluye dinero comprometido." },
              { title: "Rendimiento", text: "Solo con tu aprobación y en productos que elegiste." },
              { title: "Rescate anticipado", text: "Se pide con el plazo máximo del proveedor más tu margen." },
            ]}
          />
          {s ? (
            <dl className="divide-y divide-line border-y border-line">
              <Row label="Saldo">{formatMoney(s.balance, s.currency)}</Row>
              {liquidity.commitments.map((c) => (
                <Row key={c.label} label={c.label}>− {formatMoney(c.amount, s.currency)}</Row>
              ))}
              <Row label="Reservas">− {formatMoney(s.reserves, s.currency)}</Row>
              <Row label="Saldo protegido">− {formatMoney(s.protectedAmount, s.currency)}</Row>
              <Row label="Excedente potencial"><span className="money font-semibold">{formatMoney(s.surplus, s.currency)}</span></Row>
            </dl>
          ) : null}
          {demo ? <p className="text-xs text-muted-foreground">Datos sintéticos de demostración.</p> : null}
        </div>
      </Sheet>
    </div>
  );
}

function FxReview({
  conversion: c,
  obligation: o,
  demo,
  canPay,
  now,
  busy,
  onAction,
  onDemoDecision,
}: {
  conversion: ConversionView;
  obligation: ObligationView;
  demo: boolean;
  canPay: boolean;
  now: number;
  busy: string | null;
  onAction: (payload: unknown, key: string, okText?: string) => Promise<boolean>;
  onDemoDecision: (decision: "approve" | "reject") => Promise<boolean>;
}) {
  const state = conversionStateLabel(c.state, demo);
  const expired = c.expiresAt ? new Date(c.expiresAt).getTime() <= now : true;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <span className="status-pill" data-tone={state.tone}>{state.label}</span>
        <p className="mt-3 text-base leading-snug text-ink">{c.reasons[0] ?? o.evaluation.reasons[0]}</p>
      </div>
      <dl className="divide-y divide-line border-y border-line">
        <Row label="Obligación">
          {o.description}
          <span className="block text-xs text-muted-foreground">{o.counterparty ?? ""} · vence {formatDate(o.dueDate)}</span>
        </Row>
        <Row label="Moneda">{o.currency}</Row>
        <Row label="Importe"><span className="money font-semibold">{formatMoney(c.toAmount, c.toCurrency)}</span></Row>
        <Row label="Conversión">{c.fromCurrency} → {c.toCurrency}</Row>
        <Row label="Tipo de cambio">
          {c.effectiveRate ? `1 ${c.fromCurrency} = ${formatRate(c.effectiveRate)} ${c.toCurrency}` : "—"}
          <span className="block text-xs text-muted-foreground">Efectivo, comisión incluida{demo ? " · sintético" : " · cotización de Belo"}</span>
        </Row>
        <Row label="Comisión">{c.feeAmount ? formatMoney(c.feeAmount, c.feeCurrency ?? c.fromCurrency) : "—"}</Row>
        <Row label="Se debita"><span className="money font-semibold">{c.fromAmount ? formatMoney(c.fromAmount, c.fromCurrency) : "—"}</span></Row>
        <Row label="Vigencia">{c.state === "QUOTED" ? minutesLeft(c.expiresAt, now) : "—"}</Row>
        <Row label="Estado">{state.label}</Row>
      </dl>

      {c.state === "QUOTED" && !expired ? (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            className="btn-primary h-12"
            disabled={busy !== null || !canPay || !c.quoteHash}
            aria-busy={busy === "fx-approve"}
            onClick={() =>
              void onAction(
                { action: "approve", conversionId: c.id, quoteHash: c.quoteHash },
                "fx-approve",
                demo ? "Conversión enviada a la simulación de Belo. Falta la aprobación simulada." : "Conversión enviada. Belo te pedirá aprobarla en su app.",
              )
            }
          >
            {busy === "fx-approve" ? "Enviando…" : `Aprobar conversión · debitar ${c.fromAmount ? formatMoney(c.fromAmount, c.fromCurrency) : ""}`}
          </button>
          <button
            type="button"
            className="link-quiet w-fit"
            disabled={busy !== null}
            onClick={() => void onAction({ action: "reject", conversionId: c.id }, "fx-reject", "Rechazaste la conversión. No se movió dinero.")}
          >
            Rechazar
          </button>
          <p className="text-xs text-muted-foreground">
            La aprobación vale solo para esta cotización. Si vence o cambia, se pide una nueva.
          </p>
        </div>
      ) : null}

      {c.state === "QUOTED" && expired ? (
        <p className="notice" data-tone="warn">La cotización venció. No se movió dinero. Pide una nueva desde Facturas.</p>
      ) : null}

      {c.state === "USER_APPROVED" ? (
        <button
          type="button"
          className="btn-primary"
          disabled={busy !== null || !canPay}
          onClick={() => void onAction({ action: "confirm", conversionId: c.id }, "fx-confirm", "Conversión enviada a Belo.")}
        >
          Enviar a Belo
        </button>
      ) : null}

      {demo && (c.state === "AWAITING_BELO_APPROVAL" || c.state === "PENDING") ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary" disabled={busy !== null} onClick={() => void onDemoDecision("approve")}>
            Simular aprobación en Belo
          </button>
          <button type="button" className="link-quiet" disabled={busy !== null} onClick={() => void onDemoDecision("reject")}>
            Simular rechazo
          </button>
        </div>
      ) : null}
      {!demo && (c.state === "AWAITING_BELO_APPROVAL" || c.state === "PENDING") ? (
        <p className="text-sm text-muted-foreground">Aprueba esta conversión en la app de Belo. El estado se actualiza solo.</p>
      ) : null}
      {c.state === "UNKNOWN" ? (
        <p className="notice" data-tone="warn">Belo no respondió con claridad. No se reintenta: se consulta el estado real antes de hacer nada.</p>
      ) : null}
      {c.state === "SUCCESS" ? <p className="notice" data-tone="ok">Convertida. La factura quedó cubierta.</p> : null}
    </div>
  );
}

function YieldPanel({
  data,
  movable,
  pendingMove,
  busy,
  call,
}: {
  data: LiquidityPage;
  movable: YieldProduct | null;
  pendingMove: Record<string, unknown> | null;
  busy: string | null;
  call: (url: string, payload: unknown, key: string, okText?: string) => Promise<boolean>;
}) {
  const { liquidity, demo } = data;
  const s = liquidity.surplus;
  const info = liquidity.yieldInfo;
  if (info.status !== "ok") return <p className="notice" data-tone="warn">{info.message}</p>;
  if (!s) return <p className="text-sm text-ink">{liquidity.message}</p>;
  const product = movable ?? info.products[0] ?? null;
  const pending = pendingMove;
  const pendingTerms = (pending?.terms ?? {}) as Record<string, unknown>;

  return (
    <div className="flex flex-col gap-6">
      <dl className="divide-y divide-line border-y border-line">
        <Row label="Capital"><span className="money font-semibold">{formatMoney(s.eligible, s.currency)}</span></Row>
        <Row label="Moneda">{s.currency}</Row>
        <Row label="Producto">{product ? product.name : "No hay productos de rendimiento disponibles"}</Row>
        <Row label="Rendimiento">
          {product?.rate ? `${formatRate(product.rate, 2)} % anual` : "No informado"}
          <span className="block text-xs text-muted-foreground">
            {product?.rateSource === "synthetic" ? "Valor sintético, no es una tasa de Belo" : "Variable, informada por Belo. No está garantizada."}
          </span>
        </Row>
        <Row label="Actualización">{product ? formatWhen(product.updatedAt) : "—"}</Row>
        <Row label="Riesgo">{product?.risk ?? "—"}</Row>
        <Row label="Disponibilidad">{product?.availability ?? "—"}</Row>
      </dl>

      {!movable ? (
        <p className="notice" data-tone="warn">
          Belo no permite que Reparto mueva dinero a productos de rendimiento: solo consulta tasas y bóvedas.
          Si decides hacerlo, muévelo desde la app de Belo.
        </p>
      ) : null}

      {info.products.length > 1 ? (
        <ul className="divide-y divide-line text-sm">
          {info.products.map((p) => (
            <li key={p.id} className="flex justify-between gap-3 py-2">
              <span>{p.name}</span>
              <span className="money shrink-0">{formatMoney(p.held, p.currency)}{p.rate ? ` · ${formatRate(p.rate, 2)} %` : ""}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {movable && !pending ? (
        <button
          type="button"
          className="btn-primary"
          disabled={busy !== null || d(s.eligible).lte(0)}
          onClick={() => void call("/api/liquidity/yield", { action: "propose_allocation" }, "yield-propose")}
        >
          Revisar propuesta de liquidez
        </button>
      ) : null}
      {movable && d(s.eligible).lte(0) && !pending ? (
        <p className="text-sm text-muted-foreground">No hay excedente: todo tu saldo está comprometido o protegido.</p>
      ) : null}

      {pending && String(pending.state) === "PROPOSED" ? (
        <section className="flex flex-col gap-3 rounded-[12px] bg-primary-tint px-4 py-4">
          <p className="text-sm font-medium text-primary-ink">
            {String(pending.direction) === "redeem"
              ? `Rescatar ${formatMoney(String(pendingTerms.amount), String(pendingTerms.currency))}. Disponible no antes del ${when(String(pendingTerms.availableNoEarlierThan))}.`
              : `Destinar ${formatMoney(String(pendingTerms.amount), String(pendingTerms.currency))} a ${String(pendingTerms.productName)}.`}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-primary"
              disabled={busy !== null}
              onClick={() =>
                void call(
                  "/api/liquidity/yield",
                  { action: "approve", moveId: String(pending.id), termsHash: String(pending.terms_hash) },
                  "yield-approve",
                  String(pending.direction) === "redeem" ? "Rescate simulado en proceso." : "Fondos simulados destinados a rendimiento.",
                )
              }
            >
              Aprobar
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={busy !== null}
              onClick={() => void call("/api/liquidity/yield", { action: "reject", moveId: String(pending.id) }, "yield-reject")}
            >
              Rechazar
            </button>
          </div>
          <p className="text-xs text-primary-ink/80">Se vuelve a calcular todo antes de mover el dinero. La propuesta vence en 15 min.</p>
        </section>
      ) : null}

      {pending && String(pending.state) === "PROCESSING" ? (
        <section className="flex flex-col gap-2 rounded-[12px] border border-line px-4 py-4 text-sm">
          <p className="text-ink">{yieldMoveLabel(String(pending.direction), String(pending.state))}.</p>
          <p className="text-muted-foreground">
            Disponible no antes del {when(String(pending.available_at))}. No se garantiza una hora exacta.
          </p>
          {demo ? (
            <button
              type="button"
              className="link-quiet w-fit"
              disabled={busy !== null}
              onClick={() => void call("/api/demo/liquidity", { action: "settle_redemption", moveId: String(pending.id) }, "settle", "El rescate simulado terminó.")}
            >
              Simular fin del plazo
            </button>
          ) : null}
        </section>
      ) : null}

      {movable && d(movable.held).gt(0) && !pending ? (
        <div className="flex flex-col gap-2 border-t border-line pt-5">
          <p className="text-sm text-ink">
            Tienes {formatMoney(movable.held, movable.currency)} en {movable.name}.
          </p>
          {liquidity.rescue.status !== "none" ? (
            <p className="text-sm text-muted-foreground">{liquidity.rescue.message}</p>
          ) : null}
          <button
            type="button"
            className="btn-secondary w-fit"
            disabled={busy !== null}
            onClick={() => void call("/api/liquidity/yield", { action: "propose_redemption" }, "yield-redeem")}
          >
            Preparar rescate
          </button>
        </div>
      ) : null}

      {liquidity.moves.length > 0 ? (
        <section>
          <p className="section-title">Historial</p>
          <ul className="mt-2 divide-y divide-line text-sm">
            {liquidity.moves.slice(0, 6).map((m) => (
              <li key={String(m.id)} className="flex justify-between gap-3 py-2">
                <span>{yieldMoveLabel(String(m.direction), String(m.state))}</span>
                <span className="money shrink-0">{formatMoney(d(String(m.amount)).toFixed(2), String(m.currency))}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {demo ? <p className="text-xs text-muted-foreground">Todo en este panel es simulado.</p> : null}
    </div>
  );
}
