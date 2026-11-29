import { getSupabase } from "./supabase";

export type BeloConnectionRow = {
  user_id: string;
  tokens_encrypted: string;
  scopes_ok: boolean;
  status: string;
};

export async function getOAuthClient(envId: string) {
  const { data, error } = await getSupabase()
    .from("oauth_clients")
    .select("client_information")
    .eq("id", envId)
    .maybeSingle();
  if (error) throw error;
  return data?.client_information ?? null;
}

export async function saveOAuthClient(
  envId: string,
  clientInformation: unknown,
) {
  const { error } = await getSupabase().from("oauth_clients").upsert({
    id: envId,
    client_information: clientInformation,
  });
  if (error) throw error;
}

export async function saveOAuthPending(state: string, codeVerifier: string) {
  const { error } = await getSupabase().from("oauth_pending").upsert({
    state,
    code_verifier: codeVerifier,
    created_at: new Date().toISOString(),
  });
  if (error) throw error;
}

export async function takeOAuthPending(state: string) {
  const db = getSupabase();
  const { data, error } = await db
    .from("oauth_pending")
    .select("code_verifier, created_at")
    .eq("state", state)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  await db.from("oauth_pending").delete().eq("state", state);
  const ageMs = Date.now() - new Date(data.created_at).getTime();
  if (ageMs > 10 * 60 * 1000) return null;
  return data.code_verifier as string;
}

export async function findUserByFingerprint(fingerprint: string) {
  const { data, error } = await getSupabase()
    .from("users")
    .select("id, account_fingerprint, display_name")
    .eq("account_fingerprint", fingerprint)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function createUser(fingerprint: string, displayName?: string) {
  const { data, error } = await getSupabase()
    .from("users")
    .insert({
      account_fingerprint: fingerprint,
      display_name: displayName ?? null,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data;
}

export async function upsertBeloConnection(input: {
  userId: string;
  tokensEncrypted: string;
  scopesOk: boolean;
  status?: string;
}) {
  const { error } = await getSupabase().from("belo_connections").upsert({
    user_id: input.userId,
    tokens_encrypted: input.tokensEncrypted,
    scopes_ok: input.scopesOk,
    status: input.status ?? "connected",
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

export async function getBeloConnection(
  userId: string,
): Promise<BeloConnectionRow | null> {
  const { data, error } = await getSupabase()
    .from("belo_connections")
    .select("user_id, tokens_encrypted, scopes_ok, status")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function markConnectionStatus(
  userId: string,
  status: string,
  scopesOk?: boolean,
) {
  const patch: Record<string, unknown> = {
    status,
    updated_at: new Date().toISOString(),
  };
  if (typeof scopesOk === "boolean") patch.scopes_ok = scopesOk;
  const { error } = await getSupabase()
    .from("belo_connections")
    .update(patch)
    .eq("user_id", userId);
  if (error) throw error;
}

export async function deleteBeloConnection(userId: string) {
  const { error } = await getSupabase()
    .from("belo_connections")
    .delete()
    .eq("user_id", userId);
  if (error) throw error;
}

export async function writeAudit(input: {
  userId: string;
  actor: "user" | "agent" | "system";
  action: string;
  payload?: unknown;
  /** Entidad a la que se refiere el evento (p. ej. el id del pago). */
  entityId?: string;
}) {
  const { error } = await getSupabase().from("audit_log").insert({
    user_id: input.userId,
    actor: input.actor,
    action: input.action,
    payload: input.payload ?? null,
    entity_id: input.entityId ?? null,
  });
  if (error) throw error;
}

export async function listAuditForEntity(userId: string, entityId: string) {
  const { data, error } = await getSupabase()
    .from("audit_log")
    .select("*")
    .eq("user_id", userId)
    .eq("entity_id", entityId)
    .order("id", { ascending: true });
  if (error) throw error;
  return data ?? [];
}

export async function listRecentAudit(userId: string, limit = 50) {
  const { data, error } = await getSupabase()
    .from("audit_log")
    .select("*")
    .eq("user_id", userId)
    .order("id", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data ?? [];
}

export type CollaboratorRow = {
  id: string;
  user_id: string;
  name: string;
  role: string | null;
  country: string | null;
  agreed_amount: string;
  currency: string;
  address_type: string;
  address: string;
  contact_id: string | null;
  client_tag: string | null;
  active: boolean;
};

export async function listCollaborators(userId: string) {
  const { data, error } = await getSupabase()
    .from("collaborators")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as CollaboratorRow[];
}

export async function upsertCollaborator(
  userId: string,
  input: {
    id?: string;
    name: string;
    role?: string;
    country?: string;
    agreedAmount: string;
    currency: string;
    addressType: string;
    address: string;
    contactId?: string;
    clientTag?: string;
    active?: boolean;
  },
) {
  const row = {
    user_id: userId,
    name: input.name,
    role: input.role ?? null,
    country: input.country ?? null,
    agreed_amount: input.agreedAmount,
    currency: input.currency,
    address_type: input.addressType,
    address: input.address,
    contact_id: input.contactId ?? null,
    client_tag: input.clientTag ?? null,
    active: input.active ?? true,
  };
  if (input.id) {
    const { data, error } = await getSupabase()
      .from("collaborators")
      .update(row)
      .eq("id", input.id)
      .eq("user_id", userId)
      .select("*")
      .single();
    if (error) throw error;
    return data as CollaboratorRow;
  }
  const { data, error } = await getSupabase()
    .from("collaborators")
    .insert(row)
    .select("*")
    .single();
  if (error) throw error;
  return data as CollaboratorRow;
}

export async function getActiveRules(userId: string) {
  const { data, error } = await getSupabase()
    .from("treasury_rules")
    .select("*")
    .eq("user_id", userId)
    .eq("status", "active")
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function getPayrollRun(userId: string, period: string) {
  const { data, error } = await getSupabase()
    .from("payroll_runs")
    .select("*")
    .eq("user_id", userId)
    .eq("period", period)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function getOrCreatePayrollRun(userId: string, period: string) {
  const existing = await getSupabase()
    .from("payroll_runs")
    .select("*")
    .eq("user_id", userId)
    .eq("period", period)
    .maybeSingle();
  if (existing.error) throw existing.error;
  if (existing.data) return existing.data;

  const { data, error } = await getSupabase()
    .from("payroll_runs")
    .insert({ user_id: userId, period, status: "draft" })
    .select("*")
    .single();
  if (error) throw error;
  return data;
}

export async function listPaymentsForRun(userId: string, runId: string) {
  const { data, error } = await getSupabase()
    .from("payments")
    .select("*")
    .eq("user_id", userId)
    .eq("run_id", runId);
  if (error) throw error;
  return data ?? [];
}

export type PaymentDraftInput = {
  userId: string;
  runId: string;
  collaboratorId: string;
  amount: string;
  currency: string;
  addressType: string;
  address: string;
  state: string;
  ruleDecision?: string;
  ruleReasons?: unknown;
  kind?: "payroll" | "adhoc";
  concept?: string | null;
  rulesVersion?: number | null;
};

const REWRITABLE = [
  "DRAFT",
  "BLOCKED",
  "NEEDS_EXCEPTION",
  "READY",
  "QUOTED",
  "QUOTE_EXPIRED",
  "FAILED_PREVIEW",
  "FAILED",
  "CANCELLED",
];

/**
 * Guarda el borrador de la nómina de un colaborador sin pisar pagos en curso.
 * Un pago enviado, aprobado, pendiente, exitoso o desconocido queda intacto
 * (H1): el UPDATE es condicional al estado y devuelve `locked: true`.
 */
export async function savePayrollDraft(input: PaymentDraftInput) {
  const db = getSupabase();
  const row = {
    user_id: input.userId,
    run_id: input.runId,
    collaborator_id: input.collaboratorId,
    amount: input.amount,
    currency: input.currency,
    address_type: input.addressType,
    address: input.address,
    state: input.state,
    kind: "payroll",
    concept: input.concept ?? null,
    rule_decision: input.ruleDecision ?? null,
    rule_reasons: input.ruleReasons ?? [],
    rules_version: input.rulesVersion ?? null,
    updated_at: new Date().toISOString(),
  };

  const findExisting = async () => {
    const { data, error } = await db
      .from("payments")
      .select("*")
      .eq("user_id", input.userId)
      .eq("run_id", input.runId)
      .eq("collaborator_id", input.collaboratorId)
      .eq("kind", "payroll")
      .maybeSingle();
    if (error) throw error;
    return data as Record<string, unknown> | null;
  };

  const existing = await findExisting();
  if (existing) {
    const { data, error } = await db
      .from("payments")
      .update({
        ...row,
        preview: null,
        quote_expires_at: null,
        quote_hash: null,
        approval_hash: null,
        user_approved_at: null,
        exception_approved_at: null,
        belo_transaction_id: null,
        belo_status: null,
        belo_approval: null,
        receipt: null,
        explanation: null,
      })
      .eq("id", existing.id as string)
      .eq("user_id", input.userId)
      .in("state", REWRITABLE)
      .select("*")
      .maybeSingle();
    if (error) throw error;
    if (data) return { payment: data as Record<string, unknown>, locked: false };
    const current = (await findExisting()) ?? existing;
    return { payment: current, locked: true };
  }

  const { data, error } = await db
    .from("payments")
    .insert(row)
    .select("*")
    .single();
  if (error) {
    // Otra solicitud creó la fila entre la lectura y la inserción.
    if ((error as { code?: string }).code === "23505") {
      const current = await findExisting();
      if (current) return { payment: current, locked: true };
    }
    throw error;
  }
  return { payment: data as Record<string, unknown>, locked: false };
}

/** Pago propuesto por el agente: siempre una fila nueva, nunca reescribe otra. */
export async function createAdhocPayment(
  input: PaymentDraftInput & { concept: string },
) {
  const { data, error } = await getSupabase()
    .from("payments")
    .insert({
      user_id: input.userId,
      run_id: input.runId,
      collaborator_id: input.collaboratorId,
      amount: input.amount,
      currency: input.currency,
      address_type: input.addressType,
      address: input.address,
      state: input.state,
      kind: "adhoc",
      concept: input.concept,
      rule_decision: input.ruleDecision ?? null,
      rule_reasons: input.ruleReasons ?? [],
      rules_version: input.rulesVersion ?? null,
      updated_at: new Date().toISOString(),
    })
    .select("*")
    .single();
  if (error) throw error;
  return data as Record<string, unknown>;
}

/**
 * Transición atómica: cambia el pago solo si sigue en uno de los estados
 * esperados. Devuelve la fila actualizada o `null` si otra solicitud ya
 * lo movió (H6).
 */
export async function claimPaymentState(
  userId: string,
  paymentId: string,
  from: string | string[],
  patch: Record<string, unknown>,
) {
  const states = Array.isArray(from) ? from : [from];
  const { data, error } = await getSupabase()
    .from("payments")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", paymentId)
    .eq("user_id", userId)
    .in("state", states)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  return (data as Record<string, unknown> | null) ?? null;
}

export async function listPaymentsForUser(userId: string, limit = 100) {
  const { data, error } = await getSupabase()
    .from("payments")
    .select("*, collaborators(name)")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as Array<Record<string, unknown>>;
}

export async function getCollaborator(userId: string, id: string) {
  const { data, error } = await getSupabase()
    .from("collaborators")
    .select("*")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return (data as CollaboratorRow | null) ?? null;
}

export async function setCollaboratorActive(
  userId: string,
  id: string,
  active: boolean,
) {
  const { data, error } = await getSupabase()
    .from("collaborators")
    .update({ active })
    .eq("id", id)
    .eq("user_id", userId)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  return (data as CollaboratorRow | null) ?? null;
}

// --- Usuarios demo ---------------------------------------------------------

const demoCache = new Map<string, boolean>();

export async function isDemoUser(userId: string): Promise<boolean> {
  const cached = demoCache.get(userId);
  if (cached !== undefined) return cached;
  const { data, error } = await getSupabase()
    .from("users")
    .select("id, is_demo")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  const value = Boolean(data?.is_demo);
  if (data) demoCache.set(userId, value);
  return value;
}

export async function createDemoUser() {
  const token = crypto.randomUUID();
  const { data, error } = await getSupabase()
    .from("users")
    .insert({
      account_fingerprint: `demo:${token}`,
      display_name: "Estudio Nómada (demo)",
      is_demo: true,
    })
    .select("id")
    .single();
  if (error) throw error;
  demoCache.set(data.id as string, true);
  return data as { id: string };
}

export function forgetDemoUser(userId: string) {
  demoCache.delete(userId);
}

export async function getDemoState<T = unknown>(userId: string) {
  const { data, error } = await getSupabase()
    .from("demo_state")
    .select("state")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return (data?.state as T | undefined) ?? null;
}

export async function saveDemoState(userId: string, state: unknown) {
  const { error } = await getSupabase().from("demo_state").upsert({
    user_id: userId,
    state,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

// --- Propuestas de distribución -------------------------------------------

/** Idempotente: una propuesta por ingreso. Si ya existe, devuelve `null`. */
export async function createDistributionProposal(input: {
  userId: string;
  sourceTransactionId: string;
  amount: string;
  currency: string;
  slices: unknown;
  ruleVersion: number;
}) {
  const { data, error } = await getSupabase()
    .from("distribution_proposals")
    .insert({
      user_id: input.userId,
      source_transaction_id: input.sourceTransactionId,
      amount: input.amount,
      currency: input.currency,
      slices: input.slices,
      rule_version: input.ruleVersion,
      status: "proposed",
    })
    .select("*")
    .single();
  if (error) {
    if ((error as { code?: string }).code === "23505") return null;
    throw error;
  }
  return data as Record<string, unknown>;
}

export async function listDistributionProposals(
  userId: string,
  status?: string,
) {
  let q = getSupabase()
    .from("distribution_proposals")
    .select("*")
    .eq("user_id", userId);
  if (status) q = q.eq("status", status);
  const { data, error } = await q.order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as Array<Record<string, unknown>>;
}

export async function getDistributionProposal(userId: string, id: string) {
  const { data, error } = await getSupabase()
    .from("distribution_proposals")
    .select("*")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return (data as Record<string, unknown> | null) ?? null;
}

/** Solo una propuesta pendiente puede decidirse, y una sola vez. */
export async function decideDistributionProposal(
  userId: string,
  id: string,
  status: "accepted" | "dismissed",
) {
  const { data, error } = await getSupabase()
    .from("distribution_proposals")
    .update({ status, decided_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", userId)
    .eq("status", "proposed")
    .select("*")
    .maybeSingle();
  if (error) throw error;
  return (data as Record<string, unknown> | null) ?? null;
}

export async function updatePayment(
  userId: string,
  paymentId: string,
  patch: Record<string, unknown>,
) {
  const { data, error } = await getSupabase()
    .from("payments")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", paymentId)
    .eq("user_id", userId)
    .select("*")
    .single();
  if (error) throw error;
  return data;
}

export async function getPayment(userId: string, paymentId: string) {
  const { data, error } = await getSupabase()
    .from("payments")
    .select("*")
    .eq("id", paymentId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function updatePayrollRunStatus(
  userId: string,
  runId: string,
  status: string,
) {
  const { error } = await getSupabase()
    .from("payroll_runs")
    .update({ status })
    .eq("id", runId)
    .eq("user_id", userId);
  if (error) throw error;
}

export async function getAgencyProfile(userId: string) {
  const { data, error } = await getSupabase()
    .from("agency_profile")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function upsertAgencyProfile(
  userId: string,
  profile: Record<string, unknown>,
) {
  const { data, error } = await getSupabase()
    .from("agency_profile")
    .upsert({ user_id: userId, ...profile, updated_at: new Date().toISOString() })
    .select("*")
    .single();
  if (error) throw error;
  return data;
}

export async function listAllocations(userId: string) {
  const { data, error } = await getSupabase()
    .from("allocations")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function saveAllocations(input: {
  userId: string;
  sourceTransactionId: string;
  ruleVersion: number;
  slices: Array<{ envelope: string; amount: string; currency: string }>;
}) {
  const rows = input.slices.map((s) => ({
    user_id: input.userId,
    source_transaction_id: input.sourceTransactionId,
    envelope: s.envelope,
    amount: s.amount,
    currency: s.currency,
    rule_version: input.ruleVersion,
  }));
  const { error } = await getSupabase().from("allocations").upsert(rows, {
    onConflict: "user_id,source_transaction_id,envelope",
  });
  if (error) throw error;
}

export async function upsertIncomeTag(input: {
  userId: string;
  transactionId: string;
  clientName: string | null;
  amount: string;
  currency: string;
}) {
  const { error } = await getSupabase().from("income_tags").upsert({
    user_id: input.userId,
    transaction_id: input.transactionId,
    client_name: input.clientName,
    amount: input.amount,
    currency: input.currency,
  });
  if (error) throw error;
}

export async function deleteIncomeForTransaction(
  userId: string,
  transactionId: string,
) {
  const db = getSupabase();
  const allocations = await db
    .from("allocations")
    .delete()
    .eq("user_id", userId)
    .eq("source_transaction_id", transactionId);
  if (allocations.error) throw allocations.error;
  const tags = await db
    .from("income_tags")
    .delete()
    .eq("user_id", userId)
    .eq("transaction_id", transactionId);
  if (tags.error) throw tags.error;
}

export async function listIncomeTags(userId: string) {
  const { data, error } = await getSupabase()
    .from("income_tags")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function listFxSnapshots(limit = 40) {
  const { data, error } = await getSupabase()
    .from("fx_snapshots")
    .select("*")
    .order("fetched_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data ?? [];
}

export async function getSupabasePayments(userId: string) {
  const { data, error } = await getSupabase()
    .from("payments")
    .select("*, collaborators(name)")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  return data ?? [];
}


/** Activa una nueva versión de reglas; la anterior queda reemplazada (nunca se borra). */
export async function activateRules(input: {
  userId: string;
  rawText: string;
  rules: unknown;
}) {
  const db = getSupabase();
  const { data: last, error: lastError } = await db
    .from("treasury_rules")
    .select("version")
    .eq("user_id", input.userId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (lastError) throw lastError;
  const version = Number(last?.version ?? 0) + 1;

  const { data, error } = await db
    .from("treasury_rules")
    .insert({
      user_id: input.userId,
      version,
      raw_text: input.rawText,
      rules: input.rules,
      ambiguities: [],
      status: "superseded",
      confirmed_at: new Date().toISOString(),
    })
    .select("*")
    .single();
  if (error) throw error;

  // Se reemplaza la regla activa y se activa la nueva; si algo falla, la anterior sigue vigente.
  const { error: supersedeError } = await db
    .from("treasury_rules")
    .update({ status: "superseded" })
    .eq("user_id", input.userId)
    .eq("status", "active");
  if (supersedeError) throw supersedeError;
  const { data: activated, error: activateError } = await db
    .from("treasury_rules")
    .update({ status: "active" })
    .eq("id", data.id)
    .eq("user_id", input.userId)
    .select("*")
    .single();
  if (activateError) throw activateError;
  return activated;
}
