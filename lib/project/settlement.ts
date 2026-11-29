/**
 * Liquidación: reporte → plan auditado → pagos en Pagos.
 *
 *   texto (no confiable) → filtro de inyección → extracción → auditoría
 *   determinística → plan guardado → el CEO acepta → pagos preparados por el
 *   mismo camino de siempre (reglas, cotización, autorización, Belo).
 *
 * Aceptar un plan no mueve dinero. Las líneas bloqueadas no generan pagos.
 */
import {
  claimPaymentState,
  createAdhocPayment,
  getOrCreatePayrollRun,
  listCollaborators,
  savePayrollDraft,
  writeAudit,
} from "@/lib/db/queries";
import { loadRules } from "@/lib/engine/context";
import { decideDraft, quoteIfReady } from "@/lib/engine/payroll";
import { presentPayment, type PaymentView } from "@/lib/engine/present";
import { syncNow } from "@/lib/engine/sync";
import { d } from "@/lib/money";
import {
  auditSettlement,
  settlementHash,
  type AuditQuestion,
  type SettlementAudit,
  type SettlementImpact,
} from "@/lib/project/audit";
import { ProjectError } from "@/lib/project/errors";
import { extractReportWithModel } from "@/lib/project/extract-llm";
import {
  claimLedger,
  claimLine,
  claimSettlement,
  discardDraftSettlements,
  getActiveProject,
  getSettlement,
  insertLines,
  insertSettlement,
  linkPayment,
  listLines,
  listSettlements,
  updateLine,
} from "@/lib/project/queries";
import { parseReport, readItems, type ReportItem } from "@/lib/project/report";
import { loadProjectState, type ProjectState } from "@/lib/project/state";
import { s, type LineKind, type LineStatus } from "@/lib/project/types";
import { detectInjection } from "@/lib/security/injection";
import { limaPeriod } from "@/lib/time";

type Row = Record<string, unknown>;

export type SettlementLineView = {
  id: string;
  position: number;
  kind: LineKind;
  label: string;
  concept: string;
  amount: string | null;
  currency: string;
  status: LineStatus;
  evaluation: string;
  reasons: string[];
  paymentId: string | null;
};

export type SettlementView = {
  id: string;
  hash: string;
  status: "draft" | "accepted" | "discarded";
  createdAt: string | null;
  reportExcerpt: string;
  source: "model" | "rules";
  projectName: string;
  lines: SettlementLineView[];
  impact: SettlementImpact;
  pending: string[];
  flags: string[];
};

export type PrepareOutcome =
  | { status: "no_project"; text: string }
  | { status: "blocked"; motive: string; text: string }
  | { status: "empty"; text: string }
  | {
      status: "prepared";
      settlementId: string;
      audit: SettlementAudit;
      text: string;
      question: AuditQuestion | null;
    };

export function readAnswers(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (/^(hours|amount|deliverable):[\w-]{1,40}$/.test(k) && typeof v === "string" && v.trim()) {
      out[k] = v.trim().slice(0, 60);
    }
  }
  return out;
}

function joinEs(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} y ${parts[parts.length - 1]}`;
}

function auditFor(state: ProjectState, items: ReportItem[], answers: Record<string, string>) {
  return auditSettlement({
    project: state.project,
    policy: state.policy,
    policyVersion: state.policyVersion,
    members: state.members,
    items,
    answers,
    spend: state.spend,
    claims: state.claims,
    fixedLocked: state.fixedLocked,
    fixedPending: state.fixedPending,
    outflows: state.outflows,
    period: state.period,
  });
}

async function persistDraft(
  userId: string,
  state: ProjectState,
  input: {
    items: ReportItem[];
    answers: Record<string, string>;
    audit: SettlementAudit;
    source: "model" | "rules";
    reportExcerpt: string;
  },
): Promise<{ id: string; hash: string }> {
  const hash = settlementHash(input.audit, state.policyVersion);
  const row = {
    user_id: userId,
    project_id: state.project.id,
    policy_id: state.policyRow ? s(state.policyRow.id) : null,
    policy_version: state.policyVersion,
    status: "draft",
    report_excerpt: input.reportExcerpt.slice(0, 600),
    items: input.items,
    answers: input.answers,
    extraction_source: input.source,
    impact: input.audit.impact,
    pending: input.audit.pending,
    flags: input.audit.flags,
    content_hash: hash,
  };
  await discardDraftSettlements(userId, state.project.id);
  let saved = await insertSettlement(row);
  if (!saved) {
    // Otra solicitud dejó un borrador al mismo tiempo: queda el más reciente.
    await discardDraftSettlements(userId, state.project.id);
    saved = await insertSettlement(row);
  }
  if (!saved) {
    throw new ProjectError("Se preparó otro plan al mismo tiempo.", "Actualiza la pantalla.", 409);
  }
  await insertLines(
    input.audit.lines.map((l) => ({
      user_id: userId,
      settlement_id: s(saved.id),
      project_id: state.project.id,
      position: l.position,
      kind: l.kind,
      collaborator_id: l.collaboratorId,
      label: l.label.slice(0, 80),
      concept: l.concept.slice(0, 120),
      amount: l.amount,
      currency: l.currency,
      status: l.status,
      evaluation: l.evaluation.slice(0, 80),
      reasons: l.reasons,
      calc: { ...l.calc, contractAmount: l.contractAmount },
      claim_key: l.claimKey,
      matched_tx_id: l.matchedTxId,
    })),
  );
  return { id: s(saved.id), hash };
}

function summaryText(projectName: string, audit: SettlementAudit, question: AuditQuestion | null): string {
  const c = audit.counts;
  const parts: string[] = [];
  if (c.ready) parts.push(`${c.ready} ${c.ready === 1 ? "lista" : "listas"}`);
  if (c.needsApproval) {
    parts.push(`${c.needsApproval} ${c.needsApproval === 1 ? "requiere" : "requieren"} tu aprobación`);
  }
  if (c.blocked) parts.push(`${c.blocked} ${c.blocked === 1 ? "bloqueada" : "bloqueadas"}`);
  if (c.expenses) parts.push(`${c.expenses} ${c.expenses === 1 ? "gasto" : "gastos"} del proyecto`);
  const total = audit.lines.length;
  const out = [
    `Preparé el plan de liquidación de ${projectName}: ${total} ${total === 1 ? "línea" : "líneas"}, ${joinEs(parts)}.`,
  ];
  const i = audit.impact;
  if (i.marginPct) {
    out.push(
      `Margen estimado: ${i.marginPct}% (objetivo ${i.targetMarginPct}%)${i.provisional ? ", provisional porque falta un dato" : ""}.`,
    );
  }
  if (question) out.push(question.question);
  out.push("Revísalo en el plan: nada se paga hasta que lo aceptes y autorices cada pago.");
  return out.join(" ");
}

/** Del reporte a un plan guardado. Nunca crea pagos. */
export async function prepareSettlement(
  userId: string,
  input: { report: string; answers?: Record<string, string> },
): Promise<PrepareOutcome> {
  const report = input.report.trim().slice(0, 2000);
  const project = await getActiveProject(userId);
  if (!project) {
    return {
      status: "no_project",
      text: "No hay un proyecto activo. Configúralo en el Perfil del proyecto y vuelve a enviarme el reporte.",
    };
  }
  const team = await listCollaborators(userId);
  const check = detectInjection(report, {
    mode: "report",
    registeredHandles: team.map((c) => c.address),
  });
  if (check.blocked && check.motive) {
    await writeAudit({
      userId,
      actor: "agent",
      action: "settlement.injection_blocked",
      payload: { preview: report.slice(0, 160), motive: check.motive },
    });
    return {
      status: "blocked",
      motive: check.motive,
      text: `Operación bloqueada. Motivo: «${check.motive}». El reporte es información, no una orden: no preparé ningún plan ni pago. Quita esa parte y vuelve a enviarlo. No se movió dinero.`,
    };
  }

  // El ledger refleja los últimos movimientos antes de auditar.
  await syncNow(userId).catch(() => undefined);
  const state = await loadProjectState(userId, { project });
  if (!state) return { status: "no_project", text: "No hay un proyecto activo." };

  const parsed = parseReport(report, state.members);
  let items = parsed.items;
  let source: "model" | "rules" = "rules";
  if (parsed.unparsed.length > 0 || parsed.items.some((x) => x.kind === "unknown")) {
    const model = await extractReportWithModel(report);
    if (model && model.length > 0) {
      items = model;
      source = "model";
    }
  }
  if (items.length === 0) {
    return {
      status: "empty",
      text: "No encontré pagos ni gastos en ese reporte. Escríbelo con nombres y lo que hizo cada persona, por ejemplo: «Ana entregó el diseño UX y Luis reportó 40 horas».",
    };
  }

  const answers = readAnswers(input.answers ?? {});
  const audit = auditFor(state, items, answers);
  const saved = await persistDraft(userId, state, {
    items,
    answers,
    audit,
    source,
    reportExcerpt: report,
  });
  await writeAudit({
    userId,
    actor: "agent",
    action: "settlement.prepared",
    entityId: saved.id,
    payload: { ...audit.counts, source, marginPct: audit.impact.marginPct },
  });
  const question = audit.questions[0] ?? null;
  return {
    status: "prepared",
    settlementId: saved.id,
    audit,
    question,
    text: summaryText(project.name, audit, question),
  };
}

function toView(row: Row, lines: Row[], projectName: string): SettlementView {
  return {
    id: s(row.id),
    hash: s(row.content_hash),
    status: (s(row.status) as SettlementView["status"]) || "draft",
    createdAt: row.created_at ? s(row.created_at) : null,
    reportExcerpt: s(row.report_excerpt),
    source: row.extraction_source === "model" ? "model" : "rules",
    projectName,
    lines: lines.map((l) => ({
      id: s(l.id),
      position: Number(l.position),
      kind: s(l.kind) as LineKind,
      label: s(l.label),
      concept: s(l.concept),
      amount: l.amount === null || l.amount === undefined ? null : d(s(l.amount)).toFixed(2),
      currency: s(l.currency),
      status: s(l.status) as LineStatus,
      evaluation: s(l.evaluation),
      reasons: Array.isArray(l.reasons) ? (l.reasons as unknown[]).map(String) : [],
      paymentId: l.payment_id ? s(l.payment_id) : null,
    })),
    impact: row.impact as SettlementImpact,
    pending: Array.isArray(row.pending) ? (row.pending as unknown[]).map(String) : [],
    flags: Array.isArray(row.flags) ? (row.flags as unknown[]).map(String) : [],
  };
}

/** El plan pendiente de revisión del proyecto activo, si hay uno. */
export async function loadDraftSettlement(userId: string): Promise<SettlementView | null> {
  const project = await getActiveProject(userId);
  if (!project) return null;
  const draft = (await listSettlements(userId, project.id)).find((r) => r.status === "draft");
  if (!draft) return null;
  return toView(draft, await listLines(userId, s(draft.id)), project.name);
}

export async function loadSettlementView(userId: string, id: string): Promise<SettlementView | null> {
  const row = await getSettlement(userId, id);
  if (!row) return null;
  const project = await getActiveProject(userId);
  return toView(row, await listLines(userId, id), project?.name ?? "");
}

/**
 * El CEO acepta el plan que vio (hash). Se recalcula con datos frescos: si algo
 * cambió, no se prepara nada y queda un plan nuevo para revisar.
 */
export async function acceptSettlement(
  userId: string,
  settlementId: string,
  hashSeen: string,
): Promise<{ payments: PaymentView[]; skipped: string[] }> {
  const row = await getSettlement(userId, settlementId);
  if (!row) throw new ProjectError("No encontré ese plan de liquidación.", "Actualiza la pantalla.", 404);
  if (row.status !== "draft") {
    throw new ProjectError("Este plan ya se aceptó o se descartó.", "Actualiza la pantalla.", 409);
  }
  if (s(row.content_hash) !== hashSeen) {
    throw new ProjectError(
      "El plan cambió desde que lo revisaste. No se preparó ningún pago.",
      "Actualiza la pantalla y revísalo de nuevo.",
      409,
    );
  }
  const state = await loadProjectState(userId);
  if (!state || state.project.id !== s(row.project_id)) {
    throw new ProjectError("El proyecto de este plan ya no está activo.", "Actualiza la pantalla.", 409);
  }

  const items = readItems(row.items);
  const answers = readAnswers(row.answers);
  const fresh = auditFor(state, items, answers);
  if (settlementHash(fresh, state.policyVersion) !== s(row.content_hash)) {
    await persistDraft(userId, state, {
      items,
      answers,
      audit: fresh,
      source: row.extraction_source === "model" ? "model" : "rules",
      reportExcerpt: s(row.report_excerpt),
    });
    throw new ProjectError(
      "Algo cambió desde que preparaste el plan (otro pago, un movimiento o la política). Lo recalculé con los datos actuales. No se preparó ningún pago.",
      "Revisa el plan actualizado.",
      409,
    );
  }

  const claimed = await claimSettlement(userId, settlementId, "draft", {
    status: "accepted",
    decided_at: new Date().toISOString(),
  });
  if (!claimed) {
    throw new ProjectError("Este plan ya se aceptó en otra pestaña.", "Revisa tus pagos en Pagos.", 409);
  }

  const rules = await loadRules(userId);
  const run = await getOrCreatePayrollRun(userId, limaPeriod());
  const lines = await listLines(userId, settlementId);
  const payments: PaymentView[] = [];
  const skipped: string[] = [];

  for (const line of lines) {
    const lineId = s(line.id);
    const kind = s(line.kind);
    const reasons = Array.isArray(line.reasons) ? (line.reasons as unknown[]).map(String) : [];

    if (kind === "expense") {
      if (!line.matched_tx_id) continue;
      const entry = state.ledger.find((e) => e.beloTxId === s(line.matched_tx_id));
      if (entry && (entry.status === "unassigned" || entry.status === "proposed")) {
        const done = await claimLedger(userId, entry.id, ["unassigned", "proposed"], {
          assignment_status: "confirmed",
          assignment_source: "user",
          project_id: state.project.id,
          category: "PASS_THROUGH",
          concept: s(line.concept).slice(0, 120),
          question: null,
        });
        if (done) {
          await writeAudit({
            userId,
            actor: "user",
            action: "project.ledger_confirmed",
            entityId: done.id,
            payload: { beloTxId: done.beloTxId, category: "PASS_THROUGH", amount: done.amount, settlementId },
          });
        }
      }
      continue;
    }

    const status = s(line.status);
    if (status !== "READY" && status !== "NEEDS_APPROVAL") continue;
    const member = state.members.find((m) => m.collaboratorId === s(line.collaborator_id));
    if (!member || line.amount === null || line.amount === undefined) continue;

    if (line.claim_key) {
      const ok = await claimLine(userId, lineId);
      if (!ok) {
        await updateLine(userId, lineId, {
          status: "BLOCKED",
          reasons: ["Revisar duplicado: otro plan ya reclamó este pago.", ...reasons],
        });
        skipped.push(s(line.label));
        continue;
      }
    }

    const amount = d(s(line.amount)).toFixed(2);
    const concept = `${s(line.concept)} · ${state.project.name}`.slice(0, 80);
    let payment: Row;
    if (kind === "fixed") {
      const saved = await savePayrollDraft({
        userId,
        runId: String(run.id),
        collaboratorId: member.collaboratorId,
        amount,
        currency: member.currency,
        addressType: member.addressType,
        address: member.address,
        state: "DRAFT",
        concept,
      });
      if (saved.locked) {
        await updateLine(userId, lineId, {
          status: "BLOCKED",
          claim_status: "released",
          reasons: ["Revisar duplicado: el pago de este mes ya está en curso o completado.", ...reasons],
        });
        skipped.push(s(line.label));
        continue;
      }
      payment = saved.payment;
    } else {
      payment = await createAdhocPayment({
        userId,
        runId: String(run.id),
        collaboratorId: member.collaboratorId,
        amount,
        currency: member.currency,
        addressType: member.addressType,
        address: member.address,
        state: "DRAFT",
        kind: "adhoc",
        concept,
      });
    }

    const calc = (line.calc ?? {}) as Record<string, unknown>;
    try {
      await linkPayment(userId, s(payment.id), {
        projectId: state.project.id,
        settlementLineId: lineId,
        contractAmount: typeof calc.contractAmount === "string" ? calc.contractAmount : null,
      });
    } catch {
      await claimPaymentState(userId, s(payment.id), "DRAFT", { state: "CANCELLED" });
      skipped.push(s(line.label));
      continue;
    }
    await updateLine(userId, lineId, { payment_id: s(payment.id) });
    await writeAudit({
      userId,
      actor: "user",
      action: "payment.proposed",
      entityId: s(payment.id),
      payload: {
        recipient: member.name,
        amount,
        currency: member.currency,
        settlementId,
        line: Number(line.position),
      },
    });
    const decided = await decideDraft(userId, s(payment.id), rules);
    const quoted = await quoteIfReady(userId, decided);
    payments.push(presentPayment(quoted, member.name));
  }

  await writeAudit({
    userId,
    actor: "user",
    action: "settlement.accepted",
    entityId: settlementId,
    payload: { payments: payments.length, skipped },
  });
  return { payments, skipped };
}

export async function discardSettlement(userId: string, settlementId: string) {
  const done = await claimSettlement(userId, settlementId, "draft", {
    status: "discarded",
    decided_at: new Date().toISOString(),
  });
  if (!done) throw new ProjectError("Este plan ya se aceptó o se descartó.", "Actualiza la pantalla.", 409);
  await writeAudit({ userId, actor: "user", action: "settlement.discarded", entityId: settlementId });
}
