/**
 * Monedas locales y su código en Belo. Los códigos `PERt`, `ARGt`, `BRAt`…
 * son los que usa la API de Belo (pares públicos como `USDT/PERt`).
 * Que una moneda esté aquí no la vuelve operable: el soporte real se decide
 * con la lista de pares que publica Belo (ver `supportedPair`).
 */
export const LOCAL_CURRENCIES = {
  PEN: { belo: "PERt", name: "soles peruanos" },
  ARS: { belo: "ARGt", name: "pesos argentinos" },
  BRL: { belo: "BRAt", name: "reales brasileños" },
  COP: { belo: "COLt", name: "pesos colombianos" },
  MXN: { belo: "MEXt", name: "pesos mexicanos" },
  CLP: { belo: "CHLt", name: "pesos chilenos" },
  BOB: { belo: "BOLt", name: "bolivianos" },
} as const;

export type LocalCurrency = keyof typeof LOCAL_CURRENCIES;
export const LOCAL_CODES = Object.keys(LOCAL_CURRENCIES) as LocalCurrency[];

export const FUNDING_CURRENCIES = ["USDT", "USDC"] as const;
export type FundingCurrency = (typeof FUNDING_CURRENCIES)[number];

export function beloCode(iso: string): string | null {
  return (LOCAL_CURRENCIES as Record<string, { belo: string }>)[iso]?.belo ?? null;
}

export function isoFromBelo(code: string): string | null {
  for (const [iso, meta] of Object.entries(LOCAL_CURRENCIES)) {
    if (meta.belo === code) return iso;
  }
  return null;
}

export function pairCodeFor(funding: string, iso: string): string | null {
  const local = beloCode(iso);
  return local ? `${funding}/${local}` : null;
}
