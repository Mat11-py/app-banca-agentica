import { describe, expect, it } from "vitest";
import { allocateIncome } from "@/lib/engine/allocations";
import { DEFAULT_RULES } from "@/lib/engine/default-rules";
import { add } from "@/lib/money";

describe("allocateIncome", () => {
  it("separa 40/15/10 y el resto a libre", () => {
    const slices = allocateIncome(
      { amount: "1000.00", currency: "USDT" },
      DEFAULT_RULES,
    );
    expect(slices.find((s) => s.envelope === "payroll")?.amount).toBe("400.00");
    expect(slices.find((s) => s.envelope === "taxes")?.amount).toBe("150.00");
    expect(slices.find((s) => s.envelope === "operations")?.amount).toBe(
      "100.00",
    );
    expect(slices.find((s) => s.envelope === "free")?.amount).toBe("350.00");
  });

  it("la suma de sobres iguala el cobro", () => {
    const slices = allocateIncome(
      { amount: "1234.56", currency: "USDT" },
      DEFAULT_RULES,
    );
    const total = slices.reduce((acc, s) => add(acc, s.amount), "0.00");
    expect(total).toBe("1234.56");
  });
});
