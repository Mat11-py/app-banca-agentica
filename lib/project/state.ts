/**
 * Estado financiero del proyecto activo, armado con datos guardados.
 * Una sola función alimenta la auditoría de liquidaciones, la revalidación de
 * cada pago y el perfil, así los tres cuentan el dinero igual.
 */
import { getPayrollRun, listPaymentsForUser } from "@/lib/db/queries";
import { LOCKED_STATES } from "@/lib/engine/payments";
import { add } from "@/lib/money";
import type { Claim, Outflow, ProjectSpend } from "@/lib/project/audit";
import { readPolicy, type ProjectPolicy } from "@/lib/project/policy";
import {
  getActivePolicyRow,
  getActiveProject,
  listLedger,
  listMembers,
  listProjectLines,
  updateLine,
} from "@/lib/project/queries";
import { s, type LedgerEntry, type Member, type Project } from "@/lib/project/types";
import { limaPeriod } from "@/lib/time";

type Row = Record<string, unknown>;

/** Pagos al equipo preparados o en curso: el dinero ya está comprometido. */
export const COMMITTED_STATES = [
  "DRAFT",
  "READY",
  "QUOTED",
  "QUOTE_EXPIRED",
  "FAILED_PREVIEW",
  "NEEDS_EXCEPTION",
  "USER_APPROVED",
  "CONFIRMING",
  "SUBMITTED",
  "AWAITING_BELO_APPROVAL",
  "PENDING",
  "UNKNOWN",
];

/** Si el pago de una línea termina así, el entregable vuelve a quedar libre. */
const RELEASE_STATES = ["CANCELLED", "FAILED", "BLOCKED"];

export type ProjectState = {
  project: Project;
  members: Member[];
  policy: ProjectPolicy | null;
  policyRow: Row | null;
  policyVersion: number | null;
  ledger: LedgerEntry[];
  spend: ProjectSpend;
  claims: Claim[];
  fixedLocked: string[];
  fixedPending: Record<string, string>;
  outflows: Outflow[];
  payments: Row[];
  period: string;
};

function sum(entries: LedgerEntry[]): string {
  return entries.reduce((acc, e) => add(acc, e.amount), "0.00");
}

/** ¿Este pago es un costo del equipo del proyecto? */
export function isProjectPayment(p: Row, project: Project, memberIds: Set<string>): boolean {
  if (s(p.project_id) === project.id) return true;
  if (p.project_id) return false;
  if (!memberIds.has(s(p.collaborator_id))) return false;
  return !project.createdAt || s(p.created_at) >= project.createdAt;
}

export async function loadProjectState(
  userId: string,
  opts: { excludePaymentId?: string; project?: Project | null } = {},
): Promise<ProjectState | null> {
  const project = opts.project === undefined ? await getActiveProject(userId) : opts.project;
  if (!project) return null;
  const period = limaPeriod();
  const [members, policyRow, ledger, payments, lines, run] = await Promise.all([
    listMembers(userId, project.id),
    getActivePolicyRow(userId, project.id),
    listLedger(userId),
    listPaymentsForUser(userId, 500),
    listProjectLines(userId, project.id),
    getPayrollRun(userId, period),
  ]);
  const cur = project.currency;
  const memberIds = new Set(members.map((m) => m.collaboratorId));
  const mine = ledger.filter((e) => e.projectId === project.id && e.currency === cur && e.status === "confirmed");
  const ledgerTx = new Set(ledger.map((e) => e.beloTxId));

  let teamPaid = sum(mine.filter((e) => e.category === "TEAM_PAYOUT"));
  let teamCommitted = "0.00";
  const paymentById = new Map<string, Row>();
  for (const p of payments) {
    paymentById.set(s(p.id), p);
    if (s(p.id) === opts.excludePaymentId) continue;
    if (s(p.currency) !== cur || !isProjectPayment(p, project, memberIds)) continue;
    const state = s(p.state);
    if (state === "SUCCESS") {
      // Pago completado que el ledger todavía no recibió de Belo.
      if (!p.belo_transaction_id || !ledgerTx.has(s(p.belo_transaction_id))) {
        teamPaid = add(teamPaid, s(p.amount));
      }
    } else if (COMMITTED_STATES.includes(state)) {
      teamCommitted = add(teamCommitted, s(p.amount));
    }
  }

  const claims: Claim[] = [];
  for (const line of lines) {
    if (line.claim_status !== "claimed" || !line.claim_key) continue;
    const payment = line.payment_id ? paymentById.get(s(line.payment_id)) : undefined;
    if (payment && RELEASE_STATES.includes(s(payment.state))) {
      await updateLine(userId, s(line.id), { claim_status: "released" }).catch(() => undefined);
      continue;
    }
    claims.push({
      key: s(line.claim_key),
      status: payment && s(payment.state) === "SUCCESS" ? "paid" : "in_progress",
      at: payment ? s(payment.updated_at) || null : line.created_at ? s(line.created_at) : null,
    });
  }

  const payroll = run
    ? payments.filter(
        (p) => s(p.run_id) === s(run.id) && p.kind !== "adhoc" && memberIds.has(s(p.collaborator_id)),
      )
    : [];
  const fixedLocked = payroll
    .filter((p) => (LOCKED_STATES as readonly string[]).includes(s(p.state)))
    .map((p) => s(p.collaborator_id));
  const fixedPending: Record<string, string> = {};
  for (const p of payroll) {
    if (s(p.id) === opts.excludePaymentId || s(p.currency) !== cur) continue;
    const state = s(p.state);
    if (COMMITTED_STATES.includes(state) && !(LOCKED_STATES as readonly string[]).includes(state)) {
      fixedPending[s(p.collaborator_id)] = s(p.amount);
    }
  }

  const outflows: Outflow[] = ledger
    .filter((e) => e.direction === "out" && e.status !== "dismissed" && e.currency === cur)
    .filter((e) => e.status !== "confirmed" || e.projectId === project.id)
    .map((e) => ({
      beloTxId: e.beloTxId,
      amount: e.amount,
      currency: e.currency,
      counterparty: e.counterparty,
      at: e.txAt ?? e.createdAt,
      status: e.status,
      category: e.category,
    }));

  const policy = policyRow ? readPolicy(policyRow.policy) : null;
  return {
    project,
    members,
    policy,
    policyRow,
    policyVersion: policyRow && policy ? Number(policyRow.version ?? 0) : null,
    ledger,
    spend: {
      income: sum(mine.filter((e) => e.category === "INCOME" && e.direction === "in")),
      teamPaid,
      teamCommitted,
      expenses: sum(mine.filter((e) => e.category === "PASS_THROUGH")),
      taxPaid: sum(mine.filter((e) => e.category === "TAX_RESERVE")),
    },
    claims,
    fixedLocked,
    fixedPending,
    outflows,
    payments,
    period,
  };
}

/** Personas del proyecto que NO cobran un fijo: se liquidan por reporte. */
export async function nonFixedMemberIds(userId: string): Promise<Set<string>> {
  const project = await getActiveProject(userId).catch(() => null);
  if (!project) return new Set();
  const members = await listMembers(userId, project.id);
  return new Set(members.filter((m) => m.payModel !== "fixed_monthly").map((m) => m.collaboratorId));
}
