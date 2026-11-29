/** Comprobante de decisión: todo lo necesario para auditar un pago. */
import {
  getCollaborator,
  getPayment,
  isDemoUser,
  listAuditForEntity,
} from "@/lib/db/queries";
import { summarizeStoredQuote } from "@/lib/engine/quote";
import { auditLabel, paymentStateLabel } from "@/lib/engine/payment-labels";
import { decisionSentence, formatWhen } from "@/lib/llm/explain";
import { d } from "@/lib/money";

export type Proof = {
  id: string;
  simulated: boolean;
  recipient: string;
  address: string;
  concept: string;
  amount: string;
  currency: string;
  fee: string | null;
  totalDebit: string | null;
  quote: { previewId: string; expiresAt: string; hash: string | null } | null;
  rules: {
    version: number | null;
    decision: string | null;
    decisionText: string;
    reasons: string[];
    exceptionApprovedAt: string | null;
  };
  authorization: {
    approvedAt: string | null;
    approvalHash: string | null;
  };
  beloTransactionId: string | null;
  result: { state: string; label: string; beloStatus: string | null; beloApproval: string | null };
  explanation: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  timeline: Array<{ at: string; label: string; actor: string; action: string }>;
};

function s(v: unknown) {
  return v === null || v === undefined ? "" : String(v);
}

export async function buildProof(userId: string, paymentId: string): Promise<Proof | null> {
  const payment = await getPayment(userId, paymentId);
  if (!payment) return null;
  const simulated = await isDemoUser(userId);
  const collaborator = payment.collaborator_id
    ? await getCollaborator(userId, s(payment.collaborator_id))
    : null;
  const quote = summarizeStoredQuote({
    id: s(payment.id),
    address: s(payment.address),
    address_type: s(payment.address_type),
    amount: s(payment.amount),
    currency: s(payment.currency),
    preview: payment.preview,
  });
  const events = await listAuditForEntity(userId, paymentId);
  const reasons = Array.isArray(payment.rule_reasons)
    ? (payment.rule_reasons as unknown[]).map(String)
    : [];
  const decision = payment.rule_decision ? s(payment.rule_decision) : null;
  return {
    id: s(payment.id),
    simulated,
    recipient: collaborator?.name ?? s(payment.address),
    address: s(payment.address),
    concept: s(payment.concept) || (payment.kind === "adhoc" ? "Pago" : "Nómina del mes"),
    amount: d(s(payment.amount) || "0").toFixed(2),
    currency: s(payment.currency),
    fee: quote ? quote.feeAmount : null,
    totalDebit: quote ? quote.totalDebit : null,
    quote: quote
      ? {
          previewId: quote.previewId,
          expiresAt: quote.expiresAt,
          hash: payment.quote_hash ? s(payment.quote_hash) : null,
        }
      : null,
    rules: {
      version: payment.rules_version === null || payment.rules_version === undefined
        ? null
        : Number(payment.rules_version),
      decision,
      decisionText: decisionSentence({
        decision,
        exceptionApproved: Boolean(payment.exception_approved_at),
        reasons,
      }),
      reasons,
      exceptionApprovedAt: payment.exception_approved_at ? s(payment.exception_approved_at) : null,
    },
    authorization: {
      approvedAt: payment.user_approved_at ? s(payment.user_approved_at) : null,
      approvalHash: payment.approval_hash ? s(payment.approval_hash) : null,
    },
    beloTransactionId: payment.belo_transaction_id ? s(payment.belo_transaction_id) : null,
    result: {
      state: s(payment.state),
      label: paymentStateLabel(s(payment.state), simulated),
      beloStatus: payment.belo_status ? s(payment.belo_status) : null,
      beloApproval: payment.belo_approval ? s(payment.belo_approval) : null,
    },
    explanation: payment.explanation ? s(payment.explanation) : null,
    createdAt: payment.created_at ? s(payment.created_at) : null,
    updatedAt: payment.updated_at ? s(payment.updated_at) : null,
    timeline: events.map((e) => ({
      at: formatWhen(s(e.created_at)),
      label: auditLabel(s(e.action)),
      actor: s(e.actor),
      action: s(e.action),
    })),
  };
}
