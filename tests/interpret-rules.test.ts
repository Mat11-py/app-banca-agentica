import { describe, expect, it } from "vitest";
import { parseInterpretedRules } from "@/lib/llm/interpret-rules";

const SAMPLE = {
  rules: {
    allocation: { payroll: "40%", taxes: "15", operations: "10" },
    destinations: { onlyRegisteredCollaborators: true },
    limits: {
      outsidePayrollRequiresApprovalAbove: { amount: "500", currency: "USD" },
    },
    payroll: { payAgreedAmountOnly: true, payday: { type: "last_day" } },
  },
  ambiguities: [],
  summaryCards: [
    { title: "Sobres", lines: ["Nómina 40%", "Impuestos 15%", "Operación 10%"] },
  ],
};

describe("parseInterpretedRules", () => {
  it("acepta el texto de ejemplo ya normalizado", () => {
    const parsed = parseInterpretedRules({
      ...SAMPLE,
      rules: {
        ...SAMPLE.rules,
        allocation: { payroll: "40", taxes: "15", operations: "10" },
        limits: {
          outsidePayrollRequiresApprovalAbove: {
            amount: "500.00",
            currency: "USD",
          },
        },
      },
    });
    expect(parsed.rules.allocation.payroll).toBe("40");
    expect(parsed.rules.limits.outsidePayrollRequiresApprovalAbove.amount).toBe(
      "500.00",
    );
    expect(parsed.ambiguities).toEqual([]);
  });

  it("limpia porcentajes con signo y montos sin decimales", () => {
    const parsed = parseInterpretedRules(SAMPLE);
    expect(parsed.rules.allocation.payroll).toBe("40");
    expect(parsed.rules.limits.outsidePayrollRequiresApprovalAbove.amount).toBe(
      "500.00",
    );
  });
});
