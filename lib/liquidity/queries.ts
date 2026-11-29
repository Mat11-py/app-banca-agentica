import { getSupabase } from "@/lib/db/supabase";
import {
  DEFAULT_FX_RULES,
  DEFAULT_LIQUIDITY_RULES,
  FxRulesSchema,
  LiquidityRulesSchema,
  type FxRules,
  type LiquidityRules,
} from "@/lib/liquidity/rules";

type Row = Record<string, unknown>;

function isUnique(error: unknown) {
  return (error as { code?: string } | null)?.code === "23505";
}

// --- Reglas -----------------------------------------------------------------

export async function getLiquiditySettings(userId: string): Promise<{
  fxRules: FxRules;
  liquidityRules: LiquidityRules;
  version: number;
  stored: boolean;
}> {
  const { data, error } = await getSupabase()
    .from("liquidity_settings")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    return {
      fxRules: DEFAULT_FX_RULES,
      liquidityRules: DEFAULT_LIQUIDITY_RULES,
      version: 0,
      stored: false,
    };
  }
  // Reglas guardadas inválidas: se detiene todo antes que usar otras.
  return {
    fxRules: FxRulesSchema.parse(data.fx_rules ?? DEFAULT_FX_RULES),
    liquidityRules: data.liquidity_rules
      ? LiquidityRulesSchema.parse(data.liquidity_rules)
      : DEFAULT_LIQUIDITY_RULES,
    version: Number(data.version ?? 1),
    stored: true,
  };
}

export async function saveLiquiditySettings(
  userId: string,
  patch: { fxRules?: FxRules; liquidityRules?: LiquidityRules },
) {
  const current = await getLiquiditySettings(userId);
  const row = {
    user_id: userId,
    fx_rules: FxRulesSchema.parse(patch.fxRules ?? current.fxRules),
    liquidity_rules: LiquidityRulesSchema.parse(patch.liquidityRules ?? current.liquidityRules),
    version: current.version + 1,
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await getSupabase()
    .from("liquidity_settings")
    .upsert(row)
    .select("*")
    .single();
  if (error) throw error;
  return data as Row;
}

// --- Obligaciones -------------------------------------------------------------

export async function listObligations(userId: string) {
  const { data, error } = await getSupabase()
    .from("fx_obligations")
    .select("*")
    .eq("user_id", userId)
    .order("due_date", { ascending: true });
  if (error) throw error;
  return (data ?? []) as Row[];
}

export async function getObligation(userId: string, id: string) {
  const { data, error } = await getSupabase()
    .from("fx_obligations")
    .select("*")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return (data as Row | null) ?? null;
}

export async function createObligation(input: {
  userId: string;
  description: string;
  counterparty?: string | null;
  currency: string;
  amount: string;
  dueDate: string;
}) {
  const { data, error } = await getSupabase()
    .from("fx_obligations")
    .insert({
      user_id: input.userId,
      description: input.description,
      counterparty: input.counterparty ?? null,
      currency: input.currency,
      amount: input.amount,
      due_date: input.dueDate,
      status: "open",
    })
    .select("*")
    .single();
  if (error) throw error;
  return data as Row;
}

export async function setObligationStatus(
  userId: string,
  id: string,
  from: string[],
  status: string,
) {
  const { data, error } = await getSupabase()
    .from("fx_obligations")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", userId)
    .in("status", from)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  return (data as Row | null) ?? null;
}

// --- Conversiones -------------------------------------------------------------

export async function listConversions(userId: string) {
  const { data, error } = await getSupabase()
    .from("fx_conversions")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as Row[];
}

export async function getConversion(userId: string, id: string) {
  const { data, error } = await getSupabase()
    .from("fx_conversions")
    .select("*")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return (data as Row | null) ?? null;
}

/** Crea la conversión. Si ya hay una activa para la obligación, devuelve null (índice único). */
export async function createConversion(input: {
  userId: string;
  obligationId: string;
  pairCode: string;
  fromCurrency: string;
  toCurrency: string;
  toAmount: string;
  priority: boolean;
  reasons: string[];
}) {
  const { data, error } = await getSupabase()
    .from("fx_conversions")
    .insert({
      user_id: input.userId,
      obligation_id: input.obligationId,
      state: "READY",
      pair_code: input.pairCode,
      from_currency: input.fromCurrency,
      to_currency: input.toCurrency,
      to_amount: input.toAmount,
      priority: input.priority,
      rule_reasons: input.reasons,
    })
    .select("*")
    .single();
  if (error) {
    if (isUnique(error)) return null;
    throw error;
  }
  return data as Row;
}

/** Transición atómica: solo cambia si sigue en uno de los estados esperados. */
export async function claimConversion(
  userId: string,
  id: string,
  from: string | string[],
  patch: Row,
) {
  const states = Array.isArray(from) ? from : [from];
  const { data, error } = await getSupabase()
    .from("fx_conversions")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", userId)
    .in("state", states)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  return (data as Row | null) ?? null;
}

// --- Movimientos de rendimiento (solo demo) ------------------------------------

export async function listYieldMoves(userId: string) {
  const { data, error } = await getSupabase()
    .from("yield_moves")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as Row[];
}

export async function getYieldMove(userId: string, id: string) {
  const { data, error } = await getSupabase()
    .from("yield_moves")
    .select("*")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return (data as Row | null) ?? null;
}

export async function createYieldMove(input: {
  userId: string;
  direction: "allocate" | "redeem";
  productId: string;
  amount: string;
  currency: string;
  terms: Row;
  termsHash: string;
  simulated: boolean;
}) {
  const { data, error } = await getSupabase()
    .from("yield_moves")
    .insert({
      user_id: input.userId,
      direction: input.direction,
      product_id: input.productId,
      amount: input.amount,
      currency: input.currency,
      state: "PROPOSED",
      simulated: input.simulated,
      terms: input.terms,
      terms_hash: input.termsHash,
    })
    .select("*")
    .single();
  if (error) {
    if (isUnique(error)) return null;
    throw error;
  }
  return data as Row;
}

export async function claimYieldMove(
  userId: string,
  id: string,
  from: string | string[],
  patch: Row,
) {
  const states = Array.isArray(from) ? from : [from];
  const { data, error } = await getSupabase()
    .from("yield_moves")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", userId)
    .in("state", states)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  return (data as Row | null) ?? null;
}
