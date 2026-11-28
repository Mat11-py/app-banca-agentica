import { describe, expect, it } from "vitest";
import { counterpartyLabel, transactionsForEnvelopes } from "@/lib/engine/income";

const outgoing = {
  id: "pay-out",
  type: "transfer",
  status: "success",
  amount: "80.00",
  currency: "USDT",
  receipt: {
    counterparty: { name: "Lucía", belotag: "@lucia" },
    debits: [{ currencyCode: "USDT", amount: "80.00" }],
  },
};

const deposit = {
  id: "cash-in",
  type: "deposit",
  status: "success",
  amount: "200.00",
  currency: "USDT",
  receipt: {
    counterparty: { belotag: "@cliente" },
    debits: null,
  },
};

describe("cobros que arman sobres", () => {
  it("un pago saliente con debits no genera sobres", () => {
    const selected = transactionsForEnvelopes({
      data: [outgoing, deposit],
    });
    expect(selected.map((tx) => tx.id)).toEqual(["cash-in"]);
  });

  it("lee el nombre de la contraparte como objeto", () => {
    expect(counterpartyLabel(outgoing)).toBe("Lucía");
    expect(counterpartyLabel(deposit)).toBe("@cliente");
    expect(
      counterpartyLabel({
        type: "deposit",
        receipt: { counterparty: { bank: "Banco" } },
        metadata: { address: "cvu-1" },
      }),
    ).toBe("cvu-1");
  });
});
