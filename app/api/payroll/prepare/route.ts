import { NextRequest, NextResponse } from "next/server";
import { beloRead } from "@/lib/belo/tools";
import { DEFAULT_RULES } from "@/lib/engine/default-rules";
import { evaluatePayment } from "@/lib/engine/rules";
import { RulesSchema } from "@/lib/engine/rules.schema";
import { previewTransferPayment } from "@/lib/engine/executor";
import {
  getActiveRules,
  getOrCreatePayrollRun,
  listCollaborators,
  listPaymentsForRun,
  updatePayrollRunStatus,
  upsertPaymentDraft,
  writeAudit,
} from "@/lib/db/queries";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

function originOk(req: NextRequest) {
  const origin = req.headers.get("origin");
  const app = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  if (!origin || !app) return process.env.NODE_ENV !== "production";
  return origin.replace(/\/$/, "") === app;
}

function currentPeriod() {
  const now = new Date();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${now.getUTCFullYear()}-${m}`;
}

export async function POST(req: NextRequest) {
  if (!originOk(req)) {
    return NextResponse.json({ error: "Origen no permitido" }, { status: 403 });
  }
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Sesión requerida" }, { status: 401 });
  }

  const body = (await req.json().catch(() => ({}))) as { period?: string };
  const period = body.period || currentPeriod();

  const active = await getActiveRules(session.userId);
  const rules = active?.rules
    ? RulesSchema.parse(active.rules)
    : DEFAULT_RULES;

  const collaborators = (await listCollaborators(session.userId)).filter(
    (c) => c.active,
  );
  const run = await getOrCreatePayrollRun(session.userId, period);

  let balances: Array<{ currency: string; amount: string }> = [];
  try {
    balances = await beloRead.getBalances(session.userId);
  } catch {
    balances = [];
  }

  const networksByCurrency = new Map<
    string,
    Array<{
      addressType: string;
      available: boolean;
      minAmount: string;
      maxAmount: string;
    }>
  >();

  const payments = [];
  for (const col of collaborators) {
    if (!networksByCurrency.has(col.currency)) {
      try {
        const raw = await beloRead.getTransferNetworks(session.userId, {
          currency: col.currency,
        });
        const list = Array.isArray(raw)
          ? raw
          : raw && typeof raw === "object" && "data" in raw
            ? ((raw as { data: unknown[] }).data ?? [])
            : [];
        networksByCurrency.set(
          col.currency,
          list.map((n) => {
            const row = n as Record<string, unknown>;
            return {
              addressType: String(row.addressType ?? row.network ?? ""),
              available: Boolean(row.available ?? true),
              minAmount: String(row.minAmount ?? "0"),
              maxAmount: String(row.maxAmount ?? "999999999"),
            };
          }),
        );
      } catch {
        networksByCurrency.set(col.currency, [
          {
            addressType: col.address_type,
            available: true,
            minAmount: "1.00",
            maxAmount: "100000.00",
          },
        ]);
      }
    }

    const existing = await listPaymentsForRun(session.userId, run.id);
    const evalResult = evaluatePayment(
      {
        amount: String(col.agreed_amount),
        currency: col.currency,
        address: col.address,
        addressType: col.address_type,
        kind: "payroll",
        collaboratorId: col.id,
      },
      rules,
      {
        collaborator: {
          id: col.id,
          active: col.active,
          agreedAmount: String(col.agreed_amount),
          currency: col.currency,
          address: col.address,
          addressType: col.address_type,
        },
        balances,
        networks: networksByCurrency.get(col.currency) ?? [],
        periodPayments: existing.map((p) => ({
          collaboratorId: String(p.collaborator_id),
          state: String(p.state),
        })),
      },
    );

    const state =
      evalResult.decision === "ALLOW"
        ? "READY"
        : evalResult.decision === "NEEDS_EXCEPTION"
          ? "NEEDS_EXCEPTION"
          : "BLOCKED";

    let payment = await upsertPaymentDraft({
      userId: session.userId,
      runId: run.id,
      collaboratorId: col.id,
      amount: String(col.agreed_amount),
      currency: col.currency,
      addressType: col.address_type,
      address: col.address,
      state,
      ruleDecision: evalResult.decision,
      ruleReasons: evalResult.reasons,
    });

    if (state === "READY") {
      try {
        payment = await previewTransferPayment({
          userId: session.userId,
          paymentId: payment.id,
        });
      } catch {
        // queda FAILED_PREVIEW / mensaje en UI
        payment = (await listPaymentsForRun(session.userId, run.id)).find(
          (p) => p.id === payment.id,
        )!;
      }
    }

    payments.push({
      ...payment,
      collaboratorName: col.name,
      collaboratorCountry: col.country,
    });
  }

  await updatePayrollRunStatus(session.userId, run.id, "quoted");
  await writeAudit({
    userId: session.userId,
    actor: "agent",
    action: "payroll.prepared",
    payload: { runId: run.id, period, count: payments.length },
  });

  return NextResponse.json({ run, payments, rulesSource: active ? "active" : "default" });
}
