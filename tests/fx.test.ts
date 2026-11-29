import { describe, expect, it } from "vitest";
import { formatFxNumber, normalizePublicPrices } from "@/lib/fx/public-price";

describe("normalizePublicPrices", () => {
  it("lee pairCode/bid/ask/spread de la API pública real", () => {
    const pairs = normalizePublicPrices([
      {
        pairCode: "USDT/ARS",
        bid: "1732.99",
        ask: "1750.99",
        spread: "1.02",
      },
    ]);
    expect(pairs[0]?.pair).toBe("USDT/ARS");
    expect(pairs[0]?.bid).toBe("1732.99");
    expect(pairs[0]?.ask).toBe("1750.99");
    expect(pairs[0]?.mid).toBeTruthy();
    expect(pairs[0]?.spread).toBe("1.02");
  });

  it("formatea un precio numérico del historial sin romper", () => {
    expect(formatFxNumber(1732.98765)).toBe("1732.9876");
    expect(formatFxNumber("1732.99")).toBe("1732.99");
    expect(formatFxNumber(null)).toBe("—");
  });
});
