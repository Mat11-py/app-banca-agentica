/**
 * Acceso a las tablas del perfil por proyecto. Toda consulta va acotada al
 * usuario (aislamiento entre cuentas) y las transiciones son condicionales:
 * cambian una fila solo si sigue en el estado esperado.
 */
import { getSupabase } from "@/lib/db/supabase";
import { d } from "@/lib/money";
import {
  s,
  type AssignmentSource,
  type AssignmentStatus,
  type Deliverable,
  type LedgerCategory,
  type LedgerEntry,
  type Member,
  type PayModel,
  type Project,
} from "@/lib/project/types";

type Row = Record<string, unknown>;

function money(v: unknown): string {
  const text = s(v);
  return /^-?\d+(\.\d+)?$/.test(text) ? d(text).toFixed(2) : "0.00";
}

function isConflict(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "23505";
}

// --- Proyecto ---------------------------------------------------------------

export function toProject(row: Row): Project {
  return {
    id: s(row.id),
    name: s(row.name),
    clientName: s(row.client_name),
    budget: money(row.budget_amount),
    currency: s(row.currency) || "USDT",
    targetMarginPct: d(s(row.target_margin_pct) || "0").toString(),
    status: row.status === "closed" ? "closed" : "active",
    createdAt: row.created_at ? s(row.created_at) : null,
  };
}

export async function getActiveProject(userId: string): Promise<Project | null> {
  const { data, error } = await getSupabase()
    .from("projects")
    .select("*")
    .eq("user_id", userId)
    .eq("status", "active")
    .maybeSingle();
  if (error) throw error;
  return data ? toProject(data as Row) : null;
}

export async function createProject(
  userId: string,
  input: { name: string; clientName: string; budget: string; currency: string; targetMarginPct: string },
): Promise<Project | null> {
  const { data, error } = await getSupabase()
    .from("projects")
    .insert({
      user_id: userId,
      name: input.name,
      client_name: input.clientName,
      budget_amount: input.budget,
      currency: input.currency,
      target_margin_pct: input.targetMarginPct,
      status: "active",
    })
    .select("*")
    .single();
  if (error) {
    if (isConflict(error)) return null;
    throw error;
  }
  return toProject(data as Row);
}

export async function updateProject(
  userId: string,
  projectId: string,
  patch: { name: string; clientName: string; budget: string; targetMarginPct: string },
): Promise<Project | null> {
  const { data, error } = await getSupabase()
    .from("projects")
    .update({
      name: patch.name,
      client_name: patch.clientName,
      budget_amount: patch.budget,
      target_margin_pct: patch.targetMarginPct,
      updated_at: new Date().toISOString(),
    })
    .eq("id", projectId)
    .eq("user_id", userId)
    .eq("status", "active")
    .select("*")
    .maybeSingle();
  if (error) throw error;
  return data ? toProject(data as Row) : null;
}

// --- Equipo del proyecto ------------------------------------------------------

function parseDeliverables(raw: unknown): Deliverable[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const o = item as Row;
    const id = s(o.id);
    const name = s(o.name).trim();
    const amount = s(o.amount);
    if (!id || !name || !/^\d+(\.\d+)?$/.test(amount)) return [];
    return [{ id, name: name.slice(0, 80), amount: d(amount).toFixed(2) }];
  });
}

const PAY_MODEL_SET = new Set<string>(["fixed_monthly", "per_deliverable", "hourly", "deliverables_extras"]);

export async function listMembers(userId: string, projectId: string): Promise<Member[]> {
  const db = getSupabase();
  const [members, collaborators] = await Promise.all([
    db.from("project_members").select("*").eq("user_id", userId).eq("project_id", projectId),
    db.from("collaborators").select("*").eq("user_id", userId).order("created_at", { ascending: true }),
  ]);
  if (members.error) throw members.error;
  if (collaborators.error) throw collaborators.error;
  const byCollaborator = new Map(
    ((members.data ?? []) as Row[]).map((m) => [s(m.collaborator_id), m]),
  );
  return ((collaborators.data ?? []) as Row[]).flatMap((c) => {
    const m = byCollaborator.get(s(c.id));
    if (!m || !PAY_MODEL_SET.has(s(m.pay_model))) return [];
    return [
      {
        memberId: s(m.id),
        collaboratorId: s(c.id),
        name: s(c.name),
        country: c.country ? s(c.country) : null,
        payModel: s(m.pay_model) as PayModel,
        rate: money(m.rate_amount),
        currency: s(c.currency) || "USDT",
        deliverables: parseDeliverables(m.deliverables),
        addressType: s(c.address_type),
        address: s(c.address),
        active: c.active !== false,
      },
    ];
  });
}

export async function upsertMember(
  userId: string,
  projectId: string,
  collaboratorId: string,
  input: { payModel: PayModel; rate: string; deliverables: Deliverable[] },
) {
  const db = getSupabase();
  const existing = await db
    .from("project_members")
    .select("id")
    .eq("user_id", userId)
    .eq("project_id", projectId)
    .eq("collaborator_id", collaboratorId)
    .maybeSingle();
  if (existing.error) throw existing.error;
  const row = {
    pay_model: input.payModel,
    rate_amount: input.rate,
    deliverables: input.deliverables,
  };
  if (existing.data) {
    const { error } = await db
      .from("project_members")
      .update(row)
      .eq("id", s((existing.data as Row).id))
      .eq("user_id", userId);
    if (error) throw error;
    return;
  }
  const { error } = await db.from("project_members").insert({
    user_id: userId,
    project_id: projectId,
    collaborator_id: collaboratorId,
    ...row,
  });
  if (error) throw error;
}

export async function removeMember(userId: string, projectId: string, collaboratorId: string) {
  const { error } = await getSupabase()
    .from("project_members")
    .delete()
    .eq("user_id", userId)
    .eq("project_id", projectId)
    .eq("collaborator_id", collaboratorId);
  if (error) throw error;
}

// --- Política -----------------------------------------------------------------

export async function listPolicyRows(userId: string, projectId: string): Promise<Row[]> {
  const { data, error } = await getSupabase()
    .from("project_policies")
    .select("*")
    .eq("user_id", userId)
    .eq("project_id", projectId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as Row[];
}

export async function getActivePolicyRow(userId: string, projectId: string): Promise<Row | null> {
  const { data, error } = await getSupabase()
    .from("project_policies")
    .select("*")
    .eq("user_id", userId)
    .eq("project_id", projectId)
    .eq("status", "active")
    .maybeSingle();
  if (error) throw error;
  return (data as Row | null) ?? null;
}

export async function getPolicyRow(userId: string, id: string): Promise<Row | null> {
  const { data, error } = await getSupabase()
    .from("project_policies")
    .select("*")
    .eq("user_id", userId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return (data as Row | null) ?? null;
}

export async function insertPolicyDraft(input: {
  userId: string;
  projectId: string;
  rawText: string;
  policy: unknown;
  answers: Record<string, string>;
  assumptions: string[];
  contentHash: string;
}): Promise<Row> {
  const { data, error } = await getSupabase()
    .from("project_policies")
    .insert({
      user_id: input.userId,
      project_id: input.projectId,
      raw_text: input.rawText,
      policy: input.policy,
      answers: input.answers,
      assumptions: input.assumptions,
      content_hash: input.contentHash,
      status: "draft",
      version: null,
    })
    .select("*")
    .single();
  if (error) throw error;
  return data as Row;
}

/** Reserva un número de versión para el borrador. `null` si otra confirmación lo tomó. */
export async function reservePolicyVersion(
  userId: string,
  policyId: string,
  version: number,
): Promise<Row | null> {
  const { data, error } = await getSupabase()
    .from("project_policies")
    .update({ version })
    .eq("id", policyId)
    .eq("user_id", userId)
    .eq("status", "draft")
    .select("*")
    .maybeSingle();
  if (error) {
    if (isConflict(error)) return null;
    throw error;
  }
  return (data as Row | null) ?? null;
}

export async function supersedeOlderPolicies(userId: string, projectId: string, version: number) {
  const rows = await listPolicyRows(userId, projectId);
  for (const row of rows) {
    if (row.status !== "active" || Number(row.version ?? 0) >= version) continue;
    const { error } = await getSupabase()
      .from("project_policies")
      .update({ status: "superseded" })
      .eq("id", s(row.id))
      .eq("user_id", userId)
      .eq("status", "active");
    if (error) throw error;
  }
}

export async function activatePolicyRow(userId: string, policyId: string): Promise<Row | null> {
  const { data, error } = await getSupabase()
    .from("project_policies")
    .update({ status: "active", confirmed_at: new Date().toISOString() })
    .eq("id", policyId)
    .eq("user_id", userId)
    .eq("status", "draft")
    .select("*")
    .maybeSingle();
  if (error) {
    if (isConflict(error)) return null;
    throw error;
  }
  return (data as Row | null) ?? null;
}

export async function discardPolicyDraft(userId: string, policyId: string) {
  const { error } = await getSupabase()
    .from("project_policies")
    .update({ status: "discarded" })
    .eq("id", policyId)
    .eq("user_id", userId)
    .eq("status", "draft");
  if (error) throw error;
}

// --- Ledger -------------------------------------------------------------------

export function toLedger(row: Row): LedgerEntry {
  return {
    id: s(row.id),
    beloTxId: s(row.belo_tx_id),
    projectId: row.project_id ? s(row.project_id) : null,
    category: row.category ? (s(row.category) as LedgerCategory) : null,
    collaboratorId: row.collaborator_id ? s(row.collaborator_id) : null,
    paymentId: row.payment_id ? s(row.payment_id) : null,
    direction: row.direction === "in" ? "in" : "out",
    amount: money(row.amount),
    currency: s(row.currency),
    counterparty: row.counterparty ? s(row.counterparty) : null,
    concept: row.concept ? s(row.concept) : null,
    question: row.question ? s(row.question) : null,
    source: s(row.assignment_source) as AssignmentSource,
    status: s(row.assignment_status) as AssignmentStatus,
    txAt: row.tx_at ? s(row.tx_at) : null,
    createdAt: row.created_at ? s(row.created_at) : null,
  };
}

export async function listLedger(userId: string): Promise<LedgerEntry[]> {
  const { data, error } = await getSupabase()
    .from("project_ledger")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return ((data ?? []) as Row[]).map(toLedger);
}

export type LedgerInsert = {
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
};

/** Una fila por movimiento: si ya existe, no se toca y devuelve `null`. */
export async function insertLedger(userId: string, entry: LedgerInsert): Promise<LedgerEntry | null> {
  const { data, error } = await getSupabase()
    .from("project_ledger")
    .insert({
      user_id: userId,
      belo_tx_id: entry.beloTxId,
      project_id: entry.projectId,
      category: entry.category,
      collaborator_id: entry.collaboratorId,
      payment_id: entry.paymentId,
      direction: entry.direction,
      amount: entry.amount,
      currency: entry.currency,
      counterparty: entry.counterparty,
      concept: entry.concept,
      question: entry.question,
      assignment_source: entry.source,
      assignment_status: entry.status,
      tx_at: entry.txAt,
      decided_at: entry.status === "confirmed" ? new Date().toISOString() : null,
    })
    .select("*")
    .single();
  if (error) {
    if (isConflict(error)) return null;
    throw error;
  }
  return toLedger(data as Row);
}

/** Cambia una asignación solo si sigue en uno de los estados esperados. */
export async function claimLedger(
  userId: string,
  id: string,
  from: AssignmentStatus[],
  patch: Row,
): Promise<LedgerEntry | null> {
  const { data, error } = await getSupabase()
    .from("project_ledger")
    .update({ ...patch, decided_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", userId)
    .in("assignment_status", from)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  return data ? toLedger(data as Row) : null;
}

// --- Liquidaciones --------------------------------------------------------------

export async function insertSettlement(row: Row): Promise<Row | null> {
  const { data, error } = await getSupabase().from("settlements").insert(row).select("*").single();
  if (error) {
    if (isConflict(error)) return null;
    throw error;
  }
  return data as Row;
}

export async function getSettlement(userId: string, id: string): Promise<Row | null> {
  const { data, error } = await getSupabase()
    .from("settlements")
    .select("*")
    .eq("user_id", userId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return (data as Row | null) ?? null;
}

export async function listSettlements(userId: string, projectId: string): Promise<Row[]> {
  const { data, error } = await getSupabase()
    .from("settlements")
    .select("*")
    .eq("user_id", userId)
    .eq("project_id", projectId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as Row[];
}

export async function claimSettlement(
  userId: string,
  id: string,
  from: string,
  patch: Row,
): Promise<Row | null> {
  const { data, error } = await getSupabase()
    .from("settlements")
    .update(patch)
    .eq("id", id)
    .eq("user_id", userId)
    .eq("status", from)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  return (data as Row | null) ?? null;
}

export async function discardDraftSettlements(userId: string, projectId: string) {
  const { error } = await getSupabase()
    .from("settlements")
    .update({ status: "discarded", decided_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("project_id", projectId)
    .eq("status", "draft");
  if (error) throw error;
}

export async function insertLines(rows: Row[]) {
  if (rows.length === 0) return;
  const { error } = await getSupabase().from("settlement_lines").insert(rows);
  if (error) throw error;
}

export async function listLines(userId: string, settlementId: string): Promise<Row[]> {
  const { data, error } = await getSupabase()
    .from("settlement_lines")
    .select("*")
    .eq("user_id", userId)
    .eq("settlement_id", settlementId)
    .order("position", { ascending: true });
  if (error) throw error;
  return (data ?? []) as Row[];
}

export async function listProjectLines(userId: string, projectId: string): Promise<Row[]> {
  const { data, error } = await getSupabase()
    .from("settlement_lines")
    .select("*")
    .eq("user_id", userId)
    .eq("project_id", projectId);
  if (error) throw error;
  return (data ?? []) as Row[];
}

export async function getLine(userId: string, id: string): Promise<Row | null> {
  const { data, error } = await getSupabase()
    .from("settlement_lines")
    .select("*")
    .eq("user_id", userId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return (data as Row | null) ?? null;
}

/** Reclama la línea (entregable o mes fijo). `null` si otra línea ya lo reclamó. */
export async function claimLine(userId: string, id: string): Promise<Row | null> {
  const { data, error } = await getSupabase()
    .from("settlement_lines")
    .update({ claim_status: "claimed" })
    .eq("id", id)
    .eq("user_id", userId)
    .eq("claim_status", "open")
    .select("*")
    .maybeSingle();
  if (error) {
    if (isConflict(error)) return null;
    throw error;
  }
  return (data as Row | null) ?? null;
}

export async function updateLine(userId: string, id: string, patch: Row) {
  const { error } = await getSupabase()
    .from("settlement_lines")
    .update(patch)
    .eq("id", id)
    .eq("user_id", userId);
  if (error) throw error;
}

/** Vincula un pago con su proyecto y su línea de liquidación. */
export async function linkPayment(
  userId: string,
  paymentId: string,
  link: { projectId: string; settlementLineId: string; contractAmount: string | null },
) {
  const { error } = await getSupabase()
    .from("payments")
    .update({
      project_id: link.projectId,
      settlement_line_id: link.settlementLineId,
      contract_amount: link.contractAmount,
    })
    .eq("id", paymentId)
    .eq("user_id", userId);
  if (error) throw error;
}
