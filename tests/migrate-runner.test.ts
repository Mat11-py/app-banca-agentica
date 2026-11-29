/**
 * Aplicador de migraciones del despliegue (scripts/migrate.mjs) contra un
 * Postgres real (PGlite). Cubre el caso de producción: una base creada solo
 * con 0001 antes de que existiera el aplicador.
 */
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import {
  BASELINE,
  applyMigrations,
  connectionUrl,
  decide,
  readMigrations,
} from "../scripts/migrate.mjs";

type Tx = {
  exec(sql: string): Promise<void>;
  query(sql: string, params?: unknown[]): Promise<Array<Record<string, unknown>>>;
};

function transactionOf(db: PGlite) {
  return (fn: (tx: Tx) => Promise<string[]>) =>
    db.transaction((t) =>
      fn({
        exec: async (sql) => {
          await t.exec(sql);
        },
        query: async (sql, params) => (await t.query<Record<string, unknown>>(sql, params)).rows,
      }),
    );
}

const migrations = readMigrations();

async function recorded(db: PGlite) {
  const res = await db.query<{ name: string }>("select name from schema_migrations order by name");
  return res.rows.map((r) => r.name);
}

async function hasColumn(db: PGlite, table: string, column: string) {
  const res = await db.query(
    "select 1 from information_schema.columns where table_schema = 'public' and table_name = $1 and column_name = $2",
    [table, column],
  );
  return res.rows.length === 1;
}

describe("aplicador de migraciones del despliegue", () => {
  it("lee todas las migraciones de la carpeta, en orden, sin saltarse ninguna", () => {
    const dir = path.resolve(__dirname, "../supabase/migrations");
    const onDisk = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    expect(migrations.map((m) => m.name)).toEqual(onDisk);
    expect(migrations[0].name).toBe(BASELINE);
  });

  it("base nueva: aplica todas en orden y las registra", async () => {
    const db = new PGlite();
    const done = await applyMigrations(transactionOf(db), migrations);
    expect(done).toEqual(migrations.map((m) => m.name));
    expect(await recorded(db)).toEqual(migrations.map((m) => m.name));
    expect(await hasColumn(db, "users", "onboarding_completed_at")).toBe(true);
    await db.close();
  }, 60_000);

  it("base de producción con solo 0001 y datos: no reejecuta 0001, aplica el resto y conserva los datos", async () => {
    const db = new PGlite();
    await db.exec(migrations[0].sql);
    await db.exec("insert into users (account_fingerprint, display_name) values ('belo:real', 'Cuenta real')");
    expect(await hasColumn(db, "users", "is_demo")).toBe(false);

    const done = await applyMigrations(transactionOf(db), migrations);
    expect(done).toEqual(migrations.slice(1).map((m) => m.name));
    expect(await recorded(db)).toEqual(migrations.map((m) => m.name));

    const user = await db.query<{ is_demo: boolean; onboarding_done: boolean }>(
      "select is_demo, onboarding_completed_at is not null as onboarding_done from users where account_fingerprint = 'belo:real'",
    );
    expect(user.rows[0]).toEqual({ is_demo: false, onboarding_done: true });

    // Lo que fallaba en producción: crear el usuario demo y su estado.
    const demo = await db.query<{ id: string }>(
      "insert into users (account_fingerprint, is_demo) values ('demo:x', true) returning id",
    );
    await db.query("insert into demo_state (user_id, state) values ($1, '{}'::jsonb)", [demo.rows[0].id]);
    await db.close();
  }, 60_000);

  it("una segunda ejecución no aplica nada", async () => {
    const db = new PGlite();
    await applyMigrations(transactionOf(db), migrations);
    expect(await applyMigrations(transactionOf(db), migrations)).toEqual([]);
    await db.close();
  }, 60_000);

  it("si una migración falla no queda nada a medias", async () => {
    const db = new PGlite();
    await db.exec(migrations[0].sql);
    const broken = [
      ...migrations,
      { name: "9999_rota.sql", sql: "create table tabla_parcial (id int); select * from tabla_que_no_existe;" },
    ];
    await expect(applyMigrations(transactionOf(db), broken)).rejects.toThrow();

    // Ni las migraciones previas de la misma ejecución ni el registro quedaron aplicados.
    expect(await hasColumn(db, "users", "is_demo")).toBe(false);
    const partial = await db.query("select to_regclass('public.tabla_parcial') as t");
    expect((partial.rows[0] as { t: unknown }).t).toBeNull();
    const tracking = await db.query("select to_regclass('public.schema_migrations') as t");
    expect((tracking.rows[0] as { t: unknown }).t).toBeNull();

    // Corregido el problema, la siguiente ejecución aplica todo.
    expect(await applyMigrations(transactionOf(db), migrations)).toEqual(
      migrations.slice(1).map((m) => m.name),
    );
    await db.close();
  }, 60_000);

  it("solo corre en producción de Vercel o a mano; previews y builds locales no tocan la base", () => {
    expect(decide({ argv: [], env: { VERCEL: "1", VERCEL_ENV: "production" } }).run).toBe(true);
    expect(decide({ argv: [], env: { VERCEL: "1", VERCEL_ENV: "preview" } }).run).toBe(false);
    expect(decide({ argv: [], env: { VERCEL: "1" } }).run).toBe(false);
    expect(decide({ argv: [], env: {} }).run).toBe(false);
    expect(decide({ argv: [], env: { VERCEL_ENV: "production" } }).run).toBe(false);
    expect(decide({ argv: ["--run"], env: {} })).toEqual({ run: true, reason: "manual" });
  });

  it("prefiere la conexión directa (sin pooling) para aplicar DDL", () => {
    expect(
      connectionUrl({ POSTGRES_URL: "postgres://pool", POSTGRES_URL_NON_POOLING: "postgres://direct" }),
    ).toBe("postgres://direct");
    expect(connectionUrl({ POSTGRES_URL: "postgres://pool" })).toBe("postgres://pool");
    expect(connectionUrl({})).toBeNull();
  });
});
