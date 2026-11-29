/**
 * Almacén en memoria con la parte de la API de supabase-js que usa la app.
 *
 * Usos: pruebas automáticas y ejecución local sin Supabase (demo).
 * No se usa en producción: `getSupabase()` exige credenciales reales allí.
 * Imita la semántica relevante de Postgres/PostgREST:
 *  - restricciones únicas (incluido el índice parcial de nómina),
 *  - numéricos devueltos como número,
 *  - `audit_log` de solo inserción,
 *  - UPDATE condicional atómico (cada operación se ejecuta de forma síncrona).
 */
import { randomUUID } from "node:crypto";

type Row = Record<string, unknown>;
type Store = { tables: Record<string, Row[]>; seq: number };
type DbError = { code?: string; message: string };
type Result = { data: unknown; error: DbError | null };

const globalKey = "__repartoMemoryStore";

function store(): Store {
  const g = globalThis as unknown as Record<string, Store | undefined>;
  if (!g[globalKey]) g[globalKey] = { tables: {}, seq: 0 };
  return g[globalKey]!;
}

export function resetMemoryStore() {
  const g = globalThis as unknown as Record<string, Store | undefined>;
  g[globalKey] = { tables: {}, seq: 0 };
}

/** Tablas del perfil por proyecto (migración 0006). */
const PROJECT_TABLES = [
  "projects",
  "project_members",
  "project_policies",
  "project_ledger",
  "settlements",
  "settlement_lines",
];

const UUID_TABLES = new Set([
  "users",
  "treasury_rules",
  "collaborators",
  "allocations",
  "payroll_runs",
  "payments",
  "fx_alerts",
  "distribution_proposals",
  "fx_obligations",
  "fx_conversions",
  "yield_moves",
  ...PROJECT_TABLES,
]);
const SERIAL_TABLES = new Set(["audit_log", "fx_snapshots", "chat_messages", "rate_events"]);
const CREATED_AT_TABLES = new Set([
  "users",
  "treasury_rules",
  "collaborators",
  "allocations",
  "payroll_runs",
  "payments",
  "audit_log",
  "income_tags",
  "distribution_proposals",
  "oauth_pending",
  "rate_events",
  "fx_obligations",
  "fx_conversions",
  "yield_moves",
  ...PROJECT_TABLES,
]);
const NUMERIC_COLUMNS = new Set([
  "amount",
  "agreed_amount",
  "from_amount",
  "to_amount",
  "effective_rate",
  "fee_amount",
  "budget_amount",
  "rate_amount",
  "target_margin_pct",
  "contract_amount",
]);

/** Índices únicos parciales (mismas condiciones que en las migraciones). */
const FX_ACTIVE = ["READY", "QUOTED", "USER_APPROVED", "CONFIRMING", "SUBMITTED", "AWAITING_BELO_APPROVAL", "PENDING", "UNKNOWN"];
const YIELD_ACTIVE = ["PROPOSED", "APPROVED", "PROCESSING"];

const UNIQUE: Record<string, string[][]> = {
  users: [["account_fingerprint"]],
  payroll_runs: [["user_id", "period"]],
  allocations: [["user_id", "source_transaction_id", "envelope"]],
  income_tags: [["user_id", "transaction_id"]],
  oauth_clients: [["id"]],
  oauth_pending: [["state"]],
  belo_connections: [["user_id"]],
  agency_profile: [["user_id"]],
  demo_state: [["user_id"]],
  liquidity_settings: [["user_id"]],
  distribution_proposals: [["user_id", "source_transaction_id"]],
  project_members: [["project_id", "collaborator_id"]],
  project_ledger: [["user_id", "belo_tx_id"]],
  settlement_lines: [["settlement_id", "position"]],
};

/**
 * Índices únicos parciales de 0006: [tabla, nombre, condición de la fila, columnas].
 * Misma semántica que en Postgres (probado en migrations.pg.test.ts).
 */
const PARTIAL_UNIQUE: Array<[string, string, (r: Row) => boolean, string[]]> = [
  ["projects", "projects_one_active_per_user", (r) => r.status === "active", ["user_id"]],
  ["project_policies", "project_policies_one_active", (r) => r.status === "active", ["project_id"]],
  [
    "project_policies",
    "project_policies_version",
    (r) => r.version !== null && r.version !== undefined,
    ["project_id", "version"],
  ],
  ["settlements", "settlements_one_draft_per_project", (r) => r.status === "draft", ["project_id"]],
  [
    "settlement_lines",
    "settlement_lines_one_claim",
    (r) => r.claim_status === "claimed" && r.claim_key !== null && r.claim_key !== undefined,
    ["project_id", "claim_key"],
  ],
  [
    "payments",
    "payments_one_per_settlement_line",
    (r) => r.settlement_line_id !== null && r.settlement_line_id !== undefined,
    ["settlement_line_id"],
  ],
];

const PRIMARY: Record<string, string[]> = {
  oauth_clients: ["id"],
  oauth_pending: ["state"],
  belo_connections: ["user_id"],
  agency_profile: ["user_id"],
  demo_state: ["user_id"],
  liquidity_settings: ["user_id"],
  income_tags: ["user_id", "transaction_id"],
  allocations: ["user_id", "source_transaction_id", "envelope"],
};

function table(name: string): Row[] {
  const s = store();
  if (!s.tables[name]) s.tables[name] = [];
  return s.tables[name];
}

function withDefaults(name: string, input: Row): Row {
  const row: Row = { ...input };
  const now = new Date().toISOString();
  if (UUID_TABLES.has(name) && row.id === undefined) row.id = randomUUID();
  if (SERIAL_TABLES.has(name) && row.id === undefined) row.id = ++store().seq;
  if (CREATED_AT_TABLES.has(name) && row.created_at === undefined) {
    row.created_at = now;
  }
  if (name === "collaborators" && row.active === undefined) row.active = true;
  if (name === "users" && row.is_demo === undefined) row.is_demo = false;
  if (name === "payments") {
    if (row.kind === undefined) row.kind = "payroll";
    if (row.updated_at === undefined) row.updated_at = now;
  }
  if (["fx_obligations", "fx_conversions", "yield_moves", "liquidity_settings"].includes(name)) {
    if (row.updated_at === undefined) row.updated_at = now;
  }
  if (name === "fx_obligations" && row.status === undefined) row.status = "open";
  if (name === "fx_conversions" && row.priority === undefined) row.priority = false;
  if (name === "liquidity_settings" && row.version === undefined) row.version = 1;
  if (name === "treasury_rules" && row.status === undefined) row.status = "draft";
  if (name === "payroll_runs" && row.status === undefined) row.status = "draft";
  if (name === "distribution_proposals" && row.status === undefined) {
    row.status = "proposed";
  }
  if (name === "belo_connections") {
    if (row.status === undefined) row.status = "connected";
    if (row.scopes_ok === undefined) row.scopes_ok = false;
  }
  if (name === "projects") {
    if (row.status === undefined) row.status = "active";
    if (row.currency === undefined) row.currency = "USDT";
    if (row.updated_at === undefined) row.updated_at = now;
  }
  if (name === "project_members" && row.deliverables === undefined) row.deliverables = [];
  if (name === "project_policies") {
    if (row.status === undefined) row.status = "draft";
    if (row.version === undefined) row.version = null;
    if (row.answers === undefined) row.answers = {};
    if (row.assumptions === undefined) row.assumptions = [];
  }
  if (name === "settlements") {
    if (row.status === undefined) row.status = "draft";
    for (const [key, value] of [["items", []], ["answers", {}], ["pending", []], ["flags", []]] as const) {
      if (row[key] === undefined) row[key] = structuredClone(value);
    }
  }
  if (name === "settlement_lines") {
    if (row.claim_status === undefined) row.claim_status = "open";
    if (row.reasons === undefined) row.reasons = [];
    if (row.calc === undefined) row.calc = {};
  }
  return row;
}

function toOutput(name: string, row: Row): Row {
  const out: Row = structuredClone(row);
  for (const key of Object.keys(out)) {
    if (NUMERIC_COLUMNS.has(key) && typeof out[key] === "string") {
      const n = Number(out[key]);
      if (Number.isFinite(n)) out[key] = n;
    }
  }
  if (name === "payments" && out.collaborator_id) {
    const col = table("collaborators").find((c) => c.id === out.collaborator_id);
    out.collaborators = col ? { name: col.name } : null;
  }
  return out;
}

function violatesUnique(name: string, row: Row, ignore?: Row): DbError | null {
  const rows = table(name);
  for (const keys of UNIQUE[name] ?? []) {
    if (
      rows.some((r) => r !== ignore && keys.every((k) => r[k] === row[k]))
    ) {
      return {
        code: "23505",
        message: `duplicate key value violates unique constraint on ${name}(${keys.join(",")})`,
      };
    }
  }
  if (name === "fx_conversions" && FX_ACTIVE.includes(String(row.state))) {
    const dup = rows.some(
      (r) => r !== ignore && r.obligation_id === row.obligation_id && FX_ACTIVE.includes(String(r.state)),
    );
    if (dup) {
      return { code: "23505", message: "duplicate key value violates unique index fx_conversions_one_active_per_obligation" };
    }
  }
  if (name === "yield_moves" && YIELD_ACTIVE.includes(String(row.state))) {
    const dup = rows.some(
      (r) =>
        r !== ignore &&
        r.user_id === row.user_id &&
        r.direction === row.direction &&
        YIELD_ACTIVE.includes(String(r.state)),
    );
    if (dup) {
      return { code: "23505", message: "duplicate key value violates unique index yield_moves_one_active_per_direction" };
    }
  }
  for (const [tableName, index, applies, keys] of PARTIAL_UNIQUE) {
    if (tableName !== name || !applies(row)) continue;
    const dup = rows.some(
      (r) => r !== ignore && applies(r) && keys.every((k) => r[k] === row[k]),
    );
    if (dup) {
      return { code: "23505", message: `duplicate key value violates unique index ${index}` };
    }
  }
  if (name === "payments" && row.kind === "payroll") {
    const dup = rows.some(
      (r) =>
        r !== ignore &&
        r.kind === "payroll" &&
        r.run_id === row.run_id &&
        r.collaborator_id === row.collaborator_id,
    );
    if (dup) {
      return {
        code: "23505",
        message: "duplicate key value violates unique index payments_one_payroll_per_run",
      };
    }
  }
  return null;
}

type Op = "select" | "insert" | "update" | "delete" | "upsert";

class Query implements PromiseLike<Result> {
  private op: Op = "select";
  private payload: Row | Row[] | null = null;
  private filters: Array<(r: Row) => boolean> = [];
  private orderCol: string | null = null;
  private ascending = true;
  private limitN: number | null = null;
  private onConflict: string[] | null = null;
  private returning = false;
  private mode: "many" | "single" | "maybe" = "many";
  private countMode = false;
  private head = false;

  constructor(private readonly name: string) {}

  select(_columns?: string, opts?: { count?: "exact"; head?: boolean }) {
    void _columns;
    if (this.op === "select") {
      this.countMode = opts?.count === "exact";
      this.head = Boolean(opts?.head);
    } else {
      this.returning = true;
    }
    return this;
  }
  insert(payload: Row | Row[]) {
    this.op = "insert";
    this.payload = payload;
    return this;
  }
  upsert(payload: Row | Row[], opts?: { onConflict?: string }) {
    this.op = "upsert";
    this.payload = payload;
    this.onConflict = opts?.onConflict
      ? opts.onConflict.split(",").map((s) => s.trim())
      : null;
    return this;
  }
  update(payload: Row) {
    this.op = "update";
    this.payload = payload;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  eq(col: string, val: unknown) {
    this.filters.push((r) => r[col] === val);
    return this;
  }
  neq(col: string, val: unknown) {
    this.filters.push((r) => r[col] !== val);
    return this;
  }
  gte(col: string, val: string | number) {
    this.filters.push((r) => (r[col] as string | number) >= val);
    return this;
  }
  lt(col: string, val: string | number) {
    this.filters.push((r) => (r[col] as string | number) < val);
    return this;
  }
  in(col: string, vals: unknown[]) {
    this.filters.push((r) => vals.includes(r[col]));
    return this;
  }
  order(col: string, opts?: { ascending?: boolean }) {
    this.orderCol = col;
    this.ascending = opts?.ascending ?? true;
    return this;
  }
  limit(n: number) {
    this.limitN = n;
    return this;
  }
  maybeSingle() {
    this.mode = "maybe";
    return this;
  }
  single() {
    this.mode = "single";
    return this;
  }

  then<R1 = Result, R2 = never>(
    onfulfilled?: ((value: Result) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    let result: Result;
    try {
      result = this.execute();
    } catch (err) {
      result = {
        data: null,
        error: { message: err instanceof Error ? err.message : "error" },
      };
    }
    return Promise.resolve(result).then(onfulfilled, onrejected);
  }

  private shape(rows: Row[]): Result {
    if (this.countMode) {
      return {
        data: this.head ? null : rows.map((r) => toOutput(this.name, r)),
        error: null,
        count: rows.length,
      } as Result;
    }
    const out = rows.map((r) => toOutput(this.name, r));
    if (this.mode === "many") return { data: out, error: null };
    if (out.length === 0) {
      return this.mode === "single"
        ? {
            data: null,
            error: { code: "PGRST116", message: "no rows returned" },
          }
        : { data: null, error: null };
    }
    if (out.length > 1) {
      return {
        data: null,
        error: { code: "PGRST116", message: "multiple rows returned" },
      };
    }
    return { data: out[0], error: null };
  }

  private matching(): Row[] {
    return table(this.name).filter((r) => this.filters.every((f) => f(r)));
  }

  private execute(): Result {
    const rows = table(this.name);

    if (this.op === "select") {
      let found = this.matching();
      if (this.orderCol) {
        const c = this.orderCol;
        found = [...found].sort((a, b) => {
          const av = a[c] as string | number;
          const bv = b[c] as string | number;
          if (av === bv) return 0;
          const cmp = av > bv ? 1 : -1;
          return this.ascending ? cmp : -cmp;
        });
      }
      if (this.limitN !== null) found = found.slice(0, this.limitN);
      return this.shape(found);
    }

    if (this.op === "insert" || this.op === "upsert") {
      const list = Array.isArray(this.payload) ? this.payload : [this.payload!];
      const written: Row[] = [];
      for (const raw of list) {
        const row = withDefaults(this.name, raw);
        if (this.op === "upsert") {
          const keys =
            this.onConflict ?? PRIMARY[this.name] ?? ["id"];
          const existing = rows.find((r) => keys.every((k) => r[k] === row[k]));
          if (existing) {
            if (this.name === "audit_log") {
              return { data: null, error: { message: "audit_log es de solo inserción" } };
            }
            Object.assign(existing, raw);
            written.push(existing);
            continue;
          }
        }
        const err = violatesUnique(this.name, row);
        if (err) return { data: null, error: err };
        rows.push(row);
        written.push(row);
      }
      return this.returning || this.mode !== "many"
        ? this.shape(written)
        : { data: null, error: null };
    }

    if (this.op === "update") {
      if (this.name === "audit_log") {
        return { data: null, error: { message: "audit_log es de solo inserción" } };
      }
      const found = this.matching();
      if (this.name === "project_ledger" && found.some((r) => r.assignment_status === "confirmed")) {
        return {
          data: null,
          error: { message: "project_ledger: una asignación confirmada no se modifica" },
        };
      }
      for (const row of found) {
        const next = { ...row, ...(this.payload as Row) };
        const err = violatesUnique(this.name, next, row);
        if (err) return { data: null, error: err };
        Object.assign(row, this.payload as Row);
      }
      return this.returning || this.mode !== "many"
        ? this.shape(found)
        : { data: null, error: null };
    }

    // delete
    const found = this.matching();
    if (this.name === "audit_log") {
      const users = table("users");
      const blocked = found.some((r) => users.some((u) => u.id === r.user_id));
      if (blocked) {
        return { data: null, error: { message: "audit_log es de solo inserción" } };
      }
    }
    const keep = rows.filter((r) => !found.includes(r));
    rows.length = 0;
    rows.push(...keep);
    // ON DELETE CASCADE de users: borra todo lo del usuario (como en Postgres, probado en migrations.pg.test.ts).
    if (this.name === "users") {
      const ids = new Set(found.map((r) => r.id));
      for (const [name, list] of Object.entries(store().tables)) {
        if (name === "users") continue;
        const rest = list.filter((r) => !ids.has(r.user_id));
        list.length = 0;
        list.push(...rest);
      }
    }
    return this.returning ? this.shape(found) : { data: null, error: null };
  }
}

export function createMemorySupabase() {
  return {
    from(name: string) {
      return new Query(name);
    },
  };
}
