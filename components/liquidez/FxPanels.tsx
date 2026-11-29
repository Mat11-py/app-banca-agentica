"use client";

import { useState } from "react";
import { FUNDING_CURRENCIES, LOCAL_CODES, LOCAL_CURRENCIES } from "@/lib/liquidity/currencies";
import { conversionStateLabel, formatDate, fxStatusLabel, inDays } from "@/lib/liquidity/labels";
import type { FxRule, FxRules } from "@/lib/liquidity/rules";
import type { ObligationView } from "@/lib/liquidity/service";
import { formatMoney } from "@/lib/money";

type Call = (url: string, payload: unknown, key: string, okText?: string, method?: string) => Promise<boolean>;

const ACTIVE = ["QUOTED", "USER_APPROVED", "CONFIRMING", "SUBMITTED", "AWAITING_BELO_APPROVAL", "PENDING", "UNKNOWN"];

export function ObligationsPanel({
  obligations,
  demo,
  busy,
  call,
}: {
  obligations: ObligationView[];
  demo: boolean;
  busy: string | null;
  call: Call;
}) {
  const [form, setForm] = useState({ description: "", counterparty: "", currency: "PEN", amount: "", dueDate: "" });

  function cancel(id: string) {
    return call("/api/liquidity/obligations", { id }, `cancel-${id}`, "Factura anulada.", "PATCH");
  }

  const visible = obligations.filter((o) => o.status !== "cancelled");
  return (
    <div className="flex flex-col gap-7">
      {visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">No registraste facturas en moneda local.</p>
      ) : (
        <ul className="divide-y divide-line">
          {visible.map((o) => {
            const st = o.conversion && ACTIVE.includes(o.conversion.state)
              ? conversionStateLabel(o.conversion.state, demo)
              : fxStatusLabel(o.evaluation.status);
            const canQuote =
              o.status === "open" &&
              ["ready", "priority"].includes(o.evaluation.status) &&
              !(o.conversion && ACTIVE.includes(o.conversion.state));
            return (
              <li key={o.id} className="py-3.5 text-sm">
                <div className="flex items-start justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block font-medium text-ink">{o.description}</span>
                    <span className="block text-xs text-muted-foreground">
                      {o.counterparty ? `${o.counterparty} · ` : ""}vence {formatDate(o.dueDate)} ({inDays(o.evaluation.daysToDue)})
                    </span>
                  </span>
                  <span className="money shrink-0 font-semibold">{formatMoney(o.amount, o.currency)}</span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                  <span className="status-pill" data-tone={st.tone}>{st.label}</span>
                  {o.status === "open" ? (
                    <span className="text-xs text-muted-foreground">{o.evaluation.reasons[0]}</span>
                  ) : null}
                </div>
                {o.status === "open" ? (
                  <div className="mt-2 flex flex-wrap gap-x-5">
                    {canQuote ? (
                      <button
                        type="button"
                        className="link-quiet"
                        disabled={busy !== null}
                        onClick={() => void call("/api/liquidity/fx", { action: "prepare", obligationId: o.id }, `prep-${o.id}`, "Pedí una cotización nueva. Revísala en Cobertura FX.")}
                      >
                        Pedir cotización
                      </button>
                    ) : null}
                    <button type="button" className="link-quiet" disabled={busy !== null} onClick={() => void cancel(o.id)}>
                      Anular
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await call(
            "/api/liquidity/obligations",
            { ...form, counterparty: form.counterparty || undefined },
            "add-invoice",
            "Factura registrada. El agente ya la vigila.",
          );
          if (ok) setForm({ description: "", counterparty: "", currency: "PEN", amount: "", dueDate: "" });
        }}
      >
        <p className="section-title sm:col-span-2">Registrar factura</p>
        <label className="field">
          <span className="font-medium">Concepto</span>
          <input className="field-input" required maxLength={80} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </label>
        <label className="field">
          <span className="font-medium">Proveedor <span className="field-hint">(opcional)</span></span>
          <input className="field-input" maxLength={80} value={form.counterparty} onChange={(e) => setForm({ ...form, counterparty: e.target.value })} />
        </label>
        <label className="field">
          <span className="font-medium">Moneda</span>
          <select className="field-input" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
            {LOCAL_CODES.map((c) => (
              <option key={c} value={c}>{c} — {LOCAL_CURRENCIES[c].name}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="font-medium">Importe</span>
          <input className="field-input" required inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
        </label>
        <label className="field sm:col-span-2">
          <span className="font-medium">Vencimiento</span>
          <input className="field-input" type="date" required value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
        </label>
        <div className="sm:col-span-2">
          <button type="submit" className="btn-primary" disabled={busy !== null}>Guardar factura</button>
        </div>
      </form>
    </div>
  );
}

const EMPTY_RULE: FxRule = {
  currency: "PEN",
  fundingCurrency: "USDT",
  maxCoverage: "1000.00",
  targetRate: "",
  maxSpreadPct: "3",
  startDaysBefore: 10,
  deadlineDaysBefore: 2,
};

export function FxRulesPanel({ rules, busy, call }: { rules: FxRules; busy: string | null; call: Call }) {
  const first = rules.rules[0] ?? EMPTY_RULE;
  const [form, setForm] = useState<FxRule>(first);

  function pick(currency: string) {
    setForm(rules.rules.find((r) => r.currency === currency) ?? { ...EMPTY_RULE, currency });
  }

  async function save(next: FxRule[]) {
    await call("/api/liquidity/rules", { fxRules: { rules: next } }, "fx-rules", "Reglas FX guardadas. Se aplican desde ahora.");
  }

  const exists = rules.rules.some((r) => r.currency === form.currency);
  return (
    <div className="flex flex-col gap-7">
      <section>
        <p className="label-muted">Reglas vigentes</p>
        {rules.rules.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">Sin reglas: el agente vigila tus facturas pero no prepara conversiones.</p>
        ) : (
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-ink">
            {rules.rules.map((r) => (
              <li key={r.currency}>
                {r.currency}: pagar con {r.fundingCurrency} si 1 {r.fundingCurrency} da al menos {r.targetRate.replace(".", ",")} {r.currency}
                {r.maxSpreadPct ? ` y el spread no supera ${r.maxSpreadPct.replace(".", ",")} %` : ""}. Máximo {formatMoney(r.maxCoverage, r.fundingCurrency)} por factura.
                Vigila desde {r.startDaysBefore} días antes; desde {r.deadlineDaysBefore} días antes prioriza cubrir.
              </li>
            ))}
          </ul>
        )}
      </section>

      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          const clean: FxRule = { ...form, maxSpreadPct: form.maxSpreadPct?.trim() ? form.maxSpreadPct.trim() : undefined };
          if (!clean.maxSpreadPct) delete clean.maxSpreadPct;
          void save([...rules.rules.filter((r) => r.currency !== form.currency), clean]);
        }}
      >
        <p className="section-title sm:col-span-2">{exists ? "Editar regla" : "Nueva regla"}</p>
        <label className="field">
          <span className="font-medium">Moneda de la factura</span>
          <select className="field-input" value={form.currency} onChange={(e) => pick(e.target.value)}>
            {LOCAL_CODES.map((c) => (
              <option key={c} value={c}>{c} — {LOCAL_CURRENCIES[c].name}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="font-medium">Pagar la conversión con</span>
          <select className="field-input" value={form.fundingCurrency} onChange={(e) => setForm({ ...form, fundingCurrency: e.target.value as FxRule["fundingCurrency"] })}>
            {FUNDING_CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="font-medium">Tipo de cambio objetivo</span>
          <input className="field-input" inputMode="decimal" required placeholder={`${form.currency} por 1 ${form.fundingCurrency}`} value={form.targetRate} onChange={(e) => setForm({ ...form, targetRate: e.target.value })} />
          <span className="field-hint">Mínimo de {form.currency} que debe dar 1 {form.fundingCurrency}, con comisión incluida.</span>
        </label>
        <label className="field">
          <span className="font-medium">Spread máximo (%)</span>
          <input className="field-input" inputMode="decimal" placeholder="Sin límite" value={form.maxSpreadPct ?? ""} onChange={(e) => setForm({ ...form, maxSpreadPct: e.target.value })} />
          <span className="field-hint">Según la referencia pública de Belo.</span>
        </label>
        <label className="field">
          <span className="font-medium">Máximo por factura ({form.fundingCurrency})</span>
          <input className="field-input" inputMode="decimal" required value={form.maxCoverage} onChange={(e) => setForm({ ...form, maxCoverage: e.target.value })} />
        </label>
        <label className="field">
          <span className="font-medium">Vigilar desde (días antes)</span>
          <input className="field-input" type="number" min={0} max={90} required value={form.startDaysBefore} onChange={(e) => setForm({ ...form, startDaysBefore: Number(e.target.value) })} />
        </label>
        <label className="field sm:col-span-2">
          <span className="font-medium">Fecha límite (días antes del vencimiento)</span>
          <input className="field-input" type="number" min={0} max={30} required value={form.deadlineDaysBefore} onChange={(e) => setForm({ ...form, deadlineDaysBefore: Number(e.target.value) })} />
          <span className="field-hint">Desde ese día se prioriza cubrir la factura aunque no se alcance el objetivo. Igual decides tú.</span>
        </label>
        <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
          <button type="submit" className="btn-primary" disabled={busy !== null}>Guardar regla</button>
          {exists ? (
            <button
              type="button"
              className="link-quiet"
              disabled={busy !== null}
              onClick={() => void save(rules.rules.filter((r) => r.currency !== form.currency))}
            >
              Quitar regla de {form.currency}
            </button>
          ) : null}
        </div>
      </form>
    </div>
  );
}
