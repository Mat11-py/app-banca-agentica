import { allocateIncome } from "@/lib/engine/allocations";
import { DEFAULT_RULES } from "@/lib/engine/default-rules";
import { RulesSchema } from "@/lib/engine/rules.schema";
import {
  getActiveRules,
  getAgencyProfile,
  saveAllocations,
  upsertIncomeTag,
} from "@/lib/db/queries";

function asTxList(raw: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(raw)) return raw as Array<Record<string, unknown>>;
  if (raw && typeof raw === "object" && "data" in raw) {
    const data = (raw as { data: unknown }).data;
    if (Array.isArray(data)) return data as Array<Record<string, unknown>>;
  }
  return [];
}

function txAmount(tx: Record<string, unknown>): string | null {
  const candidates = [tx.amount, tx.netAmount, (tx.receipt as { netAmount?: string } | undefined)?.netAmount];
  for (const c of candidates) {
    if (typeof c === "string" && /^\d+(\.\d+)?$/.test(c)) return c;
  }
  return null;
}

/** Detecta cobros (deposit) y arma sobres + etiqueta de cliente. */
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
  const clients = Array.isArray(profile?.clients)
    ? (profile!.clients as string[])
    : [];

  const txs = asTxList(transactionsRaw).filter((tx) => {
    const type = String(tx.type ?? "");
    return type === "deposit" || type === "transfer";
  });

  for (const tx of txs) {
    const id = typeof tx.id === "string" ? tx.id : null;
    const amount = txAmount(tx);
    const currency = typeof tx.currency === "string" ? tx.currency : null;
    if (!id || !amount || !currency) continue;

    const status = String(tx.status ?? "");
    if (status && status !== "success") continue;

    const slices = allocateIncome({ amount, currency }, rules);
    await saveAllocations({
      userId,
      sourceTransactionId: id,
      ruleVersion,
      slices,
    });

    const counterparty =
      (tx.receipt as { counterparty?: string } | undefined)?.counterparty ??
      (typeof tx.metadata === "object" && tx.metadata
        ? String((tx.metadata as { counterparty?: string }).counterparty ?? "")
        : "");
    const match =
      clients.find((c) =>
        counterparty.toLowerCase().includes(String(c).toLowerCase()),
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
