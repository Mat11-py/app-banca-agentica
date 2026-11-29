/**
 * Selecciona el origen de datos de Belo según el tipo de usuario.
 * - Usuario real: MCP de Belo (`beloRead`).
 * - Usuario demo: adaptador simulado independiente (`demoRead`).
 *
 * El tipo de usuario se lee de la base de datos (no del cliente).
 */
import { beloRead } from "@/lib/belo/tools";
import { demoRead } from "@/lib/demo/adapter";
import { isDemoUser } from "@/lib/db/queries";

export type BeloReader = {
  getBalances(userId: string): Promise<Array<{ currency: string; amount: string }>>;
  listTransactions(
    userId: string,
    input?: { limit?: number; page?: number },
  ): Promise<unknown>;
  getTransaction(userId: string, input: { transactionId: string }): Promise<unknown>;
  getTransferNetworks(userId: string, input: { currency: string }): Promise<unknown>;
  getDepositAddresses(userId: string): Promise<unknown>;
};

export async function readerFor(userId: string): Promise<BeloReader> {
  if (await isDemoUser(userId)) {
    return demoRead as unknown as BeloReader;
  }
  return beloRead as unknown as BeloReader;
}
