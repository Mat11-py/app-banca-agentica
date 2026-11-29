import { readerFor } from "@/lib/belo/gateway";
import { syncIncomingDeposits } from "@/lib/engine/sync-income";
import { syncProjectLedger } from "@/lib/project/ledger";

/**
 * Lee saldos y movimientos, deja listas las propuestas de distribución para
 * los ingresos nuevos y vigila las facturas en moneda local. No mueve dinero
 * ni cambia reglas.
 */
export async function syncNow(userId: string) {
  const reader = await readerFor(userId);
  const [balances, transactions] = await Promise.all([
    reader.getBalances(userId),
    reader.listTransactions(userId, { limit: 20, page: 1 }),
  ]);
  await syncIncomingDeposits(userId, transactions).catch(() => undefined);
  // Ledger del proyecto: propone asignaciones y vincula solo lo hecho desde Reparto.
  await syncProjectLedger(userId, transactions).catch((err) => {
    console.error("[sync/ledger]", err instanceof Error ? err.message : "error");
  });
  // Vigilancia FX: si una factura cumple tus reglas, el agente pide la cotización (no convierte).
  const { monitorFx } = await import("@/lib/liquidity/service");
  await monitorFx(userId).catch(() => undefined);
  return { balances, transactions };
}
