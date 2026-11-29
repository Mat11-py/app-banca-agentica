/**
 * Executor con una cuenta REAL (no demo) y Belo simulado con mocks.
 * Verifica validación de cotizaciones (H9), fallo cerrado y errores de integración.
 * No hay ninguna llamada de red.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const belo = vi.hoisted(() => ({
  previewTransfer: vi.fn(),
  confirmTransfer: vi.fn(),
  getBalances: vi.fn(),
  getTransferNetworks: vi.fn(),
  getTransaction: vi.fn(),
  listTransactions: vi.fn(),
  getDepositAddresses: vi.fn(),
}));

vi.mock("@/lib/belo/tools", () => ({
  beloWrite: {
    previewTransfer: belo.previewTransfer,
    confirmTransfer: belo.confirmTransfer,
  },
  beloRead: {
    getBalances: belo.getBalances,
    getTransferNetworks: belo.getTransferNetworks,
    getTransaction: belo.getTransaction,
    listTransactions: belo.listTransactions,
    getDepositAddresses: belo.getDepositAddresses,
  },
  DemoBlockedError: class DemoBlockedError extends Error {},
}));

import {
  createUser,
  getBeloConnection,
  listAuditForEntity,
  upsertCollaborator,
} from "@/lib/db/queries";
import { approvePayment, confirmPayment, quoteOf, refreshPaymentStatus } from "@/lib/engine/executor";
import { preparePayrollRun } from "@/lib/engine/payroll";
import { freshStore, paymentOf } from "./helpers";

const TX = "11111111-1111-4111-8111-111111111111";
let userId: string;

function goodPreview(over: Record<string, unknown> = {}) {
  return {
    id: TX,
    amount: "700.00",
    currency: "USDT",
    fee: { amount: "0.50", currency: "USDT" },
    exchangeRate: null,
    expiresAt: new Date(Date.now() + 120_000).toISOString(),
    debits: [{ currencyCode: "USDT", amount: "700.50" }],
    ...over,
  };
}

beforeEach(async () => {
  freshStore();
  Object.values(belo).forEach((f) => f.mockReset());
  belo.getBalances.mockResolvedValue([{ currency: "USDT", amount: "5000.00" }]);
  belo.getTransferNetworks.mockResolvedValue({
    data: [
      { addressType: "BELOTAG", available: true, minAmount: "1.00", maxAmount: "50000.00", fee: "0.50" },
    ],
  });
  belo.previewTransfer.mockResolvedValue(goodPreview());
  belo.confirmTransfer.mockResolvedValue({ status: "awaiting_approval" });
  belo.getTransaction.mockResolvedValue({ status: "success", receipt: { ok: true } });
  const user = await createUser("real-fingerprint", "Real");
  userId = user.id;
  await upsertCollaborator(userId, {
    name: "Ana Torres",
    agreedAmount: "700.00",
    currency: "USDT",
    addressType: "BELOTAG",
    address: "@ana.torres",
  });
});

async function prepared() {
  const { payments } = await preparePayrollRun(userId);
  return payments[0];
}

describe("cuenta real con Belo simulado por mocks", () => {
  it("camino feliz: cotiza, autoriza con el hash, envía una vez y termina en SUCCESS", async () => {
    const p = await prepared();
    expect(p.state).toBe("QUOTED");
    expect(belo.previewTransfer).toHaveBeenCalledWith(userId, {
      address: "@ana.torres",
      addressType: "BELOTAG",
      quoteAmount: "700.00",
      currency: "USDT",
    });
    const quote = quoteOf(p)!;
    await approvePayment({ userId, paymentId: String(p.id), quoteHashSeen: quote.hash });
    const sent = await confirmPayment({ userId, paymentId: String(p.id) });
    expect(belo.confirmTransfer).toHaveBeenCalledTimes(1);
    expect(belo.confirmTransfer).toHaveBeenCalledWith(userId, { transactionId: TX });
    expect(sent?.state).toBe("SUCCESS");
  });

  it("H9: importe cotizado distinto → se descarta la cotización y no se puede autorizar", async () => {
    belo.previewTransfer.mockResolvedValue(goodPreview({ amount: "7000.00" }));
    const p = await prepared();
    expect(p.state).toBe("FAILED_PREVIEW");
    const actions = (await listAuditForEntity(userId, String(p.id))).map((e) => e.action);
    expect(actions).toContain("payment.quote_rejected");
    expect(quoteOf(p)).toBeNull();
    await expect(
      approvePayment({ userId, paymentId: String(p.id), quoteHashSeen: "0".repeat(64) }),
    ).rejects.toBeDefined();
  });

  it.each([
    ["moneda distinta", { currency: "USDC", amount: "700.00" }],
    ["destinatario distinto", { address: "@otra.persona" }],
    ["red distinta", { addressType: "TRON" }],
    ["sin débitos", { debits: [] }],
    ["sin vencimiento", { expiresAt: undefined }],
    ["importe ilegible", { amount: "mucho" }],
    ["sin importe", { amount: undefined }],
  ])("H9: cotización con %s → FAILED_PREVIEW", async (_name, over) => {
    belo.previewTransfer.mockResolvedValue(goodPreview(over));
    const p = await prepared();
    expect(p.state).toBe("FAILED_PREVIEW");
  });

  it("H9: la cotización que confirma el destino correcto se marca como verificada", async () => {
    belo.previewTransfer.mockResolvedValue(goodPreview({ address: "@Ana.Torres" }));
    const p = await prepared();
    expect(quoteOf(p)?.destinationConfirmedByBelo).toBe(true);
  });

  it("H9: si no se pueden leer las redes de Belo, se bloquea (nada de valores permisivos)", async () => {
    belo.getTransferNetworks.mockRejectedValue(new Error("timeout"));
    const p = await prepared();
    expect(p.state).toBe("BLOCKED");
    expect(String((p.rule_reasons as string[])[0])).toMatch(/redes de Belo/);
    expect(belo.previewTransfer).not.toHaveBeenCalled();
  });

  it("H9: si no se puede leer el saldo, se bloquea", async () => {
    belo.getBalances.mockRejectedValue(new Error("timeout"));
    const p = await prepared();
    expect(p.state).toBe("BLOCKED");
    expect(belo.previewTransfer).not.toHaveBeenCalled();
  });

  it("H9: una red que Belo no lista para esa moneda bloquea el pago", async () => {
    belo.getTransferNetworks.mockResolvedValue({ data: [] });
    const p = await prepared();
    expect(p.state).toBe("BLOCKED");
  });

  it("error de Belo al confirmar: estado desconocido, se avisa y luego se consulta (sin reintento ciego)", async () => {
    const p = await prepared();
    const quote = quoteOf(p)!;
    await approvePayment({ userId, paymentId: String(p.id), quoteHashSeen: quote.hash });
    belo.confirmTransfer.mockRejectedValue(new Error("socket hang up"));
    await expect(confirmPayment({ userId, paymentId: String(p.id) })).rejects.toMatchObject({
      moneyMoved: true,
      userMessage: expect.stringContaining("a medias"),
    });
    expect((await paymentOf(userId, String(p.id))).state).toBe("UNKNOWN");

    // Consulta posterior: Belo dice que sigue pendiente y luego que terminó.
    belo.getTransaction.mockResolvedValueOnce({ status: "pending" });
    expect((await refreshPaymentStatus(userId, String(p.id)))?.state).toBe("PENDING");
    belo.getTransaction.mockResolvedValueOnce({ status: "success" });
    expect((await refreshPaymentStatus(userId, String(p.id)))?.state).toBe("SUCCESS");
    // Nunca se volvió a llamar a confirmar.
    expect(belo.confirmTransfer).toHaveBeenCalledTimes(1);
  });

  it("un estado desconocido que Belo no aclara se mantiene (no se asume éxito)", async () => {
    const p = await prepared();
    const quote = quoteOf(p)!;
    await approvePayment({ userId, paymentId: String(p.id), quoteHashSeen: quote.hash });
    belo.confirmTransfer.mockRejectedValue(new Error("boom"));
    await confirmPayment({ userId, paymentId: String(p.id) }).catch(() => undefined);
    belo.getTransaction.mockResolvedValue({ status: "quien-sabe" });
    expect((await refreshPaymentStatus(userId, String(p.id)))?.state).toBe("UNKNOWN");
  });

  it("rechazo o vencimiento en la app de Belo → FAILED (no se ejecutó nada)", async () => {
    const p = await prepared();
    const quote = quoteOf(p)!;
    await approvePayment({ userId, paymentId: String(p.id), quoteHashSeen: quote.hash });
    belo.getTransaction.mockResolvedValue({ status: "failed", approval: { status: "expired" } });
    const done = await confirmPayment({ userId, paymentId: String(p.id) });
    expect(done?.state).toBe("FAILED");
  });

  it("cotizar un pago ya bloqueado no llama a Belo", async () => {
    belo.getBalances.mockResolvedValue([{ currency: "USDT", amount: "10.00" }]);
    const p = await prepared();
    expect(p.state).toBe("BLOCKED");
    expect(belo.previewTransfer).not.toHaveBeenCalled();
  });

  it("la conexión real no tiene nada que ver con una cuenta demo", async () => {
    expect(await getBeloConnection(userId)).toBeNull(); // sin tokens guardados en esta prueba
  });
});
