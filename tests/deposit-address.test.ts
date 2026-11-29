import { describe, expect, it } from "vitest";
import { pickDepositAddress } from "@/lib/belo/tools";

describe("pickDepositAddress", () => {
  it("lee value dentro de data y no depende del orden", () => {
    const raw = {
      data: [
        { currencyCode: "USDT", network: "tron", value: "T-usdt" },
        { currencyCode: "ARS", network: "cvu", value: "00000031000999" },
        { currencyCode: "BTC", network: "bitcoin", value: "bc1-demo" },
      ],
    };
    const reversed = { data: [...raw.data].reverse() };
    expect(pickDepositAddress(raw)).toBe("00000031000999");
    expect(pickDepositAddress(reversed)).toBe(pickDepositAddress(raw));
  });

  it("acepta el campo address si value no está", () => {
    expect(
      pickDepositAddress([{ currency: "ETH", network: "ethereum", address: "0xabc" }]),
    ).toBe("0xabc");
  });

  it("devuelve null si no hay dirección", () => {
    expect(pickDepositAddress({ data: [] })).toBeNull();
    expect(pickDepositAddress({ data: [{ currencyCode: "USDT" }] })).toBeNull();
  });
});
