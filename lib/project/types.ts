/** Tipos del perfil financiero por proyecto (tablas de 0006). */

export type PayModel = "fixed_monthly" | "per_deliverable" | "hourly" | "deliverables_extras";

export const PAY_MODELS: readonly PayModel[] = [
  "fixed_monthly",
  "per_deliverable",
  "hourly",
  "deliverables_extras",
];

export type LedgerCategory = "INCOME" | "TEAM_PAYOUT" | "PASS_THROUGH" | "TAX_RESERVE";

export const LEDGER_CATEGORIES: readonly LedgerCategory[] = [
  "INCOME",
  "TEAM_PAYOUT",
  "PASS_THROUGH",
  "TAX_RESERVE",
];

export type AssignmentStatus = "proposed" | "confirmed" | "unassigned" | "dismissed";
export type AssignmentSource = "reparto" | "client_match" | "suggestion" | "user" | "none";

export type Deliverable = { id: string; name: string; amount: string };

export type Project = {
  id: string;
  name: string;
  clientName: string;
  budget: string;
  currency: string;
  targetMarginPct: string;
  status: "active" | "closed";
  createdAt: string | null;
};

/** Persona del proyecto: condiciones (project_members) + destino (collaborators). */
export type Member = {
  memberId: string;
  collaboratorId: string;
  name: string;
  country: string | null;
  payModel: PayModel;
  rate: string;
  currency: string;
  deliverables: Deliverable[];
  addressType: string;
  address: string;
  active: boolean;
};

export type LedgerEntry = {
  id: string;
  beloTxId: string;
  projectId: string | null;
  category: LedgerCategory | null;
  collaboratorId: string | null;
  paymentId: string | null;
  direction: "in" | "out";
  amount: string;
  currency: string;
  counterparty: string | null;
  concept: string | null;
  question: string | null;
  source: AssignmentSource;
  status: AssignmentStatus;
  txAt: string | null;
  createdAt: string | null;
};

export type LineKind = "fixed" | "deliverable" | "hours" | "extra" | "expense" | "unknown";
export type LineStatus = "READY" | "NEEDS_APPROVAL" | "BLOCKED" | "EXPENSE";

export function s(v: unknown): string {
  return v === null || v === undefined ? "" : String(v);
}

export function payModelLabel(model: PayModel): string {
  switch (model) {
    case "fixed_monthly":
      return "Fijo mensual";
    case "per_deliverable":
      return "Por entregable";
    case "hourly":
      return "Por hora";
    case "deliverables_extras":
      return "Entregables y extras";
  }
}

export function categoryLabel(category: LedgerCategory | null): string {
  switch (category) {
    case "INCOME":
      return "Ingreso del proyecto";
    case "TEAM_PAYOUT":
      return "Pago al equipo";
    case "PASS_THROUGH":
      return "Gasto del proyecto";
    case "TAX_RESERVE":
      return "Reserva fiscal";
    default:
      return "Sin categoría";
  }
}
