import { d } from "@/lib/money";

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function debitAmounts(debits: unknown): string[] {
  if (Array.isArray(debits)) {
    return debits.flatMap((item) => {
      if (typeof item === "string") return [item];
      if (item && typeof item === "object" && "amount" in item) {
        const amount = (item as { amount?: unknown }).amount;
        return typeof amount === "string" ? [amount] : [];
      }
      return [];
    });
  }
  if (debits && typeof debits === "object") {
    return Object.values(debits as Record<string, unknown>).flatMap((value) =>
      typeof value === "string" ? [value] : [],
    );
  }
  return [];
}

/** Una transferencia es saliente si el recibo descuenta un monto de esta cuenta. */
export function isOutgoingTransfer(tx: Record<string, unknown>): boolean {
  if (String(tx.type ?? "") !== "transfer") return false;
  const receipt = tx.receipt;
  if (!receipt || typeof receipt !== "object") return false;
  const debits = (receipt as { debits?: unknown }).debits;
  return debitAmounts(debits).some((amount) => {
    try {
      return d(amount).gt(0);
    } catch {
      return false;
    }
  });
}

/** Cobro recibido: depósito, o transferencia que no descuenta saldo de esta cuenta. */
export function isReceivedIncome(tx: Record<string, unknown>): boolean {
  const type = String(tx.type ?? "");
  if (type === "deposit") return true;
  if (type === "transfer") return !isOutgoingTransfer(tx);
  return false;
}

export function asTxList(raw: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(raw)) return raw as Array<Record<string, unknown>>;
  if (raw && typeof raw === "object" && "data" in raw) {
    const data = (raw as { data: unknown }).data;
    if (Array.isArray(data)) return data as Array<Record<string, unknown>>;
  }
  return [];
}

/** Movimientos que pueden armar sobres. Un pago saliente no entra. */
export function transactionsForEnvelopes(
  raw: unknown,
): Array<Record<string, unknown>> {
  return asTxList(raw).filter((tx) => {
    if (!isReceivedIncome(tx)) return false;
    const status = String(tx.status ?? "");
    return !status || status === "success";
  });
}

/**
 * `receipt.counterparty` es un objeto. Nunca se convierte un objeto a texto.
 */
export function counterpartyLabel(tx: Record<string, unknown>): string {
  const receipt =
    tx.receipt && typeof tx.receipt === "object"
      ? (tx.receipt as { counterparty?: unknown })
      : undefined;
  const counterparty = receipt?.counterparty;
  if (counterparty && typeof counterparty === "object") {
    const person = counterparty as { name?: unknown; belotag?: unknown };
    const named = asText(person.name) || asText(person.belotag);
    if (named) return named;
  } else {
    const named = asText(counterparty);
    if (named) return named;
  }
  const metadata =
    tx.metadata && typeof tx.metadata === "object"
      ? (tx.metadata as { address?: unknown })
      : undefined;
  return asText(metadata?.address);
}
