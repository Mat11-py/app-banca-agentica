const AWAITING_BELO = new Set([
  "AWAITING_BELO_APPROVAL",
  "USER_APPROVED",
  "SUBMITTED",
  "PENDING",
  "UNKNOWN",
]);

const READY = new Set(["QUOTED", "READY"]);

export type PayrollSummary = {
  total: number;
  comply: number;
  exception: number;
  awaitingBelo: number;
  pendingApproval: number;
};

export function summarizePayroll(
  payments: Array<{ state?: unknown; rule_decision?: unknown }>,
): PayrollSummary {
  let comply = 0;
  let exception = 0;
  let awaitingBelo = 0;
  let pendingApproval = 0;

  for (const payment of payments) {
    const state = typeof payment.state === "string" ? payment.state : "";
    const decision =
      typeof payment.rule_decision === "string" ? payment.rule_decision : "";
    if (AWAITING_BELO.has(state)) {
      awaitingBelo += 1;
      pendingApproval += 1;
      continue;
    }
    if (state === "NEEDS_EXCEPTION" || decision === "NEEDS_EXCEPTION") {
      exception += 1;
      pendingApproval += 1;
      continue;
    }
    if (decision === "ALLOW" || READY.has(state) || state === "SUCCESS") {
      comply += 1;
      if (READY.has(state)) pendingApproval += 1;
    }
  }

  return {
    total: payments.length,
    comply,
    exception,
    awaitingBelo,
    pendingApproval,
  };
}
