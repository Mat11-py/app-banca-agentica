/**
 * Fuentes de datos de Liquidez, elegidas en el servidor según el tipo de usuario.
 *
 * Cuenta real:
 *  - Referencia FX: API pública de precios de Belo (pares como `USDT/PERt`).
 *  - Rendimiento: `belo_get_balances` (campo `yield` por moneda) y
 *    `belo_list_vaults`. Ambas son de solo lectura: Belo no expone a Reparto
 *    ninguna herramienta para mover dinero a una bóveda o retirarlo.
 * Cuenta demo: valores sintéticos del adaptador demo, siempre marcados así.
 */
import { beloRead } from "@/lib/belo/tools";
import { isDemoUser } from "@/lib/db/queries";
import { DEMO_YIELD_PRODUCTS, demoRead } from "@/lib/demo/adapter";
import { fetchPublicPrices } from "@/lib/fx/public-price";
import { referenceFromPublic, type ReferencePrice } from "@/lib/liquidity/fx";
import type { RedemptionTerms } from "@/lib/liquidity/surplus";
import { d } from "@/lib/money";

export type PriceBook = {
  source: "belo_public" | "synthetic";
  fetchedAt: string;
  pairs: Array<{ pair: string; bid: string | null; ask: string | null; spread: string | null }>;
};

export async function loadPriceBook(userId: string): Promise<PriceBook | null> {
  const fetchedAt = new Date().toISOString();
  try {
    if (await isDemoUser(userId)) {
      return { source: "synthetic", fetchedAt, pairs: await demoRead.getReferencePrices(userId) };
    }
    const { pairs } = await fetchPublicPrices();
    return { source: "belo_public", fetchedAt, pairs };
  } catch {
    return null;
  }
}

export function referenceFor(book: PriceBook | null, pairCode: string): ReferencePrice | null {
  if (!book) return null;
  const ref = referenceFromPublic(book.pairs, pairCode, book.fetchedAt);
  return ref ? { ...ref, source: book.source } : null;
}

export type YieldProduct = {
  id: string;
  kind: "balance" | "vault" | "demo";
  name: string;
  currency: string;
  /** Tasa anual en %, tal como la informa la fuente. null = no informada. */
  rate: string | null;
  rateSource: "belo" | "synthetic";
  updatedAt: string;
  /** Dinero que ya está en este producto. */
  held: string;
  risk: string;
  availability: string;
  terms: RedemptionTerms;
  /** Reparto puede mover dinero hacia/desde aquí (solo en la demo). */
  canMove: boolean;
};

export type YieldInfo =
  | { status: "ok"; products: YieldProduct[]; simulated: boolean }
  | { status: "unavailable"; message: string; simulated: boolean };

function rateText(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const clean = v.replace("%", "").trim();
  return /^\d+(\.\d+)?$/.test(clean) ? clean : null;
}

export async function loadYieldInfo(userId: string): Promise<YieldInfo> {
  const updatedAt = new Date().toISOString();
  if (await isDemoUser(userId)) {
    const positions = await demoRead.getYieldPositions(userId).catch(() => ({}) as Record<string, string>);
    return {
      status: "ok",
      simulated: true,
      products: DEMO_YIELD_PRODUCTS.map((p) => ({
        id: p.id,
        kind: "demo",
        name: p.name,
        currency: p.currency,
        rate: p.rate,
        rateSource: "synthetic",
        updatedAt,
        held: d(positions[p.id] ?? "0").toFixed(2),
        risk: p.risk,
        availability: `Rescate simulado: hasta ${p.maxRedemptionHours} h. Valor sintético, no es un plazo de Belo.`,
        terms: { maxHours: p.maxRedemptionHours, source: "Plazo sintético de la demo" },
        canMove: true,
      })),
    };
  }

  try {
    const [balances, vaultsRaw] = await Promise.all([
      beloRead.getBalances(userId),
      beloRead.listVaults(userId).catch(() => null),
    ]);
    const products: YieldProduct[] = [];
    for (const b of balances) {
      const rate = rateText((b as { yield?: { rate?: unknown } }).yield?.rate);
      if (!rate) continue; // Sin `yield` la moneda no paga rendimiento (no es lo mismo que 0 %).
      products.push({
        id: `balance:${b.currency}`,
        kind: "balance",
        name: `Saldo remunerado en ${b.currency}`,
        currency: b.currency,
        rate,
        rateSource: "belo",
        updatedAt,
        held: d(b.amount).toFixed(2),
        risk: "Tasa anual variable informada por Belo. Puede cambiar en cualquier momento.",
        availability: "El dinero sigue en tu saldo disponible: no requiere rescate.",
        terms: { maxHours: 0, source: "belo_get_balances: el rendimiento se aplica al saldo disponible" },
        canMove: false,
      });
    }
    const vaults = Array.isArray(vaultsRaw)
      ? vaultsRaw
      : vaultsRaw && typeof vaultsRaw === "object" && Array.isArray((vaultsRaw as { data?: unknown }).data)
        ? ((vaultsRaw as { data: unknown[] }).data as unknown[])
        : [];
    for (const v of vaults) {
      if (!v || typeof v !== "object") continue;
      const o = v as Record<string, unknown>;
      const details = (o.details ?? {}) as Record<string, unknown>;
      const balance = typeof o.balance === "string" ? o.balance : "0";
      products.push({
        id: `vault:${String(o.id ?? "")}`,
        kind: "vault",
        name: `Bóveda${typeof details.name === "string" ? `: ${details.name}` : ""}`,
        currency: String(o.currencyCode ?? o.currency ?? ""),
        rate: o.isYieldActive === false ? null : rateText(o.rate),
        rateSource: "belo",
        updatedAt,
        held: /^\d+(\.\d+)?$/.test(balance) ? d(balance).toFixed(2) : "0.00",
        risk: "Tasa variable informada por Belo.",
        availability:
          "Mover dinero a esta bóveda o retirarlo se hace en la app de Belo. Belo no informa el plazo de retiro.",
        terms: { maxHours: null, source: "belo_list_vaults no informa plazos de retiro" },
        canMove: false,
      });
    }
    return { status: "ok", simulated: false, products };
  } catch {
    return {
      status: "unavailable",
      simulated: false,
      message: "No pude consultar los rendimientos de Belo ahora. No se movió dinero.",
    };
  }
}
