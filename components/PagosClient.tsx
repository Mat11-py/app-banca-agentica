"use client";

import { useEffect, useState } from "react";
import { CircleCheck, CircleExclamationPoint, Info } from "lucide-react";
import {
  paymentStateLabel,
  paymentStateTone,
  ruleDecisionLabel,
  ruleDecisionTone,
} from "@/lib/engine/payment-labels";
import { add, formatMoney } from "@/lib/money";

type Tone = "info" | "ok" | "warn" | "danger";
type Busy = null | "save" | "prepare" | "approve" | "exception";

const FIELDS = [
  { key: "name", label: "Nombre", required: true, hint: null },
  { key: "country", label: "País", required: false, hint: "Opcional" },
  {
    key: "agreedAmount",
    label: "Monto pactado",
    required: true,
    hint: "Por persona y por corrida",
  },
  { key: "currency", label: "Moneda", required: true, hint: null },
  { key: "addressType", label: "Canal", required: true, hint: null },
  {
    key: "address",
    label: "Dirección o belotag",
    required: true,
    hint: "Como figura en Belo",
  },
] as const;

type Collaborator = {
  id: string;
  name: string;
  country: string | null;
  agreed_amount: string | number;
  currency: string;
  address_type: string;
  address: string;
  active: boolean;
};

type PaymentRow = {
  id: string;
  state: string;
  amount: string | number;
  currency: string;
  address: string;
  address_type: string;
  rule_decision?: string | null;
  rule_reasons?: string[];
  preview?: {
    id?: string;
    fee?: { amount?: string; currency?: string };
    expiresAt?: string;
    debits?: Array<{ currency?: string; amount?: string }>;
  } | null;
  quote_expires_at?: string | null;
  collaboratorName?: string;
  collaboratorCountry?: string | null;
  belo_status?: string | null;
  explanation?: string | null;
};

function previewFee(p: PaymentRow): string | null {
  const fee = p.preview?.fee;
  if (!fee?.amount) return null;
  return formatMoney(String(fee.amount), fee.currency || p.currency);
}

function previewDebits(p: PaymentRow): string | null {
  const debits = p.preview?.debits;
  if (!debits?.length) return null;
  return debits
    .map((d) =>
      formatMoney(String(d.amount ?? "0"), String(d.currency ?? p.currency)),
    )
    .join(" + ");
}

function quoteLeft(p: PaymentRow): string | null {
  const raw = p.quote_expires_at || p.preview?.expiresAt;
  if (!raw) return null;
  const ms = new Date(raw).getTime() - Date.now();
  if (ms <= 0) return "vencida";
  const sec = Math.ceil(ms / 1000);
  if (sec < 60) return `${sec}s`;
  return `${Math.ceil(sec / 60)} min`;
}

export function PagosClient({
  initialCollaborators,
}: {
  initialCollaborators: Collaborator[];
}) {
  const [collaborators, setCollaborators] = useState(initialCollaborators);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [busyAction, setBusyAction] = useState<Busy>(null);
  const busy = busyAction !== null;
  const setBusy = (on: boolean, action: Exclude<Busy, null> = "save") =>
    setBusyAction(on ? action : null);
  const [notice, setNotice] = useState<{ text: string; tone: Tone } | null>(
    null,
  );
  const setMessage = (text: string | null, tone: Tone = "info") =>
    setNotice(text ? { text, tone } : null);
  const [form, setForm] = useState({
    name: "",
    country: "",
    agreedAmount: "1.00",
    currency: "USDT",
    addressType: "BELOTAG",
    address: "",
  });

  async function addCollaborator(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true, "save");
    setMessage(null);
    try {
      const res = await fetch("/api/collaborators", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo guardar");
      setCollaborators((prev) => [...prev, data.collaborator]);
      setForm((f) => ({ ...f, name: "", address: "" }));
      setMessage(`${data.collaborator?.name ?? "Colaborador"} quedó en el equipo.`, "ok");
    } catch (err) {
      setMessage(
        err instanceof Error ? err.message : "No se pudo guardar.",
        "danger",
      );
    } finally {
      setBusy(false);
    }
  }

  async function prepare() {
    setBusy(true, "prepare");
    setMessage(null);
    try {
      const res = await fetch("/api/payroll/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo preparar");
      setPayments(data.payments ?? []);
      setMessage(
        data.rulesSource === "default"
          ? "Corrida armada con reglas por defecto."
          : "Corrida armada con tus reglas activas.",
      );
    } catch (err) {
      setMessage(
        err instanceof Error ? err.message : "No se pudo preparar.",
        "danger",
      );
    } finally {
      setBusy(false);
    }
  }

  async function approveAllow() {
    const toApprove = payments
      .filter((p) => p.state === "QUOTED" && p.rule_decision === "ALLOW")
      .map((p) => ({
        id: p.id,
        previewId: String(p.preview?.id ?? ""),
      }))
      .filter((p) => p.previewId);

    if (!toApprove.length) {
      setMessage("No hay pagos listos para aprobar.", "warn");
      return;
    }

    setBusy(true, "approve");
    setMessage(null);
    try {
      const res = await fetch("/api/payroll/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payments: toApprove }),
      });
      const data = await res.json();
      const results = (data.results ?? []) as Array<{
        ok: boolean;
        moneyMoved?: boolean;
        message?: string;
        nextAction?: string;
        payment?: PaymentRow;
      }>;
      const ok = results.filter((r) => r.ok).length;
      const fail = results.length - ok;
      const failMsg = results
        .filter((r) => !r.ok)
        .map(
          (r) =>
            `${r.moneyMoved ? "Puede haberse movido dinero" : "No se movió dinero"}. ${r.message ?? ""} ${r.nextAction ?? ""}`,
        )
        .join(" · ");
      setMessage(
        `Enviados a Belo: ${ok}. Fallidos: ${fail}.${failMsg ? ` ${failMsg}` : " Revisa la app de Belo para aprobar."}`,
        fail > 0 ? "warn" : "ok",
      );
      setPayments((prev) =>
        prev.map((p) => {
          const hit = results.find((r) => r.payment && r.payment.id === p.id);
          return hit?.payment ? { ...p, ...hit.payment } : p;
        }),
      );
    } catch (err) {
      setMessage(
        err instanceof Error
          ? `No sabemos si se movió dinero: revisá el estado en Movimientos antes de reintentar. ${err.message}`
          : "No sabemos si se movió dinero: revisá el estado en Movimientos antes de reintentar.",
        "danger",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleException(
    paymentId: string,
    action: "approve" | "reject" | "pay_agreed",
    agreedAmount?: string,
  ) {
    setBusy(true, "exception");
    try {
      const res = await fetch("/api/payroll/exception", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentId, action, agreedAmount }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo resolver");
      if (data.payment) {
        setPayments((prev) =>
          prev.map((p) =>
            p.id === paymentId ? { ...p, ...data.payment } : p,
          ),
        );
      } else {
        await prepare();
      }
    } catch (err) {
      setMessage(
        err instanceof Error ? err.message : "No se pudo resolver.",
        "danger",
      );
    } finally {
      setBusy(false);
    }
  }

  const quotedAllow = payments.filter(
    (p) => p.state === "QUOTED" && p.rule_decision === "ALLOW",
  );

  const pendingIds = payments
    .filter((p) =>
      ["SUBMITTED", "AWAITING_BELO_APPROVAL", "PENDING", "UNKNOWN"].includes(
        p.state,
      ),
    )
    .map((p) => p.id)
    .join(",");

  useEffect(() => {
    if (!pendingIds) return;
    const ids = pendingIds.split(",");
    const timer = setInterval(() => {
      void (async () => {
        const updates = await Promise.all(
          ids.map(async (id) => {
            const res = await fetch(`/api/payments/${id}/status`);
            if (!res.ok) return null;
            const data = await res.json();
            return data.payment as PaymentRow | null;
          }),
        );
        setPayments((prev) =>
          prev.map((p) => {
            const u = updates.find((x) => x && x.id === p.id);
            return u ? { ...p, ...u } : p;
          }),
        );
      })();
    }, 4000);
    return () => clearInterval(timer);
  }, [pendingIds]);

  const countries = new Set(
    collaborators.map((c) => c.country).filter(Boolean),
  );
  const totalByCurrency = collaborators.reduce<Record<string, string>>(
    (acc, c) => {
      const cur = c.currency;
      acc[cur] = add(acc[cur] ?? "0.00", String(c.agreed_amount));
      return acc;
    },
    {},
  );

  return (
    <div className="page-stack">
      <header className="page-header">
        <h1 className="page-title">Pagos al equipo</h1>
        <p className="page-lede">
          Prepara la corrida, revisa si cumple tus reglas y aprueba antes de
          enviar a Belo.
        </p>
      </header>

      {notice ? (
        <div
          role={notice.tone === "danger" ? "alert" : "status"}
          className="notice"
          data-tone={notice.tone === "info" ? undefined : notice.tone}
        >
          {notice.tone === "ok" ? (
            <CircleCheck aria-hidden />
          ) : notice.tone === "info" ? (
            <Info aria-hidden />
          ) : (
            <CircleExclamationPoint aria-hidden />
          )}
          <p>{notice.text}</p>
        </div>
      ) : null}

      <dl className="stat-grid grid-cols-2 sm:grid-cols-[1fr_1fr_2fr]">
        <div>
          <dt className="label-muted">Personas</dt>
          <dd className="stat-value mt-1.5 text-2xl">{collaborators.length}</dd>
        </div>
        <div>
          <dt className="label-muted">Países</dt>
          <dd className="stat-value mt-1.5 text-2xl">{countries.size}</dd>
        </div>
        <div className="col-span-2 sm:col-span-1">
          <dt className="label-muted">Total pactado por corrida</dt>
          <dd className="stat-value mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-2xl">
            {Object.keys(totalByCurrency).length === 0
              ? "—"
              : Object.entries(totalByCurrency).map(([cur, amt]) => (
                  <span key={cur} className="whitespace-nowrap">
                    {formatMoney(amt, cur)}
                  </span>
                ))}
          </dd>
        </div>
      </dl>

      {payments.length > 0 ? (
        <section
          aria-labelledby="corrida-title"
          className="surface-raise p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="corrida-title" className="section-title">
                Corrida
              </h2>
              <p className="mt-0.5 text-sm text-muted-foreground">
                Revisa cada pago. Solo se envían los que cumplen tus reglas.
              </p>
            </div>
            {quotedAllow.length > 0 ? (
              <button
                type="button"
                onClick={approveAllow}
                disabled={busy}
                aria-busy={busyAction === "approve"}
                className="btn-primary"
              >
                {busyAction === "approve"
                  ? "Enviando a Belo…"
                  : `Aprobar ${quotedAllow.length} y enviar a Belo`}
              </button>
            ) : null}
          </div>
          <ul className="mt-5 flex flex-col gap-3">
            {payments.map((p) => {
              const fee = previewFee(p);
              const debits = previewDebits(p);
              const left = quoteLeft(p);
              return (
                <li
                  key={p.id}
                  className="rounded-[12px] border border-line px-4 py-3.5 text-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                    <strong className="font-medium">
                      {p.collaboratorName ?? p.address}
                    </strong>
                    <span className="flex items-center gap-2.5">
                      <span
                        className="status-pill"
                        data-tone={paymentStateTone(p.state)}
                      >
                        {paymentStateLabel(p.state)}
                      </span>
                      <span className="money font-semibold">
                        {formatMoney(String(p.amount), p.currency)}
                      </span>
                    </span>
                  </div>
                  <p className="mt-2 flex items-center gap-2 text-muted-foreground">
                    ¿Cumple tus reglas?
                    <span
                      className="status-pill"
                      data-tone={ruleDecisionTone(p.rule_decision)}
                    >
                      {ruleDecisionLabel(p.rule_decision)}
                    </span>
                  </p>
                  {Array.isArray(p.rule_reasons) && p.rule_reasons.length > 0 ? (
                    <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-muted-foreground">
                      {p.rule_reasons.map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                    </ul>
                  ) : null}
                  {p.state === "QUOTED" ? (
                    <dl className="mt-3 grid gap-x-4 gap-y-2 rounded-[10px] bg-primary-tint px-3 py-2.5 text-xs text-primary-ink sm:grid-cols-3">
                      <div>
                        <dt className="opacity-80">Comisión</dt>
                        <dd className="money font-medium">{fee ?? "—"}</dd>
                      </div>
                      <div>
                        <dt className="opacity-80">Se debita</dt>
                        <dd className="money font-medium">{debits ?? "—"}</dd>
                      </div>
                      <div>
                        <dt className="opacity-80">Cotización vence en</dt>
                        <dd className="money font-medium">{left ?? "—"}</dd>
                      </div>
                    </dl>
                  ) : null}
                  {p.state === "NEEDS_EXCEPTION" ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        className="btn-secondary btn-sm"
                        onClick={() =>
                          handleException(p.id, "pay_agreed", String(p.amount))
                        }
                      >
                        Pagar solo lo pactado
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="btn-quiet-warn btn-sm"
                        onClick={() => handleException(p.id, "approve")}
                      >
                        Aprobar excepción
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="btn-quiet-danger btn-sm"
                        onClick={() => handleException(p.id, "reject")}
                      >
                        Rechazar
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="equipo-title" className="surface p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="equipo-title" className="section-title">
            Equipo
            <span className="ml-2 text-sm font-normal text-muted-foreground">
              {collaborators.length}
            </span>
          </h2>
          <button
            type="button"
            onClick={prepare}
            disabled={busy || collaborators.length === 0}
            aria-busy={busyAction === "prepare"}
            className="btn-primary"
          >
            {busyAction === "prepare" ? "Preparando…" : "Preparar corrida"}
          </button>
        </div>
        {collaborators.length === 0 ? (
          <p className="mt-4 rounded-[12px] border border-dashed border-line px-4 py-6 text-center text-sm text-muted-foreground">
            Todavía no hay nadie en el equipo. Agregá a tu primer colaborador
            abajo con su monto pactado y su belotag.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-line text-sm">
            {collaborators.map((c) => (
              <li
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3"
              >
                <span className="min-w-0">
                  <span className="font-medium">{c.name}</span>
                  {c.country ? (
                    <span className="text-muted-foreground"> · {c.country}</span>
                  ) : null}
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                    {c.address_type} · {c.address}
                  </span>
                </span>
                <span className="money font-semibold">
                  {formatMoney(String(c.agreed_amount), c.currency)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        aria-labelledby="alta-title"
        className="surface p-5 sm:p-6"
      >
        <h2 id="alta-title" className="section-title">
          Agregar colaborador
        </h2>
        <form
          onSubmit={addCollaborator}
          className="mt-4 grid gap-4 sm:grid-cols-2"
        >
          {FIELDS.map(({ key, label, required, hint }) => (
            <label key={key} className="field">
              <span className="font-medium">{label}</span>
              <input
                className="field-input"
                value={form[key]}
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                required={required}
                inputMode={key === "agreedAmount" ? "decimal" : undefined}
                list={
                  key === "currency"
                    ? "pagos-currencies"
                    : key === "addressType"
                      ? "pagos-channels"
                      : undefined
                }
                autoComplete="off"
              />
              {hint ? <span className="field-hint">{hint}</span> : null}
            </label>
          ))}
          <datalist id="pagos-currencies">
            <option value="USDT" />
            <option value="USDC" />
            <option value="ARS" />
          </datalist>
          <datalist id="pagos-channels">
            <option value="BELOTAG" />
            <option value="CVU" />
            <option value="CBU" />
            <option value="ALIAS" />
          </datalist>
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={busy}
              aria-busy={busyAction === "save"}
              className="btn-primary"
            >
              {busyAction === "save" ? "Guardando…" : "Guardar colaborador"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
