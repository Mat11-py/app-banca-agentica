"use client";

import { useEffect, useState } from "react";
import { CircleExclamationPoint } from "lucide-react";
import { formatFxNumber } from "@/lib/fx/public-price";

type Pair = {
  pair: string;
  bid: unknown;
  ask: unknown;
  mid: unknown;
  spread: unknown;
};

export function CambioClient() {
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [history, setHistory] = useState<
    Array<{ pair: string; mid: unknown; fetched_at: string }>
  >([]);
  const [error, setError] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/fx");
        const json = await res.json();
        if (!res.ok) throw new Error("fx");
        setPairs(json.pairs ?? []);
        setHistory(json.history ?? []);
      } catch {
        setError(true);
      } finally {
        setLoaded(true);
      }
    })();
  }, []);

  const preferred = [...pairs].sort((a, b) => {
    const score = (p: string) =>
      /USDT|USDC|USD/.test(p) ? 0 : /BTC|ETH/.test(p) ? 1 : 2;
    return score(a.pair) - score(b.pair);
  });

  const loading = !loaded;

  return (
    <div className="page-stack mx-auto max-w-3xl">
      <header className="page-header">
        <h1 className="page-title">Cambio</h1>
        <p className="page-lede">
          Precios públicos de Belo. Explicamos el spread; no predecimos el
          mercado. La API pública no trae PEN.
        </p>
      </header>

      {error ? (
        <div className="notice" data-tone="danger" role="alert">
          <CircleExclamationPoint aria-hidden />
          <p>
            No se movió dinero. No pudimos cargar los precios de Belo.
            Recargá la página en un momento.
          </p>
        </div>
      ) : null}

      <section aria-labelledby="precios-title" className="surface overflow-hidden">
        <h2 id="precios-title" className="sr-only">
          Precios por par
        </h2>
        <div
          aria-hidden
          className="hidden grid-cols-[1.2fr_repeat(4,1fr)] gap-3 border-b border-line bg-bg/60 px-4 py-2.5 text-xs font-medium text-muted-foreground sm:grid"
        >
          <span>Par</span>
          <span className="text-right">Compra</span>
          <span className="text-right">Venta</span>
          <span className="text-right">Medio</span>
          <span className="text-right">Spread</span>
        </div>
        <ul className="divide-y divide-line">
          {loading
            ? Array.from({ length: 6 }, (_, i) => (
                <li
                  key={i}
                  className="grid grid-cols-[1.2fr_repeat(4,1fr)] items-center gap-3 px-4 py-3.5"
                >
                  <span className="skeleton h-3.5 w-20" />
                  {Array.from({ length: 4 }, (_, j) => (
                    <span key={j} className="skeleton ml-auto h-3.5 w-14" />
                  ))}
                </li>
              ))
            : preferred.length === 0 && !error
              ? [
                  <li
                    key="empty"
                    className="px-4 py-10 text-center text-sm text-muted-foreground"
                  >
                    Belo no publicó precios en este momento. Prueba de nuevo más
                    tarde.
                  </li>,
                ]
            : preferred.slice(0, 12).map((p) => (
                <li
                  key={p.pair}
                  className="grid grid-cols-2 gap-x-3 gap-y-1 px-4 py-3 text-sm sm:grid-cols-[1.2fr_repeat(4,1fr)] sm:items-center"
                >
                  <span className="col-span-2 font-medium sm:col-span-1">
                    {p.pair}
                  </span>
                  <span className="money flex justify-between text-muted-foreground sm:block sm:text-right sm:text-ink">
                    <span className="sm:hidden">Compra</span>
                    {formatFxNumber(p.bid)}
                  </span>
                  <span className="money flex justify-between text-muted-foreground sm:block sm:text-right sm:text-ink">
                    <span className="sm:hidden">Venta</span>
                    {formatFxNumber(p.ask)}
                  </span>
                  <span className="money flex justify-between text-muted-foreground sm:block sm:text-right sm:font-medium sm:text-ink">
                    <span className="sm:hidden">Medio</span>
                    {formatFxNumber(p.mid)}
                  </span>
                  <span className="money flex justify-between text-muted-foreground sm:block sm:text-right">
                    <span className="sm:hidden">Spread</span>
                    {p.spread ? `${formatFxNumber(p.spread)}%` : "—"}
                  </span>
                </li>
              ))}
        </ul>
      </section>

      <section aria-labelledby="historial-title">
        <h2 id="historial-title" className="section-title">
          Historial reciente
        </h2>
        {history.length > 0 ? (
          <ul className="mt-3 divide-y divide-line text-sm">
            {history.slice(0, 8).map((h, i) => (
              <li
                key={`${h.pair}-${h.fetched_at}-${i}`}
                className="flex justify-between gap-3 py-2"
              >
                <span className="text-muted-foreground">
                  {formatWhen(h.fetched_at)} · {h.pair}
                </span>
                <span className="money">{formatFxNumber(h.mid)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">
            Todavía no hay historial guardado. Se guarda un registro de precios
            una vez por día.
          </p>
        )}
      </section>
    </div>
  );
}

function formatWhen(iso: unknown): string {
  const raw = typeof iso === "string" ? iso : "";
  const d = new Date(raw);
  if (!raw || Number.isNaN(d.getTime())) return raw || "—";
  return d.toLocaleString("es-AR", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
