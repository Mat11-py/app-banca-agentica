import {
  getOrCreatePayrollRun,
  listPaymentsForUser,
} from "@/lib/db/queries";
import { presentPayment, type PaymentView } from "@/lib/engine/present";
import { limaPeriod } from "@/lib/time";

function order(a: PaymentView, b: PaymentView) {
  if (a.kind !== b.kind) return a.kind === "payroll" ? -1 : 1;
  return a.recipient.localeCompare(b.recipient, "es");
}

/** Pagos de la corrida del mes (nómina y propuestas del agente). */
export async function loadRunViews(
  userId: string,
  period = limaPeriod(),
): Promise<PaymentView[]> {
  const run = await getOrCreatePayrollRun(userId, period);
  const rows = await listPaymentsForUser(userId, 300);
  return rows
    .filter((r) => String(r.run_id) === String(run.id))
    .map((r) => presentPayment(r))
    .sort(order);
}

/** Todo el historial de pagos, el más reciente primero. */
export async function loadAllViews(userId: string): Promise<PaymentView[]> {
  const rows = await listPaymentsForUser(userId, 300);
  return rows.map((r) => presentPayment(r));
}

export type ActivityBucket = "done" | "pending" | "blocked" | "rejected";

export function activityBucket(state: string): ActivityBucket {
  switch (state) {
    case "SUCCESS":
      return "done";
    case "BLOCKED":
    case "FAILED_PREVIEW":
      return "blocked";
    case "CANCELLED":
    case "FAILED":
      return "rejected";
    default:
      return "pending";
  }
}
