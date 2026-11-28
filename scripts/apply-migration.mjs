import fs from "node:fs";
import postgres from "postgres";

function loadEnvLocal() {
  const raw = fs.readFileSync(".env.local", "utf8");
  const out = {};
  for (const line of raw.split(/\r?\n/)) {
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const i = line.indexOf("=");
    let v = line.slice(i + 1);
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    out[line.slice(0, i)] = v;
  }
  return out;
}

const env = loadEnvLocal();
const url = env.POSTGRES_URL_NON_POOLING || env.POSTGRES_URL;
if (!url) {
  console.error("NO_URL");
  process.exit(1);
}

console.log("REF", env.SUPABASE_PROJECT_REF);
console.log("HOST", env.POSTGRES_HOST);

const sql = postgres(url, { ssl: "require", max: 1 });
const migration = fs.readFileSync("supabase/migrations/0001_init.sql", "utf8");

try {
  await sql.unsafe(migration);
  console.log("MIGRATION_OK");
} catch (e) {
  console.error("MIGRATION_ERR", e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
