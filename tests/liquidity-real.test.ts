/**
 * Liquidez con una cuenta REAL (no demo) y Belo simulado por mocks.
 * Verifica el contrato de belo_preview_swap / belo_confirm_swap, la
 * verificación de cotizaciones (falla cerrada) y que los rendimientos reales
 * sean de solo lectura. Sin red: la API pública de precios también se simula.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const belo = vi.hoisted(() => ({
  previewSwap: vi.fn(),
  confirmSwap: vi.fn(),
  previewTransfer: vi.fn(),
  confirmTransfer: vi.fn(),
  getBalances: vi.fn(),
  getTransferNetworks: vi.fn(),
  getTransaction: vi.fn(),
  listTransactions: vi.fn(),
  getDepositAddresses: vi.fn(),
  listVaults: vi.fn(),
}));

vi.mock("@/lib/belo/tools", () => ({
  beloWrite: {
    previewSwap: belo.previewSwap,
    confirmSwap: belo.confirmSwap,
    previewTransfer: belo.previewTransfer,
    confirmTransfer: belo.confirmTransfer,
  },
  beloRead: {
    getBalances: belo.getBalances,
    getTransferNetworks: belo.getTransferNetworks,
    getTransaction: belo.getTransaction,
    listTransactions: belo.listTransactions,
    getDepositAddresses: belo.getDepositAddresses,
    listVaults: belo.listVaults,
  },
  DemoBlockedError: class DemoBlockedError extends Error {},
}));

import { createUser, listAuditForEntity } from "@/lib/db/queries";
import { approveFxConversion, confirmFxConversion, refreshFxConversion } from "@/lib/engine/executor";
import { createObligation, getConversion, listConversions, saveLiquiditySettings } from "@/lib/liquidity/queries";
import { loadFxOverview, monitorFx, proposeYieldAllocation, presentConversion } from "@/lib/liquidity/service";
import { loadYieldInfo } from "@/lib/liquidity/sources";
import { limaDatePlus } from "@/lib/demo/seed";
import { freshStore } from "./helpers";

const TX = "22222222-2222-4222-8222-222222222222";
let userId: string;

// Extracto real de https://api.belo.app/public/price (consultado durante la implementación).
const PUBLIC_PRICES = [
  { pairCode: "USDT/PERt", bid: "3.4", ask: "3.5714285714285714284", spread: "4.7999999999999999954" },
  { pairCode: "USDT/ARGt", bid: "1732.99", ask: "1750.99", spread: "1.0279840091376356368" },
];

function mockPrices(rows: unknown[] | null) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    if (!rows) return new Response("fail", { status: 503 });
    return new Response(JSON.stringify(rows), { status: 200, headers: { "content-type": "application/json" } });
  });
}

function swapPreview(over: Record<string, unknown> = {}) {
  return {
    id: TX,
    price: "3.4",
    expiresAt: new Date(Date.now() + 40_000).toISOString(),
    debits: [{ currencyCode: "USDT", amount: "590.00" }],
    credits: [{ currencyCode: "PERt", amount: "2000.00" }],
    ...over,
  };
}

beforeEach(async () => {
  freshStore();
  Object.values(belo).forEach((f) => f.mockReset());
  mockPrices(PUBLIC_PRICES);
  belo.getBalances.mockResolvedValue([{ currency: "USDT", amount: "5000.00" }]);
  belo.listVaults.mockResolvedValue({ data: [] });
  belo.previewSwap.mockResolvedValue(swapPreview());
  belo.confirmSwap.mockResolvedValue({ status: "awaiting_approval" });
  belo.getTransaction.mockResolvedValue({ status: "success" });
  userId = (await createUser("real-liquidez", "Real")).id;
  await saveLiquiditySettings(userId, {
    fxRules: {
      rules: [
        {
          currency: "PEN",
          fundingCurrency: "USDT",
          maxCoverage: "1000.00",
          targetRate: "3.35",
          maxSpreadPct: "5",
          startDaysBefore: 10,
          deadlineDaysBefore: 2,
        },
      ],
    },
  });
  await createObligation({ userId, description: "Proveedor Lima", currency: "PEN", amount: "2000.00", dueDate: limaDatePlus(5) });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("FX real: contrato con Belo", () => {
  it("usa la referencia pública de Belo y cotiza con el contrato documentado de belo_preview_swap", async () => {
    const fx = await loadFxOverview(userId);
    expect(fx.referenceSource).toBe("belo_public");
    expect(fx.next?.reference).toMatchObject({ pair: "USDT/PERt", bid: "3.4", source: "belo_public" });
    await monitorFx(userId);
    expect(belo.previewSwap).toHaveBeenCalledWith(userId, {
      pairCode: "USDT/PERt",
      quoteAmount: "2000.00",
      quoteCurrency: "PERt",
      type: "SELL",
    });
    const [c] = await listConversions(userId);
    expect(presentConversion(c)).toMatchObject({ state: "QUOTED", fromAmount: "590.00", toAmount: "2000.00", effectiveRate: "3.3898" });
  });

  it("aprobar y confirmar llama a belo_confirm_swap una vez con el id de la cotización", async () => {
    await monitorFx(userId);
    const v = presentConversion((await listConversions(userId))[0]);
    await approveFxConversion({ userId, conversionId: v.id, quoteHashSeen: v.quoteHash! });
    const done = await confirmFxConversion({ userId, conversionId: v.id });
    expect(belo.confirmSwap).toHaveBeenCalledTimes(1);
    expect(belo.confirmSwap).toHaveBeenCalledWith(userId, { transactionId: TX });
    expect(done?.state).toBe("SUCCESS");
  });

  it.each([
    ["patas sin moneda reconocible", { debits: [{ amount: "590.00" }], credits: [{ amount: "2000.00" }] }],
    ["entrega otro importe", { credits: [{ currencyCode: "PERt", amount: "1500.00" }] }],
    ["patas ambiguas", { debits: [{ currencyCode: "USDT", amount: "590.00" }, { currencyCode: "USDT", amount: "10.00" }] }],
    ["sin vencimiento", { expiresAt: undefined }],
    ["ya vencida", { expiresAt: new Date(Date.now() - 1000).toISOString() }],
    ["sin id", { id: undefined }],
  ])("cotización con %s: se descarta (falla cerrada) y no se puede aprobar", async (_n, over) => {
    belo.previewSwap.mockResolvedValue(swapPreview(over));
    await monitorFx(userId);
    const [c] = await listConversions(userId);
    expect(c.state).toBe("FAILED_PREVIEW");
    expect((await loadFxOverview(userId)).proposal).toBeNull();
  });

  it("error desconocido al confirmar: estado desconocido, se consulta a Belo y nunca se reintenta", async () => {
    await monitorFx(userId);
    const v = presentConversion((await listConversions(userId))[0]);
    await approveFxConversion({ userId, conversionId: v.id, quoteHashSeen: v.quoteHash! });
    belo.confirmSwap.mockRejectedValue(new Error("socket hang up"));
    await expect(confirmFxConversion({ userId, conversionId: v.id })).rejects.toMatchObject({ moneyMoved: true });
    expect((await getConversion(userId, v.id))?.state).toBe("UNKNOWN");
    belo.getTransaction.mockResolvedValueOnce({ status: "pending" });
    expect((await refreshFxConversion(userId, v.id))?.state).toBe("PENDING");
    belo.getTransaction.mockResolvedValueOnce({ status: "success" });
    expect((await refreshFxConversion(userId, v.id))?.state).toBe("SUCCESS");
    expect(belo.confirmSwap).toHaveBeenCalledTimes(1);
    const audit = (await listAuditForEntity(userId, v.id)).map((e) => e.action);
    expect(audit).toEqual(expect.arrayContaining(["fx.confirm_error", "fx.succeeded"]));
  });

  it("rechazo en la app de Belo: FAILED, no ejecutó nada", async () => {
    await monitorFx(userId);
    const v = presentConversion((await listConversions(userId))[0]);
    await approveFxConversion({ userId, conversionId: v.id, quoteHashSeen: v.quoteHash! });
    belo.getTransaction.mockResolvedValue({ status: "failed", approval: { status: "rejected" } });
    expect((await confirmFxConversion({ userId, conversionId: v.id }))?.state).toBe("FAILED");
  });

  it("el spread real de USDT/PERt (4,8 %) supera un máximo de 3 %: no se convierte", async () => {
    await saveLiquiditySettings(userId, {
      fxRules: {
        rules: [{ currency: "PEN", fundingCurrency: "USDT", maxCoverage: "1000.00", targetRate: "3.35", maxSpreadPct: "3", startDaysBefore: 10, deadlineDaysBefore: 2 }],
      },
    });
    const fx = await loadFxOverview(userId);
    expect(fx.next?.evaluation.status).toBe("spread_too_high");
    await monitorFx(userId);
    expect(belo.previewSwap).not.toHaveBeenCalled();
  });

  it("moneda que Belo no publica: indisponible", async () => {
    mockPrices([PUBLIC_PRICES[1]]); // sin USDT/PERt
    const fx = await loadFxOverview(userId);
    // Sigue siendo exposición (se muestra como próximo vencimiento), pero no se puede cubrir aquí.
    expect(fx.next?.evaluation.status).toBe("unsupported");
    expect(fx.next?.evaluation.reasons[0]).toMatch(/Belo no ofrece esta conversión/);
    await monitorFx(userId);
    expect(belo.previewSwap).not.toHaveBeenCalled();
  });

  it("sin la API de precios no hay referencia: no se prepara nada", async () => {
    mockPrices(null);
    const fx = await loadFxOverview(userId);
    expect(fx.obligations[0].evaluation.status).toBe("unsupported");
    await monitorFx(userId);
    expect(belo.previewSwap).not.toHaveBeenCalled();
  });
});

describe("Rendimiento real: solo lectura", () => {
  it("lee la tasa del saldo y las bóvedas de Belo; no puede mover dinero", async () => {
    belo.getBalances.mockResolvedValue([
      { currency: "USDT", amount: "5000.00", yield: { rate: "5.00" } },
      { currency: "ARGt", amount: "10.00" },
    ]);
    belo.listVaults.mockResolvedValue({
      data: [{ id: "1295", currencyCode: "USDT", balance: "300.00", rate: "4.50%", isYieldActive: true, details: { name: "Impuestos" } }],
    });
    const info = await loadYieldInfo(userId);
    expect(info.status).toBe("ok");
    if (info.status !== "ok") return;
    expect(info.simulated).toBe(false);
    expect(info.products).toEqual([
      expect.objectContaining({ kind: "balance", currency: "USDT", rate: "5.00", rateSource: "belo", canMove: false }),
      expect.objectContaining({ kind: "vault", name: "Bóveda: Impuestos", rate: "4.50", held: "300.00", canMove: false, terms: expect.objectContaining({ maxHours: null }) }),
    ]);
    // Una moneda sin `yield` no paga rendimiento: no se lista como 0 %.
    expect(info.products.some((p) => p.currency === "ARGt")).toBe(false);
    await expect(proposeYieldAllocation(userId)).rejects.toMatchObject({
      userMessage: expect.stringContaining("Belo no permite que Reparto mueva dinero"),
    });
  });

  it("si la API de rendimientos falla, se informa indisponibilidad", async () => {
    belo.getBalances.mockRejectedValue(new Error("timeout"));
    const info = await loadYieldInfo(userId);
    expect(info).toMatchObject({ status: "unavailable", message: expect.stringContaining("No pude consultar los rendimientos") });
  });
});
