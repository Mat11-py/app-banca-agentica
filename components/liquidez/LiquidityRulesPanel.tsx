"use client";

import { useState } from "react";
import { FUNDING_CURRENCIES } from "@/lib/liquidity/currencies";
import type { LiquidityRules } from "@/lib/liquidity/rules";
import type { YieldProduct } from "@/lib/liquidity/sources";

type Call = (url: string, payload: unknown, key: string, okText?: string) => Promise<boolean>;

export function LiquidityRulesPanel({
  rules,
  products,
  busy,
  call,
}: {
  rules: LiquidityRules;
  products: YieldProduct[];
  busy: string | null;
  call: Call;
}) {
  const [form, setForm] = useState<LiquidityRules>(rules);
  const selectable = products.filter((p) => p.canMove);

  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        void call("/api/liquidity/rules", { liquidityRules: form }, "liquidity-rules", "Reglas de liquidez guardadas.");
      }}
    >
      <label className="field">
        <span className="font-medium">Moneda</span>
        <select className="field-input" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value as LiquidityRules["currency"] })}>
          {FUNDING_CURRENCIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <label className="field">
        <span className="font-medium">Horizonte (días)</span>
        <input className="field-input" type="number" min={1} max={30} required value={form.horizonDays} onChange={(e) => setForm({ ...form, horizonDays: Number(e.target.value) })} />
      </label>
      <label className="field">
        <span className="font-medium">Saldo mínimo disponible</span>
        <input className="field-input" inputMode="decimal" required value={form.minBalance} onChange={(e) => setForm({ ...form, minBalance: e.target.value })} />
      </label>
      <label className="field">
        <span className="font-medium">Reserva de emergencia</span>
        <input className="field-input" inputMode="decimal" required value={form.emergencyReserve} onChange={(e) => setForm({ ...form, emergencyReserve: e.target.value })} />
      </label>
      <label className="field">
        <span className="font-medium">Máximo elegible</span>
        <input className="field-input" inputMode="decimal" required value={form.maxEligible} onChange={(e) => setForm({ ...form, maxEligible: e.target.value })} />
      </label>
      <label className="field">
        <span className="font-medium">Margen para rescates (horas)</span>
        <input className="field-input" type="number" min={0} max={240} required value={form.rescueMarginHours} onChange={(e) => setForm({ ...form, rescueMarginHours: Number(e.target.value) })} />
        <span className="field-hint">Se suma al plazo máximo de rescate del proveedor.</span>
      </label>

      <fieldset className="grid gap-2 sm:col-span-2">
        <legend className="mb-1 text-sm font-medium">Productos que aceptas</legend>
        {selectable.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No hay productos que Reparto pueda gestionar: Belo solo permite consultar tasas y bóvedas.
          </p>
        ) : (
          selectable.map((p) => (
            <label key={p.id} className="flex items-start gap-3 rounded-[12px] border border-line px-3.5 py-3 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={form.enabledProducts.includes(p.id)}
                onChange={(e) =>
                  setForm({
                    ...form,
                    enabledProducts: e.target.checked
                      ? [...form.enabledProducts, p.id]
                      : form.enabledProducts.filter((x) => x !== p.id),
                  })
                }
              />
              <span>
                <span className="block font-medium text-ink">{p.name}</span>
                <span className="block text-muted-foreground">{p.risk}</span>
                <span className="block text-muted-foreground">{p.availability}</span>
              </span>
            </label>
          ))
        )}
      </fieldset>

      <div className="sm:col-span-2">
        <button type="submit" className="btn-primary" disabled={busy !== null}>Guardar reglas</button>
      </div>
    </form>
  );
}
