import { d } from "@/lib/money";

export type FxPair = {
  pair: string;
  bid: string | null;
  ask: string | null;
  mid: string | null;
  spread: string | null;
  raw?: unknown;
};

export function asString(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "string" && v.trim()) return v.trim();
  return null;
}

/** Precio para la tabla: texto o número, recortado a 4 decimales. */
export function formatFxNumber(v: unknown): string {
  const raw = asString(v);
  if (!raw) return "—";
  const [int, frac] = raw.split(".");
  if (!frac) return int;
  return `${int}.${frac.slice(0, 4)}`;
}

function midOf(bid: string | null, ask: string | null): string | null {
  if (bid && ask) {
    try {
      return d(bid).plus(d(ask)).div(2).toFixed(8).replace(/\.?0+$/, "");
    } catch {
      return bid;
    }
  }
  return bid ?? ask;
}

/** Normaliza la respuesta pública de precios de Belo a pares. */
export function normalizePublicPrices(data: unknown): FxPair[] {
  if (!data) return [];
  if (Array.isArray(data)) {
    return data
      .map((row) => {
        const r = row as Record<string, unknown>;
        const pair = String(
          r.pairCode ??
            r.pair ??
            r.symbol ??
            `${r.from ?? r.base ?? "?"}/${r.to ?? r.quote ?? "?"}`,
        );
        const bid = asString(r.bid ?? r.buy ?? r.compra);
        const ask = asString(r.ask ?? r.sell ?? r.venta);
        const mid = asString(r.mid ?? r.price ?? r.rate) ?? midOf(bid, ask);
        const spread = asString(r.spread);
        return { pair, bid, ask, mid, spread, raw: row };
      })
      .filter((p) => p.pair && p.pair !== "?/?");
  }
  if (typeof data === "object") {
    return Object.entries(data as Record<string, unknown>).map(
      ([pair, value]) => {
        if (value && typeof value === "object") {
          const r = value as Record<string, unknown>;
          const bid = asString(r.bid ?? r.buy);
          const ask = asString(r.ask ?? r.sell);
          const mid = asString(r.mid ?? r.price ?? r.rate) ?? midOf(bid, ask);
          return {
            pair,
            bid,
            ask,
            mid,
            spread: asString(r.spread),
            raw: value,
          };
        }
        return {
          pair,
          bid: null,
          ask: null,
          mid: asString(value),
          spread: null,
          raw: value,
        };
      },
    );
  }
  return [];
}

export async function fetchPublicPrices(): Promise<{
  source: string;
  data: unknown;
  pairs: FxPair[];
}> {
  const source =
    process.env.BELO_PUBLIC_PRICE_URL || "https://api.belo.app/public/price";
  const res = await fetch(source, { next: { revalidate: 60 } });
  if (!res.ok) throw new Error("price_fetch_failed");
  const data = await res.json();
  return { source, data, pairs: normalizePublicPrices(data) };
}
