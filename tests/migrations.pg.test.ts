/**
 * Migraciones contra un motor Postgres real (PGlite: Postgres compilado a WASM).
 * Verifica restricciones, triggers y transiciones condicionales que la app
 * da por ciertas. No reemplaza una prueba contra el proyecto Supabase real.
 */
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

const dir = path.resolve(__dirname, "../supabase/migrations");
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();

let db: PGlite;

async function seed() {
  const u = await db.query<{ id: string }>(
    "insert into users (account_fingerprint, is_demo) values ('fp-' || gen_random_uuid(), true) returning id",
  );
  const userId = u.rows[0].id;
  const c = await db.query<{ id: string }>(
    `insert into collaborators (user_id, name, agreed_amount, currency, address_type, address)
     values ($1, 'Ana', 700, 'USDT', 'BELOTAG', '@ana') returning id`,
    [userId],
  );
  const r = await db.query<{ id: string }>(
    "insert into payroll_runs (user_id, period) values ($1, '2031-01') returning id",
    [userId],
  );
  return { userId, collaboratorId: c.rows[0].id, runId: r.rows[0].id };
}

async function payment(
  ids: { userId: string; collaboratorId: string; runId: string },
  kind: string,
  state = "QUOTED",
) {
  const res = await db.query<{ id: string }>(
    `insert into payments (user_id, run_id, collaborator_id, amount, currency, address_type, address, state, kind)
     values ($1, $2, $3, 700, 'USDT', 'BELOTAG', '@ana', $4, $5) returning id`,
    [ids.userId, ids.runId, ids.collaboratorId, state, kind],
  );
  return res.rows[0].id;
}

beforeAll(async () => {
  db = new PGlite();
  for (const file of files) {
    await db.exec(fs.readFileSync(path.join(dir, file), "utf8"));
  }
}, 60_000);

// TRUNCATE no dispara los triggers por fila: deja la base limpia sin tocar la regla de auditoría.
beforeEach(async () => {
  await db.exec("truncate users, oauth_clients, oauth_pending, fx_snapshots, rate_events restart identity cascade");
});

describe("migraciones en Postgres", () => {
  it(`aplican en orden sin errores (${files.join(", ")})`, async () => {
    const tables = await db.query<{ table_name: string }>(
      "select table_name from information_schema.tables where table_schema = 'public' order by 1",
    );
    expect(tables.rows.map((r) => r.table_name)).toEqual(
      expect.arrayContaining([
        "audit_log",
        "demo_state",
        "distribution_proposals",
        "payments",
        "rate_events",
        "treasury_rules",
        "users",
      ]),
    );
  });

  it("H1: un solo pago de nómina por colaborador y corrida; los propuestos por el agente no chocan", async () => {
    const ids = await seed();
    await payment(ids, "payroll");
    await expect(payment(ids, "payroll")).rejects.toThrow(/payments_one_payroll_per_run/);
    await payment(ids, "adhoc");
    await payment(ids, "adhoc");
    const n = await db.query<{ n: number }>("select count(*)::int as n from payments");
    expect(n.rows[0].n).toBe(3);
  });

  it("H6: la transición condicional solo la gana una solicitud", async () => {
    const ids = await seed();
    const id = await payment(ids, "payroll", "USER_APPROVED");
    const claim = () =>
      db.query(
        "update payments set state = 'CONFIRMING' where id = $1 and state = 'USER_APPROVED' returning id",
        [id],
      );
    expect((await claim()).rows).toHaveLength(1);
    expect((await claim()).rows).toHaveLength(0);
  });

  it("H1: el UPDATE condicional no pisa un pago exitoso", async () => {
    const ids = await seed();
    const id = await payment(ids, "payroll", "SUCCESS");
    const res = await db.query(
      `update payments set state = 'BLOCKED' where id = $1
       and state in ('DRAFT','BLOCKED','NEEDS_EXCEPTION','READY','QUOTED','QUOTE_EXPIRED','FAILED_PREVIEW','FAILED','CANCELLED')
       returning id`,
      [id],
    );
    expect(res.rows).toHaveLength(0);
    const row = await db.query<{ state: string }>("select state from payments where id = $1", [id]);
    expect(row.rows[0].state).toBe("SUCCESS");
  });

  it("H7: la auditoría no se puede editar ni borrar", async () => {
    const ids = await seed();
    await db.query(
      "insert into audit_log (user_id, actor, action) values ($1, 'user', 'payment.approved')",
      [ids.userId],
    );
    await expect(db.query("update audit_log set action = 'x'")).rejects.toThrow(/solo inserción/);
    await expect(db.query("delete from audit_log")).rejects.toThrow(/solo inserción/);
  });

  it("borrar un usuario demo elimina en cascada todo lo suyo, incluida su auditoría", async () => {
    const ids = await seed();
    await payment(ids, "payroll", "SUCCESS");
    await db.query("insert into audit_log (user_id, actor, action) values ($1, 'system', 'demo.started')", [ids.userId]);
    await db.query("insert into demo_state (user_id, state) values ($1, '{}')", [ids.userId]);
    await db.query("delete from users where id = $1", [ids.userId]);
    for (const table of ["payments", "collaborators", "audit_log", "demo_state", "payroll_runs"]) {
      const n = await db.query<{ n: number }>(`select count(*)::int as n from ${table}`);
      expect(n.rows[0].n, table).toBe(0);
    }
  });

  it("una propuesta de distribución por ingreso", async () => {
    const ids = await seed();
    const insert = () =>
      db.query(
        `insert into distribution_proposals (user_id, source_transaction_id, amount, currency, slices)
         values ($1, 'tx-1', 1200, 'USDT', '[]')`,
        [ids.userId],
      );
    await insert();
    await expect(insert()).rejects.toThrow(/duplicate key/);
  });

  it("Liquidez: una sola conversión activa por factura; las terminadas no bloquean una nueva", async () => {
    const ids = await seed();
    const o = await db.query<{ id: string }>(
      "insert into fx_obligations (user_id, description, currency, amount, due_date) values ($1, 'Factura', 'PEN', 2000, current_date + 5) returning id",
      [ids.userId],
    );
    const conv = (state: string) =>
      db.query(
        `insert into fx_conversions (user_id, obligation_id, state, pair_code, from_currency, to_currency, to_amount)
         values ($1, $2, $3, 'USDT/PERt', 'USDT', 'PERt', 2000)`,
        [ids.userId, o.rows[0].id, state],
      );
    await conv("QUOTE_EXPIRED");
    await conv("BLOCKED");
    await conv("QUOTED");
    await expect(conv("READY")).rejects.toThrow(/fx_conversions_one_active_per_obligation/);
    await expect(conv("USER_APPROVED")).rejects.toThrow(/fx_conversions_one_active_per_obligation/);
    await expect(
      db.query("insert into fx_obligations (user_id, description, currency, amount, due_date) values ($1, 'x', 'PEN', 0, current_date)", [ids.userId]),
    ).rejects.toThrow(/check/);
  });

  it("Liquidez: un solo movimiento de rendimiento abierto por dirección", async () => {
    const ids = await seed();
    const move = (direction: string, state: string) =>
      db.query(
        `insert into yield_moves (user_id, direction, product_id, amount, currency, state, simulated, terms, terms_hash)
         values ($1, $2, 'demo-usdt-flex', 100, 'USDT', $3, true, '{}', 'h')`,
        [ids.userId, direction, state],
      );
    await move("allocate", "PROPOSED");
    await move("redeem", "PROCESSING");
    await move("allocate", "SUCCESS");
    await expect(move("allocate", "APPROVED")).rejects.toThrow(/yield_moves_one_active_per_direction/);
    await expect(move("sideways", "PROPOSED")).rejects.toThrow(/check/);
  });

  it("los límites de solicitudes se cuentan por clave y ventana", async () => {
    await db.query("insert into rate_events (key, created_at) values ('k', now() - interval '2 hours')");
    await db.query("insert into rate_events (key) values ('k'), ('k'), ('otra')");
    const n = await db.query<{ n: number }>(
      "select count(*)::int as n from rate_events where key = 'k' and created_at >= now() - interval '1 minute'",
    );
    expect(n.rows[0].n).toBe(2);
  });
});

describe("migración 0006: perfil por proyecto", () => {
  async function projectFor(userId: string) {
    const p = await db.query<{ id: string }>(
      "insert into projects (user_id, name, client_name, budget_amount, target_margin_pct) values ($1, 'Portal', 'Acme', 10000, 30) returning id",
      [userId],
    );
    return p.rows[0].id;
  }

  it("un solo proyecto activo y una sola política activa; las versiones no se repiten", async () => {
    const ids = await seed();
    const project = await projectFor(ids.userId);
    await expect(projectFor(ids.userId)).rejects.toThrow(/projects_one_active_per_user/);
    const policy = (version: number | null, status: string) =>
      db.query(
        "insert into project_policies (user_id, project_id, version, raw_text, policy, content_hash, status) values ($1, $2, $3, 't', '{}', 'h', $4)",
        [ids.userId, project, version, status],
      );
    await policy(1, "active");
    await policy(null, "draft");
    await policy(null, "draft");
    await expect(policy(2, "active")).rejects.toThrow(/project_policies_one_active/);
    await expect(policy(1, "superseded")).rejects.toThrow(/project_policies_version/);
  });

  it("ledger: una fila por movimiento y una asignación confirmada no se modifica", async () => {
    const ids = await seed();
    const project = await projectFor(ids.userId);
    const insert = (tx: string, status: string) =>
      db.query<{ id: string }>(
        `insert into project_ledger (user_id, belo_tx_id, project_id, category, direction, amount, currency, assignment_source, assignment_status)
         values ($1, $2, $3, 'INCOME', 'in', 1000, 'USDT', 'client_match', $4) returning id`,
        [ids.userId, tx, project, status],
      );
    const proposed = await insert("tx-1", "proposed");
    await expect(insert("tx-1", "proposed")).rejects.toThrow(/duplicate key/);
    await db.query("update project_ledger set assignment_status = 'confirmed' where id = $1", [proposed.rows[0].id]);
    await expect(
      db.query("update project_ledger set category = 'TAX_RESERVE' where id = $1", [proposed.rows[0].id]),
    ).rejects.toThrow(/confirmada no se modifica/);
    await expect(insert("tx-2", "inventado")).rejects.toThrow(/check/);
  });

  it("un entregable solo puede estar reclamado por una línea, y un pago por línea", async () => {
    const ids = await seed();
    const project = await projectFor(ids.userId);
    const settlement = async () =>
      (
        await db.query<{ id: string }>(
          `insert into settlements (user_id, project_id, status, report_excerpt, extraction_source, impact, content_hash)
           values ($1, $2, 'accepted', 'r', 'rules', '{}', 'h') returning id`,
          [ids.userId, project],
        )
      ).rows[0].id;
    const line = (settlementId: string, claim: string) =>
      db.query<{ id: string }>(
        `insert into settlement_lines (user_id, settlement_id, project_id, position, kind, label, concept, amount, currency, status, evaluation, claim_key, claim_status)
         values ($1, $2, $3, 1, 'deliverable', 'Ana', 'Diseño', 1200, 'USDT', 'READY', 'Según entregable', 'deliverable:x', $4) returning id`,
        [ids.userId, settlementId, project, claim],
      );
    const a = await line(await settlement(), "claimed");
    await line(await settlement(), "open");
    await expect(line(await settlement(), "claimed")).rejects.toThrow(/settlement_lines_one_claim/);
    // Un solo borrador por proyecto.
    const draft = () =>
      db.query(
        `insert into settlements (user_id, project_id, status, report_excerpt, extraction_source, impact, content_hash)
         values ($1, $2, 'draft', 'r', 'rules', '{}', 'h')`,
        [ids.userId, project],
      );
    await draft();
    await expect(draft()).rejects.toThrow(/settlements_one_draft_per_project/);
    // Un pago por línea.
    const pay = await payment(ids, "adhoc");
    await db.query("update payments set settlement_line_id = $1 where id = $2", [a.rows[0].id, pay]);
    const other = await payment(ids, "adhoc");
    await expect(
      db.query("update payments set settlement_line_id = $1 where id = $2", [a.rows[0].id, other]),
    ).rejects.toThrow(/payments_one_per_settlement_line/);
  });

  it("borrar un usuario demo sigue borrando todo, incluido su ledger confirmado", async () => {
    const ids = await seed();
    const project = await projectFor(ids.userId);
    await db.query(
      `insert into project_ledger (user_id, belo_tx_id, project_id, category, direction, amount, currency, assignment_source, assignment_status)
       values ($1, 'tx-c', $2, 'INCOME', 'in', 1000, 'USDT', 'user', 'confirmed')`,
      [ids.userId, project],
    );
    await db.query("delete from users where id = $1", [ids.userId]);
    for (const table of ["projects", "project_ledger", "settlements", "settlement_lines", "project_policies"]) {
      const n = await db.query<{ n: number }>(`select count(*)::int as n from ${table}`);
      expect(n.rows[0].n, table).toBe(0);
    }
  });
});

describe("migración 0005: bienvenida", () => {
  it("las cuentas que ya existían no la ven; las nuevas y las demo sí", async () => {
    const pg = new PGlite();
    for (const file of files.filter((f) => f < "0005")) {
      await pg.exec(fs.readFileSync(path.join(dir, file), "utf8"));
    }
    await pg.query("insert into users (account_fingerprint, is_demo) values ('antigua', false), ('demo-vieja', true)");
    await pg.exec(fs.readFileSync(path.join(dir, files.find((f) => f.startsWith("0005"))!), "utf8"));
    await pg.query("insert into users (account_fingerprint, is_demo) values ('nueva', false)");
    const rows = await pg.query<{ account_fingerprint: string; onboarding_completed_at: string | null; demo_onboarding_completed: boolean }>(
      "select account_fingerprint, onboarding_completed_at, demo_onboarding_completed from users order by account_fingerprint",
    );
    const by = Object.fromEntries(rows.rows.map((r) => [r.account_fingerprint, r]));
    expect(by.antigua.onboarding_completed_at).not.toBeNull();
    expect(by.nueva.onboarding_completed_at).toBeNull();
    expect(by["demo-vieja"].onboarding_completed_at).toBeNull();
    expect(by["demo-vieja"].demo_onboarding_completed).toBe(false);
    await pg.close();
  }, 60_000);
});
