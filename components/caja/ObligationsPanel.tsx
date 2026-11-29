"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatMoney } from "@/lib/money";

type Obligation = { name: string; amount: string; currency: string };

export function ObligationsPanel({ initial, currency }: { initial: Obligation[]; currency: string }) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(next: Obligation[]) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/obligations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ obligations: next }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "No pude guardar.");
      setItems(next);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pude guardar.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">
        Pagos fijos de la agencia (alquiler, software…). Se restan del dinero disponible
        para que no lo uses dos veces.
      </p>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aún no registraste compromisos.</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {items.map((o, i) => (
            <li key={`${o.name}-${i}`} className="flex items-center justify-between gap-3 py-2.5">
              <span className="min-w-0 truncate">{o.name}</span>
              <span className="flex shrink-0 items-center gap-3">
                <span className="money font-medium">{formatMoney(o.amount, o.currency)}</span>
                <button
                  type="button"
                  className="link-quiet"
                  disabled={busy}
                  onClick={() => void save(items.filter((_, j) => j !== i))}
                >
                  Quitar
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <form
        className="grid gap-3 sm:grid-cols-[1fr_8rem_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim() || !amount.trim()) return;
          void save([...items, { name: name.trim(), amount: amount.trim(), currency }]);
          setName("");
          setAmount("");
        }}
      >
        <label className="field">
          <span className="font-medium">Concepto</span>
          <input className="field-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        </label>
        <label className="field">
          <span className="font-medium">Importe ({currency})</span>
          <input className="field-input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <button type="submit" className="btn-primary" disabled={busy}>
          Agregar
        </button>
      </form>
      {error ? (
        <p role="alert" className="notice" data-tone="danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}