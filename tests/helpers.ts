import { vi } from "vitest";
import { createMemorySupabase, resetMemoryStore } from "@/lib/db/memory-supabase";
import { createDemoWorld } from "@/lib/demo/seed";
import { demoConfirmCalls } from "@/lib/demo/adapter";
import {
  getPayment,
  listPaymentsForRun,
  getOrCreatePayrollRun,
} from "@/lib/db/queries";
import { approvePayment, confirmPayment, quoteOf } from "@/lib/engine/executor";
import { limaPeriod } from "@/lib/time";
import { resetRateLimits } from "@/lib/security/guard";

export { createMemorySupabase };

export function freshStore() {
  resetMemoryStore();
  resetRateLimits();
  vi.restoreAllMocks();
}

export async function newDemo(): Promise<string> {
  freshStore();
  return createDemoWorld();
}

export async function runPayments(userId: string) {
  const run = await getOrCreatePayrollRun(userId, limaPeriod());
  return listPaymentsForRun(userId, String(run.id));
}

export async function paymentOf(userId: string, id: string) {
  const row = await getPayment(userId, id);
  if (!row) throw new Error("pago inexistente");
  return row as Record<string, unknown>;
}

/** Autoriza como lo haría la pantalla: con el hash que se ve. */
export async function authorize(userId: string, paymentId: string) {
  const row = await paymentOf(userId, paymentId);
  const quote = quoteOf(row);
  if (!quote) throw new Error("sin cotización");
  await approvePayment({ userId, paymentId, quoteHashSeen: quote.hash });
}

export async function authorizeAndSend(userId: string, paymentId: string) {
  await authorize(userId, paymentId);
  return confirmPayment({ userId, paymentId });
}

export async function confirmCallsOf(userId: string, paymentId: string) {
  const row = await paymentOf(userId, paymentId);
  return row.belo_transaction_id
    ? demoConfirmCalls(userId, String(row.belo_transaction_id))
    : 0;
}

