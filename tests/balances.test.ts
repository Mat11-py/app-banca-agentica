import { describe, expect, it } from "vitest";
import { normalizeBalances } from "@/lib/belo/tools";

describe("normalizeBalances", () => {
  it("copia currencyCode y available a currency y amount", () => {
    const rows = normalizeBalances({
      data: [
        {
          currencyCode: "USDT",
          available: "12.500000",
          earned: { total: "0.100000", today: "0.000000", month: "0.010000" },
          yield: { rate: "3.32%" },
        },
        { currency: "ARS", amount: "100.00" },
        { name: "sin saldo" },
      ],
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      currency: "USDT",
      currencyCode: "USDT",
      amount: "12.500000",
      available: "12.500000",
    });
    expect(rows[0]?.yield?.rate).toBe("3.32%");
    expect(rows[1]).toMatchObject({ currency: "ARS", amount: "100.00" });
  });
});
