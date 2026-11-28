import type { Rules } from "./rules.schema";
import { add, d, percentOf, sub } from "@/lib/money";

export type Envelope = "payroll" | "taxes" | "operations" | "free";

export type AllocationSlice = {
  envelope: Envelope;
  amount: string;
  currency: string;
};

/**
 * Separa un cobro en sobres lógicos. No mueve dinero.
 * Redondea a 2 decimales; el resto va a `free`.
 */
export function allocateIncome(
  tx: { amount: string; currency: string },
  rules: Rules,
): AllocationSlice[] {
  const payroll = percentOf(tx.amount, rules.allocation.payroll);
  const taxes = percentOf(tx.amount, rules.allocation.taxes);
  const operations = percentOf(tx.amount, rules.allocation.operations);
  const used = add(add(payroll, taxes), operations);
  let free = sub(tx.amount, used);
  if (d(free).isNegative()) free = "0.00";

  return [
    { envelope: "payroll", amount: payroll, currency: tx.currency },
    { envelope: "taxes", amount: taxes, currency: tx.currency },
    { envelope: "operations", amount: operations, currency: tx.currency },
    { envelope: "free", amount: free, currency: tx.currency },
  ];
}

export const ENVELOPE_LABELS: Record<Envelope, string> = {
  payroll: "Nómina",
  taxes: "Impuestos",
  operations: "Operación",
  free: "Libre",
};
