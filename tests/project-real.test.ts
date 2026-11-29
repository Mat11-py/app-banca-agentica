/**
 * Separación demo/producción en el flujo de proyecto: una cuenta REAL usa Belo
 * (simulado con mocks, sin red) y nunca el adaptador demo; nada se ejecuta solo.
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
  beloWrite: { previewTransfer: belo.previewTransfer, confirmTransfer: belo.confirmTransfer },
  beloRead: {
    getBalances: belo.getBalances,
    getTransferNetworks: belo.getTransferNetworks,
    getTransaction: belo.getTransaction,
    listTransactions: belo.listTransactions,
    getDepositAddresses: belo.getDepositAddresses,
  },
  DemoBlockedError: class DemoBlockedError extends Error {},
}));

import { activateRules, createUser, upsertCollaborator } from "@/lib/db/queries";
import { demoWrite } from "@/lib/demo/adapter";
import { PROJECT_DEMO_RULES } from "@/lib/demo/project-seed";
import { syncNow } from "@/lib/engine/sync";
import { decideLedger } from "@/lib/project/ledger";
import { confirmPolicy, interpretPolicy } from "@/lib/project/policy-service";
import { listLedger } from "@/lib/project/queries";
import { acceptSettlement, loadDraftSettlement, prepareSettlement } from "@/lib/project/settlement";
import { saveProjectSetup } from "@/lib/project/setup";
import { freshStore } from "./helpers";

const DEPOSIT = "22222222-2222-4222-8222-222222222222";
const PREVIEW = "33333333-3333-4333-8333-333333333333";
let userId: string;

beforeEach(async () => {
  freshStore();
  Object.values(belo).forEach((f) => f.mockReset());
  belo.getBalances.mockResolvedValue([{ currency: "USDT", amount: "8000.00" }]);
  belo.listTransactions.mockResolvedValue({
    data: [
      {
        id: DEPOSIT,
        type: "deposit",
        status: "success",
        amount: "5000.00",
        currency: "USDT",
        receipt: { counterparty: { name: "Acme Corp" } },
        createdAt: new Date().toISOString(),
      },
    ],
  });
  belo.getTransferNetworks.mockResolvedValue({
    data: [{ addressType: "BELOTAG", available: true, minAmount: "1.00", maxAmount: "50000.00", fee: "0.50" }],
  });
  belo.previewTransfer.mockResolvedValue({
    id: PREVIEW,
    amount: "1200.00",
    currency: "USDT",
    fee: { amount: "0.50", currency: "USDT" },
    expiresAt: new Date(Date.now() + 120_000).toISOString(),
    debits: [{ currencyCode: "USDT", amount: "1200.50" }],
  });
  const user = await createUser("real-project", "Agencia real");
  userId = user.id;
  await activateRules({ userId, rawText: "reglas", rules: PROJECT_DEMO_RULES });
  const ana = await upsertCollaborator(userId, {
    name: "Ana",
    agreedAmount: "1200.00",
    currency: "USDT",
    addressType: "BELOTAG",
    address: "$ana_ux",
  });
  await saveProjectSetup(userId, {
    name: "Portal Web",
    clientName: "Acme Corp",
    budget: "5000",
    targetMarginPct: "30",
    members: [{ collaboratorId: ana.id, payModel: "per_deliverable", deliverables: [{ name: "Diseño UX", amount: "1200" }] }],
  });
  const d = await interpretPolicy(userId, {
    text: "Máximo 60% del cobro en costos de equipo; apartar 15% para reserva fiscal",
  });
  await confirmPolicy(userId, d.draftId!, d.hash!);
});

describe("cuenta real: el proyecto usa Belo, nunca el adaptador demo", () => {
  it("cobro de Belo → propuesta (no se asigna sola) → confirmar → liquidar → cotización con Belo", async () => {
    const demoPreview = vi.spyOn(demoWrite, "previewTransfer");
    await syncNow(userId);
    const income = (await listLedger(userId)).find((e) => e.beloTxId === DEPOSIT)!;
    expect(income).toMatchObject({ status: "proposed", source: "client_match", category: "INCOME" });

    // Sin el cobro confirmado no hay con qué pagar: la línea queda bloqueada.
    await prepareSettlement(userId, { report: "Ana entregó el diseño UX" });
    expect((await loadDraftSettlement(userId))!.lines[0].reasons[0]).toContain("Todavía no hay cobros confirmados");

    await decideLedger(userId, income.id, { action: "confirm" });
    await prepareSettlement(userId, { report: "Ana entregó el diseño UX" });
    const plan = (await loadDraftSettlement(userId))!;
    expect(plan.lines[0]).toMatchObject({ status: "READY", amount: "1200.00" });

    const { payments } = await acceptSettlement(userId, plan.id, plan.hash);
    expect(payments[0]).toMatchObject({ state: "QUOTED", amount: "1200.00" });
    expect(belo.previewTransfer).toHaveBeenCalledTimes(1);
    expect(belo.confirmTransfer).not.toHaveBeenCalled();
    expect(demoPreview).not.toHaveBeenCalled();
  });
});
