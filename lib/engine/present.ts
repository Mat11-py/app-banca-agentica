/** Vista de un pago apta para el cliente: sin datos internos ni secretos. */
import { quoteOf } from "@/lib/engine/executor";
import { decisionSentence } from "@/lib/llm/explain";
import { d } from "@/lib/money";

type Row = Record<string, unknown>;

export type PaymentView = {
  id: string;
  kind: "payroll" | "adhoc";
  recipient: string;
  address: string;
  addressType: string;
  concept: string;
  amount: string;
  currency: string;
  state: string;
  ruleDecision: string | null;
  reasons: string[];
  decisionText: string;
  exceptionApproved: boolean;
  quote: {
    hash: string;
    feeAmount: string;
    feeCurrency: string;
    totalDebit: string;
    expiresAt: string;
    destinationConfirmedByBelo: boolean;
  } | null;
  explanation: string | null;
  updatedAt: string | null;
  beloTransactionId: string | null;
  /** Línea del plan de liquidación que originó el pago, si viene de uno. */
  settlementLineId: string | null;
  /** Importe pactado de esa línea; `null` si no hay contrato (p. ej. un extra). */
  contractAmount: string | null;
};

function s(v: unknown) {
  return v === null || v === undefined ? "" : String(v);
}

export function presentPayment(row: Row, recipient?: string | null): PaymentView {
  const joined = (row.collaborators as { name?: string } | null | undefined)?.name;
  const quote = row.preview ? quoteOf(row) : null;
  const reasons = Array.isArray(row.rule_reasons)
    ? (row.rule_reasons as unknown[]).map(String)
    : [];
  const decision = row.rule_decision ? s(row.rule_decision) : null;
  const kind = row.kind === "adhoc" ? "adhoc" : "payroll";
  return {
    id: s(row.id),
    kind,
    recipient: recipient ?? joined ?? s(row.address),
    address: s(row.address),
    addressType: s(row.address_type),
    concept: s(row.concept) || (kind === "payroll" ? "Nómina del mes" : "Pago"),
    amount: d(s(row.amount) || "0").toFixed(2),
    currency: s(row.currency),
    state: s(row.state),
    ruleDecision: decision,
    reasons,
    decisionText: decisionSentence({
      decision,
      exceptionApproved: Boolean(row.exception_approved_at),
      reasons,
    }),
    exceptionApproved: Boolean(row.exception_approved_at),
    quote: quote
      ? {
          hash: quote.hash,
          feeAmount: quote.feeAmount,
          feeCurrency: quote.feeCurrency,
          totalDebit: quote.totalDebit,
          expiresAt: quote.expiresAt,
          destinationConfirmedByBelo: quote.destinationConfirmedByBelo,
        }
      : null,
    explanation: row.explanation ? s(row.explanation) : null,
    updatedAt: row.updated_at ? s(row.updated_at) : null,
    beloTransactionId: row.belo_transaction_id ? s(row.belo_transaction_id) : null,
    settlementLineId: row.settlement_line_id ? s(row.settlement_line_id) : null,
    contractAmount:
      row.contract_amount === null || row.contract_amount === undefined
        ? null
        : d(s(row.contract_amount)).toFixed(2),
  };
}
