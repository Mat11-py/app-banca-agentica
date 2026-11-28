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
}) {
  const { error } = await getSupabase().from("audit_log").insert({
    user_id: input.userId,
    actor: input.actor,
    action: input.action,
    payload: input.payload ?? null,
  });
  if (error) throw error;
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

export async function upsertPaymentDraft(input: {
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
}) {
  const { data: existing } = await getSupabase()
    .from("payments")
    .select("id")
    .eq("run_id", input.runId)
    .eq("collaborator_id", input.collaboratorId)
    .maybeSingle();

  const row = {
    user_id: input.userId,
    run_id: input.runId,
    collaborator_id: input.collaboratorId,
    amount: input.amount,
    currency: input.currency,
    address_type: input.addressType,
    address: input.address,
    state: input.state,
    rule_decision: input.ruleDecision ?? null,
    rule_reasons: input.ruleReasons ?? [],
    updated_at: new Date().toISOString(),
  };

  if (existing?.id) {
    const { data, error } = await getSupabase()
      .from("payments")
      .update(row)
      .eq("id", existing.id)
      .eq("user_id", input.userId)
      .select("*")
      .single();
    if (error) throw error;
    return data;
  }

  const { data, error } = await getSupabase()
    .from("payments")
    .insert(row)
    .select("*")
    .single();
  if (error) throw error;
  return data;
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

