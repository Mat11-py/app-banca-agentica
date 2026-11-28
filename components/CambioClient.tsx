"use client";

import { useEffect, useState } from "react";

type Pair = {
  pair: string;
  bid: string | null;
  ask: string | null;
  mid: string | null;
  spread: string | null;
};

function shortNum(v: string | null): string {
  if (!v) return "—";
  const [int, frac] = v.split(".");
  if (!frac) return int;
  return `${int}.${frac.slice(0, 4)}`;
}

export function CambioClient() {
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [history, setHistory] = useState<
    Array<{ pair: string; mid: string | null; fetched_at: string }>
  >([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/fx");
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Error");
        setPairs(json.pairs ?? []);
        setHistory(json.history ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Error");
      }
    })();
  }, []);

  const preferred = [...pairs].sort((a, b) => {
    const score = (p: string) =>
      /USDT|USDC|USD/.test(p) ? 0 : /BTC|ETH/.test(p) ? 1 : 2;
    return score(a.pair) - score(b.pair);
  });

  return (
    <div className="page-stack mx-auto max-w-2xl">
      <header className="page-header">
        <h1 className="page-title">Cambio</h1>
        <p className="page-lede">
          Precios públicos de Belo. Explicamos el spread; no predicimos el
          mercado. La API pública no trae PEN.
        </p>
      </header>

      {error ? <p className="text-sm text-danger">{error}</p> : null}

      <ul className="surface divide-y divide-line overflow-hidden">
        {preferred.length === 0 && !error ? (
          <li className="px-4 py-8 text-sm text-muted-foreground">Cargando…</li>
        ) : (
          preferred.slice(0, 12).map((p) => (
            <li
              key={p.pair}
              className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3.5 text-sm"
            >
              <span className="font-medium">{p.pair}</span>
              <span className="money text-muted-foreground">
                compra {shortNum(p.bid)} · venta {shortNum(p.ask)} · medio{" "}
                {shortNum(p.mid)}
                {p.spread ? ` · spread ${shortNum(p.spread)}%` : ""}
              </span>
            </li>
          ))
        )}
      </ul>

      {history.length > 0 ? (
        <section>
          <h2 className="text-sm font-medium text-muted-foreground">
            Últimos snapshots
          </h2>
          <ul className="mt-3 space-y-1.5 text-xs text-muted-foreground">
            {history.slice(0, 8).map((h, i) => (
              <li key={`${h.pair}-${h.fetched_at}-${i}`} className="money">
                {h.fetched_at} · {h.pair} · {h.mid ?? "—"}
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p className="text-xs text-muted-foreground">
          Todavía no hay historial guardado. El cron diario irá llenando
          snapshots.
        </p>
      )}
    </div>
  );
}
