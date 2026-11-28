"use client";

import { useState } from "react";

type Row = { currency: string; network: string; value: string };

export function DepositAddressesButton() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/deposit-addresses");
      const data = (await res.json()) as { addresses?: Row[]; error?: string };
      if (!res.ok) {
        throw new Error(data.error || "No pude leer las direcciones.");
      }
      setRows(data.addresses ?? []);
    } catch (err) {
      setRows(null);
      setError(
        err instanceof Error
          ? err.message
          : "No se movió dinero. No pude leer las direcciones. Prueba de nuevo.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4">
      <button
        type="button"
        className="btn-secondary"
        onClick={() => void load()}
        disabled={busy}
      >
        {busy ? "Leyendo…" : "Ver mis direcciones de depósito"}
      </button>
      {error ? <p className="mt-3 text-sm text-danger">{error}</p> : null}
      {rows && rows.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          Tu cuenta todavía no tiene direcciones de depósito. No se movió dinero.
        </p>
      ) : null}
      {rows && rows.length > 0 ? (
        <ul className="mt-3 flex flex-col gap-3 text-sm">
          {rows.map((row) => (
            <li key={`${row.currency}-${row.network}-${row.value}`}>
              <p className="text-muted-foreground">
                {[row.currency, row.network].filter(Boolean).join(" · ")}
              </p>
              <p className="mt-0.5 break-all font-medium">{row.value}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
