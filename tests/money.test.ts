import { describe, expect, it } from "vitest";
import { add, formatMoney, percentOf, sumAmounts } from "@/lib/money";

describe("money", () => {
  it("suma montos como strings", () => {
    expect(sumAmounts(["10.10", "0.20", "1.70"])).toBe("12.00");
  });

  it("aplica porcentaje con redondeo a 2 decimales", () => {
    expect(percentOf("1000.00", "40")).toBe("400.00");
    expect(percentOf("100.00", "33.33")).toBe("33.33");
  });

  it("formatea con separador de miles y el código al final", () => {
    expect(formatMoney("4800.00", "USD")).toBe("4.800,00 USD");
    expect(formatMoney("1234.5", "USDT")).toBe("1.234,50 USDT");
    expect(formatMoney("400", "USDC")).toBe("400,00 USDC");
    expect(formatMoney("0.00", "ARGt")).toBe("0,00 ARGt");
    expect(formatMoney("0.00000000", "BTC")).toBe("0 BTC");
    expect(formatMoney("1.230000", "ETH")).toBe("1,23 ETH");
    expect(formatMoney("0.000001239", "SOL")).toBe("0,000001 SOL");
  });

  it("add no usa Number/parseFloat", () => {
    expect(add("0.1", "0.2")).toBe("0.30");
  });
});
