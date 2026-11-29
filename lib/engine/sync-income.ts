import { allocateIncome } from "@/lib/engine/allocations";
import { DEFAULT_RULES } from "@/lib/engine/default-rules";
import {
  counterpartyLabel,
  isOutgoingTransfer,
  transactionsForEnvelopes,
} from "@/lib/engine/income";
import { RulesSchema } from "@/lib/engine/rules.schema";
import {
  createDistributionProposal,
  deleteIncomeForTransaction,
  getActiveRules,
  getAgencyProfile,
  listAllocations,
  upsertIncomeTag,
} from "@/lib/db/queries";

function txAmount(tx: Record<string, unknown>): string | null {
  const receipt = tx.receipt as { netAmount?: unknown } | undefined;
  const candidates = [tx.amount, tx.netAmount, receipt?.netAmount];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && /^\d+(\.\d+)?$/.test(candidate)) {
      return candidate;
    }
  }
  return null;
}

function txCurrency(tx: Record<string, unknown>): string | null {
  if (typeof tx.currency === "string" && tx.currency) return tx.currency;
  if (typeof tx.currencyCode === "string" && tx.currencyCode) {
    return tx.currencyCode;
  }
  return null;
}

/**
 * Detecta cobros recibidos, etiqueta al cliente y PROPONE una distribución.
 * El agente no aplica nada por su cuenta: la propuesta espera la decisión del usuario.
 */
export async function syncIncomingDeposits(
  userId: string,
  transactionsRaw: unknown,
) {
  const active = await getActiveRules(userId);
  const rules = active?.rules
    ? RulesSchema.parse(active.rules)
    : DEFAULT_RULES;
  const ruleVersion = Number(active?.version ?? 0);
  const profile = await getAgencyProfile(userId);
  const alreadyDistributed = new Set(
    (await listAllocations(userId)).map((a) => String(a.source_transaction_id)),
  );
  const clients = Array.isArray(profile?.clients)
    ? (profile!.clients as string[])
    : [];

  const listed = Array.isArray(transactionsRaw)
    ? transactionsRaw
    : transactionsRaw &&
        typeof transactionsRaw === "object" &&
        "data" in transactionsRaw &&
        Array.isArray((transactionsRaw as { data: unknown }).data)
      ? ((transactionsRaw as { data: unknown[] }).data as Array<
          Record<string, unknown>
        >)
      : [];

  for (const tx of listed) {
    if (!tx || typeof tx !== "object") continue;
    const id = typeof tx.id === "string" ? tx.id : null;
    if (!id) continue;
    if (String(tx.status ?? "") && String(tx.status) !== "success") continue;
    if (isOutgoingTransfer(tx)) {
      await deleteIncomeForTransaction(userId, id);
    }
  }

  for (const tx of transactionsForEnvelopes(transactionsRaw)) {
    const id = typeof tx.id === "string" ? tx.id : null;
    const amount = txAmount(tx);
    const currency = txCurrency(tx);
    if (!id || !amount || !currency) continue;

    const slices = allocateIncome({ amount, currency }, rules);
    if (!alreadyDistributed.has(id)) {
      await createDistributionProposal({
        userId,
        sourceTransactionId: id,
        amount,
        currency,
        slices,
        ruleVersion,
      });
    }

    const counterparty = counterpartyLabel(tx);
    const match =
      clients.find((client) =>
        counterparty.toLowerCase().includes(String(client).toLowerCase()),
      ) ?? (counterparty || null);

    await upsertIncomeTag({
      userId,
      transactionId: id,
      clientName: match,
      amount,
      currency,
    });
  }
}
