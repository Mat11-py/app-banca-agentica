import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { MovimientosClient } from "@/components/MovimientosClient";
import { beloRead } from "@/lib/belo/tools";
import { getBeloConnection, getSupabasePayments } from "@/lib/db/queries";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

async function listAppPayments(userId: string) {
  try {
    return await getSupabasePayments(userId);
  } catch {
    return [];
  }
}

export default async function MovimientosPage() {
  const session = await getSession();
  if (!session) redirect("/");
  const connection = await getBeloConnection(session.userId);
  if (!connection) redirect("/");

  let items: Array<Record<string, unknown>> = [];
  try {
    const raw = await beloRead.listTransactions(session.userId, {
      limit: 40,
      page: 1,
    });
    if (Array.isArray(raw)) items = raw as Array<Record<string, unknown>>;
    else if (raw && typeof raw === "object" && "data" in raw) {
      items = (raw as { data: Array<Record<string, unknown>> }).data ?? [];
    }
  } catch {
    items = [];
  }

  const appPayments = await listAppPayments(session.userId);
  const period = `${new Date().getUTCFullYear()}-${String(new Date().getUTCMonth() + 1).padStart(2, "0")}`;

  return (
    <AppShell scopesOk={connection.scopes_ok}>
      <MovimientosClient
        period={period}
        transactions={items.map((tx) => ({
          id: String(tx.id ?? ""),
          type: String(tx.type ?? "movimiento"),
          status: String(tx.status ?? "—"),
          amount: tx.amount != null ? String(tx.amount) : null,
          currency: tx.currency != null ? String(tx.currency) : null,
          client:
            (tx.receipt as { counterparty?: string } | undefined)
              ?.counterparty ?? null,
        }))}
        payments={appPayments.map((p) => ({
          id: String(p.id),
          state: String(p.state),
          amount: String(p.amount),
          currency: String(p.currency),
          addressType: String(p.address_type),
          address: String(p.address),
          explanation: p.explanation ? String(p.explanation) : null,
          ruleDecision: p.rule_decision ? String(p.rule_decision) : null,
          collaboratorName:
            p.collaborators && typeof p.collaborators === "object"
              ? String(
                  (p.collaborators as { name?: string }).name ?? p.address,
                )
              : String(p.address),
        }))}
      />
    </AppShell>
  );
}
