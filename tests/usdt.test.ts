import { describe, expect, it } from "vitest";
import { replaceUsdCurrency } from "@/lib/engine/usdt";
import { baseRules } from "./fixtures";

describe("replaceUsdCurrency", () => {
  it("pasa la moneda de las reglas de USD a USDT", () => {
    const source = {
      ...baseRules,
      limits: {
        outsidePayrollRequiresApprovalAbove: {
          amount: "500.00",
          currency: "USD",
        },
      },
    };
    const result = replaceUsdCurrency(source);
    expect(result.changed).toBe(true);
    expect(
      (result.value as typeof source).limits
        .outsidePayrollRequiresApprovalAbove.currency,
    ).toBe("USDT");
  });

  it("no toca un texto que menciona USD", () => {
    const result = replaceUsdCurrency({
      raw_text: "permiso arriba de 500 USD",
      limits: { currency: "USDT" },
    });
    expect(result.changed).toBe(false);
    expect((result.value as { raw_text: string }).raw_text).toContain("USD");
  });
});
