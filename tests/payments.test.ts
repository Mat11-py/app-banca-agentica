import { describe, expect, it } from "vitest";
import {
  canConfirm,
  canTransition,
  hasDuplicateSentPayment,
  mapBeloStatus,
  transition,
} from "@/lib/engine/payments";

describe("máquina de estados de pagos", () => {
  it("permite DRAFT → READY y bloquea DRAFT → SUCCESS", () => {
    expect(canTransition("DRAFT", "READY")).toBe(true);
    expect(canTransition("DRAFT", "SUCCESS")).toBe(false);
  });

  it("transition lanza en transición inválida", () => {
    expect(() => transition("BLOCKED", "READY")).toThrow(/inválida/i);
  });

  it("confirm imposible sin USER_APPROVED", () => {
    expect(
      canConfirm({
        state: "QUOTED",
        quoteExpiresAt: new Date(Date.now() + 60_000),
      }).ok,
    ).toBe(false);
  });

  it("confirm OK con USER_APPROVED y cotización vigente", () => {
    expect(
      canConfirm({
        state: "USER_APPROVED",
        quoteExpiresAt: new Date(Date.now() + 60_000),
      }).ok,
    ).toBe(true);
  });

  it("detecta duplicado SUBMITTED/PENDING/SUCCESS", () => {
    expect(
      hasDuplicateSentPayment(
        [{ collaboratorId: "c1", state: "SUCCESS" }],
        "c1",
      ),
    ).toBe(true);
    expect(
      hasDuplicateSentPayment(
        [{ collaboratorId: "c1", state: "DRAFT" }],
        "c1",
      ),
    ).toBe(false);
  });

  it("UNKNOWN se resuelve leyendo estado real de Belo", () => {
    expect(mapBeloStatus({ status: "success" })).toBe("SUCCESS");
    expect(mapBeloStatus({ status: "awaiting_approval" })).toBe(
      "AWAITING_BELO_APPROVAL",
    );
    expect(
      mapBeloStatus({ status: "failed", approval: "rejected" }),
    ).toBe("FAILED");
    expect(mapBeloStatus({ status: "weird" })).toBe("UNKNOWN");
  });

  it("SUBMITTED puede pasar a UNKNOWN y luego a SUCCESS", () => {
    expect(transition("SUBMITTED", "UNKNOWN")).toBe("UNKNOWN");
    expect(transition("UNKNOWN", "SUCCESS")).toBe("SUCCESS");
  });
});
