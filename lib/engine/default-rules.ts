import type { Rules } from "./rules.schema";

/** Reglas por defecto para la demo hasta que el usuario active las suyas (F4). */
export const DEFAULT_RULES: Rules = {
  allocation: {
    payroll: "40",
    taxes: "15",
    operations: "10",
    freeCurrencyPreference: "USDT",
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
