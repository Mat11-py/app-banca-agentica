/**
 * Aplica las migraciones de supabase/migrations que falten, en orden y una sola vez.
 *
 * Cuándo corre:
 *  - En Vercel, antes de `next build`, solo en despliegues de producción
 *    (VERCEL_ENV=production). Previews y builds locales no tocan la base.
 *  - A mano: `pnpm db:migrate` (usa POSTGRES_URL_NON_POOLING o POSTGRES_URL;
 *    si existe .env.local, lo lee).
 *
 * Garantías:
 *  - Lo aplicado queda en public.schema_migrations. Si esa tabla no existe pero
 *    el esquema inicial sí (bases creadas antes de este script), 0001 se marca
 *    como aplicada sin volver a ejecutarla.
 *  - Todo corre en UNA transacción con un candado: si algo falla no queda nada
 *    a medias, y dos builds a la vez no aplican lo mismo dos veces.
 *  - Si falla, el proceso termina con error y Vercel no publica el despliegue
 *    (sigue en línea el anterior).
 *  - Nunca imprime la URL de conexión.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const MIGRATIONS_DIR = path.join(ROOT, "supabase", "migrations");
export const BASELINE = "0001_init.sql";
const FILE_PATTERN = /^\d{4}_[A-Za-z0-9_-]+\.sql$/;

/** @returns {Array<{ name: string, sql: string }>} */
export function readMigrations(dir = MIGRATIONS_DIR) {
  return fs
    .readdirSync(dir)
    .filter((f) => FILE_PATTERN.test(f))
    .sort()
    .map((name) => ({ name, sql: fs.readFileSync(path.join(dir, name), "utf8") }));
}

/**
 * @param {{ argv: string[], env: Record<string, string | undefined> }} input
 * @returns {{ run: boolean, reason: string }}
 */
export function decide({ argv, env }) {
  if (argv.includes("--run")) return { run: true, reason: "manual" };
  if (env.VERCEL === "1" && env.VERCEL_ENV === "production") {
    return { run: true, reason: "vercel-production" };
  }
  return {
    run: false,
    reason: env.VERCEL === "1" ? `vercel-${env.VERCEL_ENV || "sin-entorno"}` : "build-local",
  };
}

/** @param {Record<string, string | undefined>} env */
export function connectionUrl(env) {
  return env.POSTGRES_URL_NON_POOLING || env.POSTGRES_URL || env.DATABASE_URL || null;
}

/**
 * @typedef {{
 *   exec(sql: string): Promise<void>,
 *   query(sql: string, params?: unknown[]): Promise<Array<Record<string, unknown>>>,
 * }} Tx
 */

/**
 * Aplica en una sola transacción lo que falte. Devuelve los nombres aplicados.
 * @param {(fn: (tx: Tx) => Promise<string[]>) => Promise<string[]>} transaction
 * @param {Array<{ name: string, sql: string }>} migrations
 */
export async function applyMigrations(transaction, migrations) {
  return transaction(async (tx) => {
    // Un solo aplicador a la vez; el candado se libera al terminar la transacción.
    await tx.query("select pg_advisory_xact_lock(7311942001)");
    await tx.exec(
      `create table if not exists public.schema_migrations (
         name text primary key,
         applied_at timestamptz not null default now()
       );
       alter table public.schema_migrations enable row level security;`,
    );
    const rows = await tx.query("select name from public.schema_migrations");
    const applied = new Set(rows.map((r) => String(r.name)));

    if (applied.size === 0) {
      const [row] = await tx.query("select to_regclass('public.users') is not null as present");
      if (row && row.present) {
        // Base creada antes de este script: 0001 ya está y no es reejecutable.
        await tx.query("insert into public.schema_migrations (name) values ($1)", [BASELINE]);
        applied.add(BASELINE);
      }
    }

    const done = [];
    for (const migration of migrations) {
      if (applied.has(migration.name)) continue;
      await tx.exec(migration.sql);
      await tx.query("insert into public.schema_migrations (name) values ($1)", [migration.name]);
      done.push(migration.name);
    }
    return done;
  });
}

/** Punto de entrada de la línea de comandos. */
export async function main(argv = process.argv.slice(2)) {
  const decision = decide({ argv, env: process.env });
  if (!decision.run) {
    console.log(
      `[migraciones] omitidas (${decision.reason}): solo corren en producción de Vercel o con \`pnpm db:migrate\`.`,
    );
    return;
  }
  if (decision.reason === "manual") {
    try {
      process.loadEnvFile(path.join(ROOT, ".env.local"));
    } catch {
      // Sin .env.local: se usan las variables del entorno.
    }
  }

  const url = connectionUrl(process.env);
  if (!url) {
    console.warn(
      "[migraciones] AVISO: falta POSTGRES_URL_NON_POOLING (o POSTGRES_URL). No se aplicó ninguna migración; si la base no está al día, la app fallará.",
    );
    if (decision.reason === "manual") process.exitCode = 1;
    return;
  }

  const migrations = readMigrations();
  const { default: postgres } = await import("postgres");
  const local = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
  const sql = postgres(url, {
    max: 1,
    prepare: false,
    connect_timeout: 20,
    onnotice: () => {},
    // Si la URL ya trae sslmode (Supabase la trae), se respeta.
    ...(/[?&]sslmode=/.test(url) ? {} : { ssl: local ? false : "require" }),
  });

  try {
    const done = await applyMigrations(
      (fn) =>
        sql.begin((t) =>
          fn({
            exec: async (text) => {
              await t.unsafe(text);
            },
            query: (text, params = []) => t.unsafe(text, params),
          }),
        ),
      migrations,
    );
    if (done.length > 0) {
      console.log(`[migraciones] aplicadas: ${done.join(", ")}`);
      // Que la API de Supabase vea las columnas nuevas de inmediato.
      await sql`notify pgrst, 'reload schema'`.catch(() => undefined);
    } else {
      console.log(`[migraciones] la base ya estaba al día (${migrations.length} migraciones).`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(
      `[migraciones] ERROR: ${message}. No se aplicó ningún cambio (la transacción se revirtió). Se detiene el build para no publicar código con la base desactualizada.`,
    );
    process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
