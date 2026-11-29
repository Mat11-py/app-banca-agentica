/**
 * Project Ledger: referencia cruzada entre movimientos de Belo y el proyecto.
 *
 * - Cobro que coincide con el cliente y el presupuesto → propuesta de asignación.
 * - Coincidencia dudosa → propuesta con una pregunta. Nunca se asigna sola.
 * - Pago hecho desde Reparto a alguien del proyecto → vínculo automático.
 * - Movimiento externo → «Sin proyecto asignado», con sugerencia si la hay.
 *
 * Solo lee Belo. Lo confirmado no se modifica (trigger en la base).
 */
import { listPaymentsForUser, writeAudit } from "@/lib/db/queries";
import { asTxList, counterpartyLabel, isOutgoingTransfer, isReceivedIncome } from "@/lib/engine/income";
import { ProjectError } from "@/lib/project/errors";
import { add, d, formatMoney, sub } from "@/lib/money";
import { fold, words } from "@/lib/project/parse";
import {
  claimLedger,
  getActiveProject,
  insertLedger,
  listLedger,
  listMembers,
  type LedgerInsert,
} from "@/lib/project/queries";
import { isProjectPayment } from "@/lib/project/state";
import {
  categoryLabel,
  s,
  type LedgerCategory,
  type LedgerEntry,
  type Member,
  type Project,
} from "@/lib/project/types";

type Row = Record<string, unknown>;

function txAmount(tx: Row): string | null {
  for (const candidate of [tx.amount, tx.netAmount, (tx.receipt as Row | undefined)?.netAmount]) {
    if (typeof candidate === "string" && /^\d+(\.\d+)?$/.test(candidate)) return d(candidate).toFixed(2);
    if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0) {
      return d(String(candidate)).toFixed(2);
    }
  }
  return null;
}

function txCurrency(tx: Row): string | null {
  if (typeof tx.currency === "string" && tx.currency) return tx.currency;
  if (typeof tx.currencyCode === "string" && tx.currencyCode) return tx.currencyCode;
  return null;
}

/** "exact": todas las palabras del cliente; "partial": alguna; "none": ninguna. */
export function matchClient(counterparty: string, client: string): "exact" | "partial" | "none" {
  const target = words(client).filter((w) => w.length >= 3);
  if (target.length === 0) return "none";
  const have = new Set(words(counterparty));
  const hits = target.filter((w) => have.has(w)).length;
  if (hits === target.length) return "exact";
  return hits > 0 ? "partial" : "none";
}

const PASS_THROUGH_HINT = /(hosting|servidor|cloud|aws|vercel|dominio|licencia|software|proveedor|suscripcion)/;
const TAX_HINT = /(sunat|afip|\bdian\b|\bsat\b|impuesto|tribut|\btax\b)/;

/** Sugerencia por reglas para un movimiento externo. Nunca se aplica sola. */
export function suggestCategory(
  counterparty: string,
  members: Member[],
): { category: LedgerCategory; collaboratorId: string | null } | null {
  const f = fold(counterparty);
  const member = members.find((m) => {
    const addr = fold(m.address).replace(/^[@$]/, "");
    return (addr && f.includes(addr)) || words(counterparty).includes(fold(m.name).split(/\s+/)[0]);
  });
  if (member) return { category: "TEAM_PAYOUT", collaboratorId: member.collaboratorId };
  if (PASS_THROUGH_HINT.test(f)) return { category: "PASS_THROUGH", collaboratorId: null };
  if (TAX_HINT.test(f)) return { category: "TAX_RESERVE", collaboratorId: null };
  return null;
}

export type ClassifyContext = {
  project: Project;
  members: Member[];
  paymentsByTx: Map<string, Row>;
  /** Cobros ya confirmados o propuestos para el proyecto. */
  incomeTaken: string;
};

/** Decide cómo registrar un movimiento nuevo. Función pura. */
export function classifyMovement(tx: Row, ctx: ClassifyContext): LedgerInsert | null {
  const id = typeof tx.id === "string" ? tx.id : null;
  if (!id) return null;
  if (String(tx.status ?? "") !== "success") return null;
  const amount = txAmount(tx);
  const currency = txCurrency(tx);
  if (!amount || !currency) return null;
  const type = String(tx.type ?? "");
  const direction: "in" | "out" | null = isReceivedIncome(tx)
    ? "in"
    : isOutgoingTransfer(tx) || type === "withdrawal"
      ? "out"
      : null;
  if (!direction) return null;
  const counterparty = counterpartyLabel(tx) || null;
  const created = typeof tx.createdAt === "string" ? tx.createdAt : null;
  const { project } = ctx;
  const base = {
    beloTxId: id,
    direction,
    amount,
    currency,
    counterparty,
    txAt: created,
  } as const;

  if (direction === "in") {
    if (currency !== project.currency) {
      return { ...base, projectId: null, category: null, collaboratorId: null, paymentId: null, concept: null, question: null, source: "none", status: "unassigned" };
    }
    const match = matchClient(counterparty ?? "", project.clientName);
    if (match === "none") {
      return { ...base, projectId: null, category: null, collaboratorId: null, paymentId: null, concept: null, question: null, source: "none", status: "unassigned" };
    }
    const remaining = sub(project.budget, ctx.incomeTaken);
    let question: string | null = null;
    if (match === "partial") {
      question = `¿«${counterparty}» es tu cliente ${project.clientName}?`;
    } else if (d(amount).gt(remaining)) {
      question = `Este cobro supera lo que falta cobrar del proyecto (${formatMoney(d(remaining).isNegative() ? "0.00" : remaining, project.currency)}). ¿Es parte de ${project.name}?`;
    }
    return {
      ...base,
      projectId: project.id,
      category: "INCOME",
      collaboratorId: null,
      paymentId: null,
      concept: `Cobro de ${counterparty ?? project.clientName}`,
      question,
      source: "client_match",
      status: "proposed",
    };
  }

  const payment = ctx.paymentsByTx.get(id);
  const memberIds = new Set(ctx.members.map((m) => m.collaboratorId));
  if (payment) {
    if (isProjectPayment(payment, project, memberIds)) {
      return {
        ...base,
        projectId: project.id,
        category: "TEAM_PAYOUT",
        collaboratorId: payment.collaborator_id ? s(payment.collaborator_id) : null,
        paymentId: s(payment.id),
        concept: payment.concept ? s(payment.concept).slice(0, 120) : "Pago desde Reparto",
        question: null,
        source: "reparto",
        status: "confirmed",
      };
    }
    return {
      ...base,
      projectId: null,
      category: null,
      collaboratorId: payment.collaborator_id ? s(payment.collaborator_id) : null,
      paymentId: s(payment.id),
      concept: payment.concept ? s(payment.concept).slice(0, 120) : "Pago desde Reparto",
      question: null,
      source: "reparto",
      status: "unassigned",
    };
  }

  const suggestion = suggestCategory(counterparty ?? "", ctx.members);
  if (suggestion) {
    return {
      ...base,
      projectId: project.id,
      category: suggestion.category,
      collaboratorId: suggestion.collaboratorId,
      paymentId: null,
      concept: null,
      question: `Movimiento externo sin proyecto asignado. ¿Es ${categoryLabel(suggestion.category).toLowerCase()} de ${project.name}?`,
      source: "suggestion",
      status: "proposed",
    };
  }
  return { ...base, projectId: null, category: null, collaboratorId: null, paymentId: null, concept: null, question: null, source: "none", status: "unassigned" };
}

/** Registra los movimientos nuevos. Idempotente: una fila por movimiento. */
export async function syncProjectLedger(userId: string, transactionsRaw: unknown) {
  const project = await getActiveProject(userId);
  if (!project) return;
  const [members, payments, ledger] = await Promise.all([
    listMembers(userId, project.id),
    listPaymentsForUser(userId, 500),
    listLedger(userId),
  ]);
  const known = new Set(ledger.map((e) => e.beloTxId));
  const paymentsByTx = new Map<string, Row>();
  for (const p of payments) {
    if (p.belo_transaction_id) paymentsByTx.set(s(p.belo_transaction_id), p);
  }
  let incomeTaken = ledger
    .filter(
      (e) =>
        e.projectId === project.id &&
        e.category === "INCOME" &&
        (e.status === "confirmed" || e.status === "proposed"),
    )
    .reduce((acc, e) => add(acc, e.amount), "0.00");

  // Del más antiguo al más reciente, para que «lo que falta cobrar» sea estable.
  const txs = [...asTxList(transactionsRaw)].reverse();
  for (const tx of txs) {
    const id = typeof tx.id === "string" ? tx.id : null;
    if (!id || known.has(id)) continue;
    const entry = classifyMovement(tx, { project, members, paymentsByTx, incomeTaken });
    if (!entry) continue;
    const saved = await insertLedger(userId, entry);
    if (!saved) continue;
    known.add(id);
    if (saved.category === "INCOME" && saved.projectId) incomeTaken = add(incomeTaken, saved.amount);
    if (saved.source === "reparto" && saved.status === "confirmed") {
      await writeAudit({
        userId,
        actor: "system",
        action: "project.ledger_linked",
        entityId: saved.paymentId ?? undefined,
        payload: { beloTxId: saved.beloTxId, category: saved.category, amount: saved.amount },
      });
    }
  }
}

export type LedgerAction =
  | { action: "confirm" }
  | { action: "dismiss" }
  | { action: "assign"; category: LedgerCategory; collaboratorId?: string | null };

/** Decisión del CEO sobre un movimiento. Lo ya confirmado no se toca. */
export async function decideLedger(userId: string, entryId: string, decision: LedgerAction): Promise<LedgerEntry> {
  const project = await getActiveProject(userId);
  if (!project) throw new ProjectError("No hay un proyecto activo.", "Configura tu proyecto en su perfil.");
  const entry = (await listLedger(userId)).find((e) => e.id === entryId);
  if (!entry) throw new ProjectError("No encontré ese movimiento.", "Actualiza la pantalla.", 404);
  if (entry.status === "confirmed") {
    throw new ProjectError("Ese movimiento ya está asignado y no se modifica.", "Revisa el detalle de movimientos.");
  }

  let updated: LedgerEntry | null = null;
  if (decision.action === "confirm") {
    if (entry.status !== "proposed" || !entry.category || entry.projectId !== project.id) {
      throw new ProjectError("Este movimiento no tiene una propuesta para confirmar.", "Asígnalo tú.");
    }
    updated = await claimLedger(userId, entryId, ["proposed"], { assignment_status: "confirmed" });
  } else if (decision.action === "dismiss") {
    updated = await claimLedger(userId, entryId, ["proposed", "unassigned"], {
      assignment_status: "dismissed",
      project_id: null,
      category: null,
      question: null,
    });
  } else {
    const allowed: LedgerCategory[] =
      entry.direction === "in" ? ["INCOME"] : ["TEAM_PAYOUT", "PASS_THROUGH", "TAX_RESERVE"];
    if (!allowed.includes(decision.category)) {
      throw new ProjectError(
        entry.direction === "in"
          ? "Un cobro solo puede asignarse como ingreso del proyecto."
          : "Un pago saliente no puede ser un ingreso.",
        "Elige otra categoría.",
      );
    }
    let collaboratorId: string | null = null;
    if (decision.category === "TEAM_PAYOUT") {
      const members = await listMembers(userId, project.id);
      collaboratorId = decision.collaboratorId ?? entry.collaboratorId;
      if (!collaboratorId || !members.some((m) => m.collaboratorId === collaboratorId)) {
        throw new ProjectError("Elige a la persona del equipo que recibió el pago.", "No se asignó nada.");
      }
    }
    updated = await claimLedger(userId, entryId, ["proposed", "unassigned"], {
      assignment_status: "confirmed",
      assignment_source: "user",
      project_id: project.id,
      category: decision.category,
      collaborator_id: collaboratorId,
      question: null,
    });
  }
  if (!updated) {
    throw new ProjectError("El movimiento cambió mientras lo revisabas.", "Actualiza la pantalla.", 409);
  }
  await writeAudit({
    userId,
    actor: "user",
    action: updated.status === "dismissed" ? "project.ledger_dismissed" : "project.ledger_confirmed",
    entityId: updated.id,
    payload: { beloTxId: updated.beloTxId, category: updated.category, amount: updated.amount },
  });
  return updated;
}
