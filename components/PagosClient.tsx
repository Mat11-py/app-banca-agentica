"use client";

import { useEffect, useState } from "react";
import {
  paymentStateLabel,
  ruleDecisionLabel,
} from "@/lib/engine/payment-labels";
import { add, formatMoney } from "@/lib/money";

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
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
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
    setBusy(true);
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
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  async function prepare() {
    setBusy(true);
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
      setMessage(err instanceof Error ? err.message : "Error");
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
      setMessage("No hay pagos listos para aprobar.");
      return;
    }

    setBusy(true);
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
        `Enviados a Belo: ${ok}. Fallidos: ${fail}.${failMsg ? ` ${failMsg}` : " Revisá la app de Belo para aprobar."}`,
      );
      setPayments((prev) =>
        prev.map((p) => {
          const hit = results.find((r) => r.payment && r.payment.id === p.id);
          return hit?.payment ? { ...p, ...hit.payment } : p;
        }),
      );
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  async function handleException(
    paymentId: string,
    action: "approve" | "reject" | "pay_agreed",
    agreedAmount?: string,
  ) {
    setBusy(true);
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
      setMessage(err instanceof Error ? err.message : "Error");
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
          Prepará la corrida, revisá si cumple tus reglas y aprobá antes de
          enviar a Belo.
        </p>
      </header>

      {message ? (
        <p
          role="status"
          className="rounded-[14px] border border-primary-line bg-primary-tint px-4 py-3 text-sm text-primary-ink"
        >
          {message}
        </p>
      ) : null}

      <section className="grid gap-3 sm:grid-cols-3">
        <div className="surface px-4 py-4">
          <p className="text-xs font-medium uppercase tracking-[0.04em] text-muted-foreground">
            Personas
          </p>
          <p className="mt-2 font-display text-2xl font-semibold tracking-tight">
            {collaborators.length}
          </p>
        </div>
        <div className="surface px-4 py-4">
          <p className="text-xs font-medium uppercase tracking-[0.04em] text-muted-foreground">
            Países
          </p>
          <p className="mt-2 font-display text-2xl font-semibold tracking-tight">
            {countries.size}
          </p>
        </div>
        <div className="surface px-4 py-4 sm:col-span-1">
          <p className="text-xs font-medium uppercase tracking-[0.04em] text-muted-foreground">
            Total pactado
          </p>
          <p className="money mt-2 font-display text-lg font-semibold tracking-tight">
            {Object.entries(totalByCurrency)
              .map(([cur, amt]) => formatMoney(amt, cur))
              .join(" · ") || "—"}
          </p>
        </div>
      </section>

      <section className="surface-raise p-5 sm:p-6">
        <h2 className="font-display text-lg font-semibold tracking-tight">
          Alta de colaborador
        </h2>
        <form
          onSubmit={addCollaborator}
          className="mt-5 grid gap-4 sm:grid-cols-2"
        >
          {(
            [
              ["name", "Nombre", true],
              ["country", "País", false],
              ["agreedAmount", "Monto pactado", true],
              ["currency", "Moneda", true],
              ["addressType", "Canal", true],
              ["address", "Dirección / belotag", true],
            ] as const
          ).map(([key, label, required]) => (
            <label key={key} className="field">
              {label}
              <input
                className="field-input"
                value={form[key]}
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                required={required}
              />
            </label>
          ))}
          <button
            type="submit"
            disabled={busy}
            className="btn-primary sm:col-span-2"
          >
            Guardar colaborador
          </button>
        </form>
      </section>

      <section className="surface p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold tracking-tight">
            Equipo
            <span className="ml-2 text-sm font-normal text-muted-foreground">
              {collaborators.length}
            </span>
          </h2>
          <button
            type="button"
            onClick={prepare}
            disabled={busy || collaborators.length === 0}
            className="btn-primary"
          >
            Preparar corrida
          </button>
        </div>
        <ul className="mt-4 divide-y divide-line text-sm">
          {collaborators.map((c) => (
            <li
              key={c.id}
              className="flex flex-wrap items-baseline justify-between gap-2 py-3"
            >
              <span>
                <span className="font-medium">{c.name}</span>
                {c.country ? (
                  <span className="text-muted-foreground"> · {c.country}</span>
                ) : null}
                <span className="text-muted-foreground">
                  {" "}
                  · {c.address_type} {c.address}
                </span>
              </span>
              <span className="money font-medium">
                {formatMoney(String(c.agreed_amount), c.currency)}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {payments.length > 0 ? (
        <section className="surface-raise p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-lg font-semibold tracking-tight">
              Corrida
            </h2>
            {quotedAllow.length > 0 ? (
              <button
                type="button"
                onClick={approveAllow}
                disabled={busy}
                className="inline-flex h-11 items-center rounded-[12px] bg-ok px-4 text-sm font-medium text-white disabled:opacity-50"
              >
                Aprobar {quotedAllow.length} y enviar a Belo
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
                  className="rounded-[14px] border border-line px-4 py-3.5 text-sm"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <strong className="font-medium">
                      {p.collaboratorName ?? p.address}
                    </strong>
                    <span className="money">
                      {formatMoney(String(p.amount), p.currency)}
                      <span className="ml-2 text-muted-foreground">
                        {paymentStateLabel(p.state)}
                      </span>
                    </span>
                  </div>
                  <p className="mt-1.5 text-muted-foreground">
                    ¿Cumple tus reglas?{" "}
                    <span className="text-ink">
                      {ruleDecisionLabel(p.rule_decision)}
                    </span>
                  </p>
                  {Array.isArray(p.rule_reasons) && p.rule_reasons.length > 0 ? (
                    <ul className="mt-1 list-disc pl-4 text-muted-foreground">
                      {p.rule_reasons.map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                    </ul>
                  ) : null}
                  {p.state === "QUOTED" ? (
                    <div className="mt-3 grid gap-1 rounded-[12px] bg-primary-tint/70 px-3 py-2.5 text-xs text-primary-ink sm:grid-cols-3">
                      <p>Comisión: {fee ?? "—"}</p>
                      <p>Se debita: {debits ?? "—"}</p>
                      <p>Cotización: {left ?? "—"}</p>
                    </div>
                  ) : null}
                  {p.state === "NEEDS_EXCEPTION" ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="btn-secondary h-9 px-3 text-xs"
                        onClick={() =>
                          handleException(p.id, "pay_agreed", String(p.amount))
                        }
                      >
                        Pagar solo lo pactado
                      </button>
                      <button
                        type="button"
                        className="h-9 rounded-[10px] bg-warn-soft px-3 text-xs font-medium text-warn-ink"
                        onClick={() => handleException(p.id, "approve")}
                      >
                        Aprobar excepción
                      </button>
                      <button
                        type="button"
                        className="h-9 rounded-[10px] border border-danger/30 px-3 text-xs text-danger"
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
    </div>
  );
}
