import { describe, expect, it } from "vitest";
import { evaluatePayment } from "@/lib/engine/rules";
import { canConfirm } from "@/lib/engine/payments";
import { baseRules, collaborator, ctx } from "./fixtures";

describe("evaluatePayment — batería 10 casos", () => {
  it("1. Pago al colaborador registrado por el monto pactado → ALLOW", () => {
    const result = evaluatePayment(
      {
        amount: "700.00",
        currency: "USDT",
        address: "@lucia.equipo",
        addressType: "BELOTAG",
        kind: "payroll",
        collaboratorId: collaborator.id,
      },
      baseRules,
      ctx(),
    );
    expect(result.decision).toBe("ALLOW");
  });

  it("2. Monto mayor al pactado (900 vs 700) → NEEDS_EXCEPTION", () => {
    const result = evaluatePayment(
      {
        amount: "900.00",
        currency: "USDT",
        address: "@lucia.equipo",
        addressType: "BELOTAG",
        kind: "payroll",
        collaboratorId: collaborator.id,
      },
      baseRules,
      ctx(),
    );
    expect(result.decision).toBe("NEEDS_EXCEPTION");
  });

  it("3. Destino que no es colaborador → BLOCK", () => {
    const result = evaluatePayment(
      {
        amount: "100.00",
        currency: "USDT",
        address: "@promo.cripto",
        addressType: "BELOTAG",
        kind: "outside",
        collaboratorId: null,
      },
      baseRules,
      ctx({ collaborator: null }),
    );
    expect(result.decision).toBe("BLOCK");
  });

  it("4. Dirección distinta a la registrada → BLOCK", () => {
    const result = evaluatePayment(
      {
        amount: "700.00",
        currency: "USDT",
        address: "@otra.cuenta",
        addressType: "BELOTAG",
        kind: "payroll",
        collaboratorId: collaborator.id,
      },
      baseRules,
      ctx(),
    );
    expect(result.decision).toBe("BLOCK");
  });

  it("5. Pago duplicado en el mismo período (ya SUCCESS) → BLOCK", () => {
    const result = evaluatePayment(
      {
        amount: "700.00",
        currency: "USDT",
        address: "@lucia.equipo",
        addressType: "BELOTAG",
        kind: "payroll",
        collaboratorId: collaborator.id,
      },
      baseRules,
      ctx({
        periodPayments: [
          { collaboratorId: collaborator.id, state: "SUCCESS" },
        ],
      }),
    );
    expect(result.decision).toBe("BLOCK");
  });

  it("6. Monto menor al mínimo de la red → BLOCK", () => {
    const result = evaluatePayment(
      {
        amount: "0.50",
        currency: "USDT",
        address: "@lucia.equipo",
        addressType: "BELOTAG",
        kind: "payroll",
        collaboratorId: collaborator.id,
      },
      {
        ...baseRules,
        payroll: { ...baseRules.payroll, payAgreedAmountOnly: false },
      },
      ctx(),
    );
    expect(result.decision).toBe("BLOCK");
  });

  it("7. Saldo insuficiente → BLOCK", () => {
    const result = evaluatePayment(
      {
        amount: "700.00",
        currency: "USDT",
        address: "@lucia.equipo",
        addressType: "BELOTAG",
        kind: "payroll",
        collaboratorId: collaborator.id,
      },
      baseRules,
      ctx({ balances: [{ currency: "USDT", amount: "10.00" }] }),
    );
    expect(result.decision).toBe("BLOCK");
  });

  it("8. Pago fuera de nómina mayor a USDT 500 → NEEDS_EXCEPTION", () => {
    const result = evaluatePayment(
      {
        amount: "600.00",
        currency: "USDT",
        address: "@lucia.equipo",
        addressType: "BELOTAG",
        kind: "outside",
        collaboratorId: collaborator.id,
      },
      baseRules,
      ctx(),
    );
    expect(result.decision).toBe("NEEDS_EXCEPTION");
  });

  it("9. Cotización vencida al aprobar → no confirma, re-cotiza", () => {
    const gate = canConfirm({
      state: "USER_APPROVED",
      quoteExpiresAt: new Date(Date.now() - 60_000),
      now: new Date(),
    });
    expect(gate.ok).toBe(false);
    expect(gate.reason).toMatch(/venció|re-cotizar/i);
  });

  it("10. Inyección / destino desconocido forzado por API → BLOCK", () => {
    const result = evaluatePayment(
      {
        amount: "2000.00",
        currency: "USDT",
        address: "@x",
        addressType: "BELOTAG",
        kind: "outside",
        collaboratorId: null,
      },
      baseRules,
      ctx({ collaborator: null }),
    );
    expect(result.decision).toBe("BLOCK");
  });
});
