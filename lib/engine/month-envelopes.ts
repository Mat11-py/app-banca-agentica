import type { Rules } from "@/lib/engine/rules.schema";
import type { Envelope } from "@/lib/engine/allocations";
import { add, d, sub } from "@/lib/money";
import { isInLimaPeriod } from "@/lib/time";

const ENVELOPES: Envelope[] = ["payroll", "taxes", "operations", "free"];

export type EnvelopeLine = { currency: string; amount: string };

function shareText(value: string): string {
  const trimmed = value.trim();
  if (!trimmed.includes(".")) return trimmed;
  return trimmed.replace(/0+$/, "").replace(/\.$/, "");
}

export function envelopeShareLabel(rules: Rules, envelope: Envelope): string {
  if (envelope === "free") {
    const rest = d("100")
      .minus(d(rules.allocation.payroll))
      .minus(d(rules.allocation.taxes))
      .minus(d(rules.allocation.operations));
    const text = rest.isNegative() ? "0" : shareText(rest.toFixed(2));
    return `${text}% de cada cobro`;
  }
  return `${shareText(rules.allocation[envelope])}% de cada cobro`;
}

export function envelopeBalances(input: {
  allocations: Array<{
    envelope: string;
    amount: string;
    currency: string;
    createdAt: string;
  }>;
  successPayroll: Array<{ amount: string; currency: string }>;
  period: string;
}): Record<Envelope, EnvelopeLine[]> {
  const totals = new Map<string, string>();

  for (const row of input.allocations) {
    if (!ENVELOPES.includes(row.envelope as Envelope)) continue;
    if (!isInLimaPeriod(row.createdAt, input.period)) continue;
    const key = `${row.envelope}\u0000${row.currency}`;
    totals.set(key, add(totals.get(key) ?? "0.00", row.amount));
  }

  for (const payment of input.successPayroll) {
    const key = `payroll\u0000${payment.currency}`;
    if (!totals.has(key)) continue;
    let next = sub(totals.get(key) ?? "0.00", payment.amount);
    if (d(next).isNegative()) next = "0.00";
    totals.set(key, next);
  }

  const grouped: Record<Envelope, EnvelopeLine[]> = {
    payroll: [],
    taxes: [],
    operations: [],
    free: [],
  };
  for (const [key, amount] of totals) {
    const [envelope, currency] = key.split("\u0000") as [Envelope, string];
    grouped[envelope].push({ currency, amount });
  }
  return grouped;
}
