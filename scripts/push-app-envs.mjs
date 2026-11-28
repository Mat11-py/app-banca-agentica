import { execFileSync } from "node:child_process";
import fs from "node:fs";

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
const keys = [
  "NEXT_PUBLIC_APP_NAME",
  "NEXT_PUBLIC_APP_URL",
  "BELO_MCP_URL",
  "BELO_PUBLIC_PRICE_URL",
  "GROQ_API_KEY",
  "GROQ_MODEL",
  "TOKEN_ENCRYPTION_KEY",
  "SESSION_SECRET",
  "CRON_SECRET",
];

for (const key of keys) {
  const value = env[key];
  if (value == null || value === "") {
    console.log("SKIP", key);
    continue;
  }
  // Production URL will be set after first deploy if still localhost
  execFileSync(
    "vercel",
    [
      "env",
      "add",
      key,
      "production",
      "preview",
      "development",
      "--force",
      "--scope",
      "mateo711-s-projects",
      "--yes",
    ],
    {
      input: value,
      stdio: ["pipe", "inherit", "inherit"],
    },
  );
  console.log("SET", key);
}
