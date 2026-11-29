/**
 * `propose_payment`: de una frase a una propuesta validada.
 *
 * La IA solo extrae { persona, importe?, concepto? }. Todo lo demás sale de la
 * base de datos y del motor determinístico:
 *  - la persona debe existir en el equipo (nunca se crea un destinatario),
 *  - dirección y moneda vienen de su ficha,
 *  - el importe sin indicar es el pactado,
 *  - el motor decide; el modelo no puede permitir nada.
 */
import {
  createAdhocPayment,
  getOrCreatePayrollRun,
  listCollaborators,
  writeAudit,
  type CollaboratorRow,
} from "@/lib/db/queries";
import { loadRules } from "@/lib/engine/context";
import { decideDraft, quoteIfReady } from "@/lib/engine/payroll";
import { presentPayment, type PaymentView } from "@/lib/engine/present";
import { d, formatMoney } from "@/lib/money";
import { limaPeriod } from "@/lib/time";

export type ProposalInput = {
  collaborator: string;
  amount?: string | null;
  currency?: string | null;
  concept?: string | null;
  /** Texto original del usuario, solo para el registro. */
  requestText?: string;
};

export type ProposalResult =
  | { status: "needs_clarification"; question: string; options?: string[] }
  | { status: "blocked"; message: string; reasons: string[]; payment?: PaymentView }
  | { status: "proposed"; message: string; payment: PaymentView };

function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9@.\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export type Resolution =
  | { kind: "one"; collaborator: CollaboratorRow }
  | { kind: "many"; candidates: CollaboratorRow[] }
  | { kind: "none" };

/** Identifica inequívocamente a la persona. Si hay duda, no elige. */
export function resolveCollaborator(
  list: CollaboratorRow[],
  query: string,
): Resolution {
  const q = fold(query).replace(/^@/, "");
  if (!q) return { kind: "none" };
  const active = list.filter((c) => c.active);

  const exact = active.filter(
    (c) => fold(c.name) === q || fold(c.address).replace(/^@/, "") === q,
  );
  if (exact.length === 1) return { kind: "one", collaborator: exact[0] };
  if (exact.length > 1) return { kind: "many", candidates: exact };

  const words = q.split(" ");
  const partial = active.filter((c) => {
    const nameWords = fold(c.name).split(" ");
    return words.every((w) => nameWords.some((nw) => nw === w || nw.startsWith(w)));
  });
  if (partial.length === 1) return { kind: "one", collaborator: partial[0] };
  if (partial.length > 1) return { kind: "many", candidates: partial };
  return { kind: "none" };
}

/** Acepta "300", "300.50", "300,50" (con o sin moneda). Rechaza signos, letras y miles. */
export function parseAmount(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const match = /^\s*(\d[\d.,]*)\s*(?:usdt|usdc|usd)?\s*$/i.exec(String(raw));
  if (!match || match[1].length > 14) return null;
  const cleaned = match[1];
  const normalized = /^\d+,\d{1,2}$/.test(cleaned) ? cleaned.replace(",", ".") : cleaned;
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  return d(normalized).gt(0) ? d(normalized).toFixed(2) : null;
}

function cleanConcept(raw: string | null | undefined): string {
  const text = (raw ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return (text || "Honorarios").slice(0, 80);
}

export async function proposePayment(
  userId: string,
  input: ProposalInput,
): Promise<ProposalResult> {
  const team = await listCollaborators(userId);
  const resolution = resolveCollaborator(team, input.collaborator ?? "");

  if (resolution.kind === "many") {
    return {
      status: "needs_clarification",
      question: "¿A cuál de estas personas te refieres?",
      options: resolution.candidates.map((c) => c.name),
    };
  }
  if (resolution.kind === "none") {
    const message =
      "No encuentro a esa persona en tu equipo registrado, y no puedo pagar a alguien que no esté registrado.";
    await writeAudit({
      userId,
      actor: "agent",
      action: "agent.proposal_blocked",
      payload: {
        message,
        request: (input.requestText ?? input.collaborator ?? "").slice(0, 200),
      },
    });
    return { status: "blocked", message, reasons: [message] };
  }

  const collaborator = resolution.collaborator;

  let amount: string;
  if (input.amount === undefined || input.amount === null || input.amount === "") {
    amount = d(String(collaborator.agreed_amount)).toFixed(2);
  } else {
    const parsed = parseAmount(input.amount);
    if (!parsed) {
      return {
        status: "needs_clarification",
        question: `¿Qué importe quieres pagar a ${collaborator.name}? Indica un número positivo con hasta 2 decimales.`,
      };
    }
    amount = parsed;
  }

  const requested = (input.currency ?? "").trim().toUpperCase();
  const currency = requested === "USD" ? "USDT" : requested;
  if (currency && currency !== collaborator.currency) {
    const message = `${collaborator.name} cobra en ${collaborator.currency}; no puedo preparar el pago en ${currency}.`;
    await writeAudit({
      userId,
      actor: "agent",
      action: "agent.proposal_blocked",
      payload: { message, request: (input.requestText ?? "").slice(0, 200) },
    });
    return { status: "blocked", message, reasons: [message] };
  }

  const rules = await loadRules(userId);
  const run = await getOrCreatePayrollRun(userId, limaPeriod());
  const draft = await createAdhocPayment({
    userId,
    runId: String(run.id),
    collaboratorId: collaborator.id,
    amount,
    currency: collaborator.currency,
    addressType: collaborator.address_type,
    address: collaborator.address,
    state: "DRAFT",
    kind: "adhoc",
    concept: cleanConcept(input.concept),
  });
  await writeAudit({
    userId,
    actor: "agent",
    action: "payment.proposed",
    entityId: String(draft.id),
    payload: {
      recipient: collaborator.name,
      amount,
      currency: collaborator.currency,
      request: (input.requestText ?? "").slice(0, 200),
    },
  });

  const decided = await decideDraft(userId, String(draft.id), rules);
  const quoted = await quoteIfReady(userId, decided);
  const view = presentPayment(quoted, collaborator.name);
  const money = formatMoney(view.amount, view.currency);

  if (view.state === "BLOCKED") {
    return {
      status: "blocked",
      message: `No preparé el pago de ${money} a ${collaborator.name}. ${view.decisionText} No se movió dinero.`,
      reasons: view.reasons,
      payment: view,
    };
  }
  if (view.state === "NEEDS_EXCEPTION") {
    return {
      status: "proposed",
      message: `El pago de ${money} a ${collaborator.name} necesita tu permiso: ${view.reasons[0]} Puedes autorizarlo como excepción o pagar solo lo pactado.`,
      payment: view,
    };
  }
  if (view.state === "QUOTED") {
    return {
      status: "proposed",
      message: `Preparé ${money} para ${collaborator.name} (${view.concept}). ${view.decisionText} Revísalo y autorízalo en Pagos.`,
      payment: view,
    };
  }
  return {
    status: "blocked",
    message: `No pude cotizar el pago de ${money} a ${collaborator.name}. No se movió dinero.`,
    reasons: view.reasons,
    payment: view,
  };
}
