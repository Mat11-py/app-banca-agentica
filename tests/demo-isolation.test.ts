/**
 * Aislamiento absoluto del modo demo: ninguna operación demo puede llegar a Belo.
 */
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const real = vi.hoisted(() => ({
  openBeloSession: vi.fn(() => {
    throw new Error("SE LLAMÓ A BELO REAL");
  }),
  callBeloTool: vi.fn(() => {
    throw new Error("SE LLAMÓ A BELO REAL");
  }),
}));

vi.mock("@/lib/belo/client", () => ({
  openBeloSession: real.openBeloSession,
  callBeloTool: real.callBeloTool,
}));

import { beloRead, beloWrite, DemoBlockedError } from "@/lib/belo/tools";
import { demoDecideApproval } from "@/lib/demo/adapter";
import { listCollaborators } from "@/lib/db/queries";
import { loadCash } from "@/lib/engine/context";
import { confirmPayment, quoteOf, refreshPaymentStatus } from "@/lib/engine/executor";
import { preparePayrollRun } from "@/lib/engine/payroll";
import { proposePayment } from "@/lib/engine/propose";
import { runAgent } from "@/lib/agent";
import { authorize, newDemo, paymentOf } from "./helpers";

let userId: string;

beforeEach(async () => {
  real.openBeloSession.mockClear();
  real.callBeloTool.mockClear();
  userId = await newDemo();
});

describe("el modo demo jamás llega a Belo", () => {
  it("un ciclo completo (preparar, proponer, autorizar, enviar, decidir) no abre ninguna sesión real", async () => {
    const confirmSpy = vi.spyOn(beloWrite, "confirmTransfer");
    const previewSpy = vi.spyOn(beloWrite, "previewTransfer");

    const { payments } = await preparePayrollRun(userId);
    for (const p of payments) {
      expect(quoteOf(p)).not.toBeNull();
      await authorize(userId, String(p.id));
      await confirmPayment({ userId, paymentId: String(p.id) });
      await demoDecideApproval(userId, String((await paymentOf(userId, String(p.id))).belo_transaction_id), "approve");
      const done = await refreshPaymentStatus(userId, String(p.id));
      expect(done?.state).toBe("SUCCESS");
    }
    await proposePayment(userId, { collaborator: "Ana", amount: "100" });
    await runAgent({
      userId,
      messages: [{ role: "user", content: "Organiza los ingresos y prepara los pagos de este mes" }],
    });
    await loadCash(userId);

    expect(real.openBeloSession).not.toHaveBeenCalled();
    expect(real.callBeloTool).not.toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(previewSpy).not.toHaveBeenCalled();
  });

  it("Liquidez completa (FX y rendimiento) en demo no abre ninguna sesión real", async () => {
    const swapConfirm = vi.spyOn(beloWrite, "confirmSwap");
    const swapPreview = vi.spyOn(beloWrite, "previewSwap");
    const { loadLiquidityPage } = await import("@/lib/liquidity/view");
    const { approveFxConversion, confirmFxConversion, refreshFxConversion } = await import("@/lib/engine/executor");
    const { demoAddIncome } = await import("@/lib/demo/adapter");
    const { syncNow } = await import("@/lib/engine/sync");
    const svc = await import("@/lib/liquidity/service");

    const page = await loadLiquidityPage(userId);
    const p = page.fx.proposal!;
    await approveFxConversion({ userId, conversionId: p.id, quoteHashSeen: p.quoteHash! });
    const sent = await confirmFxConversion({ userId, conversionId: p.id });
    await demoDecideApproval(userId, String(sent?.belo_transaction_id), "approve");
    expect((await refreshFxConversion(userId, p.id))?.state).toBe("SUCCESS");

    await demoAddIncome(userId, { amount: "6000.00", currency: "USDT", counterparty: "Acme" });
    await syncNow(userId);
    const move = await svc.proposeYieldAllocation(userId);
    await svc.approveYieldMove({ userId, moveId: String(move.id), termsHashSeen: String(move.terms_hash) });
    const redeem = await svc.proposeYieldRedemption(userId);
    await svc.approveYieldMove({ userId, moveId: String(redeem.id), termsHashSeen: String(redeem.terms_hash) });
    await svc.settleDemoRedemption(userId, String(redeem.id));

    expect(real.openBeloSession).not.toHaveBeenCalled();
    expect(real.callBeloTool).not.toHaveBeenCalled();
    expect(swapConfirm).not.toHaveBeenCalled();
    expect(swapPreview).not.toHaveBeenCalled();
    await expect(
      beloWrite.confirmSwap(userId, { transactionId: "11111111-1111-4111-8111-111111111111" }),
    ).rejects.toBeInstanceOf(DemoBlockedError);
  });

  it("aunque se intente a la fuerza, el cliente real rechaza a un usuario demo", async () => {
    await expect(beloWrite.confirmTransfer(userId, { transactionId: "11111111-1111-4111-8111-111111111111" })).rejects.toBeInstanceOf(DemoBlockedError);
    await expect(beloWrite.previewTransfer(userId, { address: "@x", addressType: "BELOTAG", quoteAmount: "1.00", currency: "USDT" })).rejects.toBeInstanceOf(DemoBlockedError);
    await expect(beloRead.getBalances(userId)).rejects.toBeInstanceOf(DemoBlockedError);
    expect(real.openBeloSession).not.toHaveBeenCalled();
  });

  it("el código del adaptador demo no importa ni nombra herramientas reales de Belo", () => {
    const dir = path.resolve(__dirname, "../lib/demo");
    for (const file of fs.readdirSync(dir)) {
      const text = fs
        .readFileSync(path.join(dir, file), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      expect(text, file).not.toMatch(/belo\/tools|belo\/client|beloWrite|beloRead|openBeloSession|callBeloTool/);
      expect(text, file).not.toMatch(/belo_confirm_transfer|belo_preview_transfer/);
    }
    const gateway = fs.readFileSync(path.resolve(__dirname, "../lib/belo/gateway.ts"), "utf8");
    expect(gateway).toMatch(/isDemoUser/);
  });

  it("solo executor.ts importa beloWrite (ningún otro módulo puede ejecutar dinero)", () => {
    const roots = ["app", "lib", "components"].map((d) => path.resolve(__dirname, "..", d));
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name)) {
          const text = fs.readFileSync(full, "utf8");
          if (/import\s*\{[^}]*beloWrite[^}]*\}\s*from/.test(text)) {
            offenders.push(path.relative(path.resolve(__dirname, ".."), full).replaceAll("\\", "/"));
          }
        }
      }
    };
    roots.forEach(walk);
    expect(offenders).toEqual(["lib/engine/executor.ts"]);
  });

  it("las respuestas del adaptador se identifican como simuladas", async () => {
    const { demoRead } = await import("@/lib/demo/adapter");
    const tx = (await demoRead.listTransactions(userId)) as { simulated: boolean; data: Array<{ simulated: boolean }> };
    expect(tx.simulated).toBe(true);
    expect(tx.data.every((t) => t.simulated)).toBe(true);
  });

  it("los datos demo no se mezclan con los de otro usuario", async () => {
    const other = await (await import("@/lib/demo/seed")).createDemoWorld();
    const mine = await listCollaborators(userId);
    const theirs = await listCollaborators(other);
    expect(mine.map((c) => c.id)).not.toEqual(expect.arrayContaining(theirs.map((c) => c.id)));
    await preparePayrollRun(userId);
    const cash = await loadCash(other);
    expect(cash.cash?.corridaReservada).toBe("0.00");
  });
});
