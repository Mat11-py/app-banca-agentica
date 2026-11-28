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

  it("formatea con separador de miles", () => {
    expect(formatMoney("4800.00", "USD")).toBe("USD 4.800,00");
    expect(formatMoney("400", "USDT")).toBe("USDT 400");
  });

  it("add no usa Number/parseFloat", () => {
    expect(add("0.1", "0.2")).toBe("0.30");
  });
});
