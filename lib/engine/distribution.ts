/**
 * Distribución proactiva: el agente propone, el usuario decide.
 * Aceptar solo registra la separación lógica en sobres; no mueve dinero
 * ni cambia las reglas.
 */
import {
  decideDistributionProposal,
  getDistributionProposal,
  saveAllocations,
  writeAudit,
} from "@/lib/db/queries";
import type { AllocationSlice } from "@/lib/engine/allocations";
import { PaymentError } from "@/lib/engine/executor";

function slicesOf(row: Record<string, unknown>): AllocationSlice[] {
  const raw = row.slices;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((s) => {
    if (!s || typeof s !== "object") return [];
    const o = s as Record<string, unknown>;
    if (
      typeof o.envelope === "string" &&
      typeof o.amount === "string" &&
      typeof o.currency === "string" &&
      ["payroll", "taxes", "operations", "free"].includes(o.envelope)
    ) {
      return [o as unknown as AllocationSlice];
    }
    return [];
  });
}

export async function decideDistribution(input: {
  userId: string;
  proposalId: string;
  action: "accept" | "dismiss";
}) {
  const { userId, proposalId, action } = input;
  const proposal = await getDistributionProposal(userId, proposalId);
  if (!proposal) throw new PaymentError("No encontré esa propuesta de distribución.");

  const decided = await decideDistributionProposal(
    userId,
    proposalId,
    action === "accept" ? "accepted" : "dismissed",
  );
  if (!decided) {
    throw new PaymentError(
      "Esa propuesta ya se decidió.",
      "Actualiza la pantalla para ver el estado actual.",
    );
  }
  if (action === "accept") {
    await saveAllocations({
      userId,
      sourceTransactionId: String(decided.source_transaction_id),
      ruleVersion: Number(decided.rule_version ?? 0),
      slices: slicesOf(decided),
    });
  }
  await writeAudit({
    userId,
    actor: "user",
    action: action === "accept" ? "distribution.accepted" : "distribution.dismissed",
    entityId: proposalId,
    payload: {
      sourceTransactionId: decided.source_transaction_id,
      amount: String(decided.amount),
      currency: decided.currency,
    },
  });
  return decided;
}
