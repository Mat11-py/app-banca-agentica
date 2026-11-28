import type { Rules } from "@/lib/engine/rules.schema";
import type {
  BalanceCtx,
  CollaboratorCtx,
  EvaluateContext,
  NetworkCtx,
} from "@/lib/engine/rules";

export const baseRules: Rules = {
  allocation: {
    payroll: "40",
    taxes: "15",
    operations: "10",
  },
  payroll: {
    payday: { type: "last_day" },
    payAgreedAmountOnly: true,
    maxOverAgreedPct: "0",
  },
  destinations: {
    onlyRegisteredCollaborators: true,
  },
  limits: {
    outsidePayrollRequiresApprovalAbove: {
      amount: "500.00",
      currency: "USDT",
    },
    monthlyOutflowCap: { amount: "10000.00", currency: "USDT" },
  },
};

export const collaborator: CollaboratorCtx = {
  id: "col-1",
  active: true,
  agreedAmount: "700.00",
  currency: "USDT",
  address: "@lucia.equipo",
  addressType: "BELOTAG",
};

export const networks: NetworkCtx[] = [
  {
    addressType: "BELOTAG",
    available: true,
    minAmount: "1.00",
    maxAmount: "50000.00",
    fee: "0",
  },
];

export const balances: BalanceCtx[] = [
  { currency: "USDT", amount: "5000.00" },
];

export function ctx(partial?: Partial<EvaluateContext>): EvaluateContext {
  return {
    collaborator,
    balances,
    networks,
    periodPayments: [],
    monthlyOutflowSoFar: "0",
    ...partial,
  };
}
