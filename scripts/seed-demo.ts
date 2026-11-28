/**
 * Seed demo: perfil Estudio Nómada + reglas + colaboradores.
 * Uso: DEMO_USER_ID=... DEMO_TEAM='[{"name":"...","country":"PE","belotag":"@x","amount":"1.00"}]' pnpm seed:demo
 * Nunca hardcodees belotags reales.
 */
import { createClient } from "@supabase/supabase-js";
import { DEFAULT_RULES } from "../lib/engine/default-rules";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const userId = process.env.DEMO_USER_ID;

if (!url || !key || !userId) {
  console.error("Faltan SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY o DEMO_USER_ID");
  process.exit(1);
}

type TeamMember = {
  name: string;
  country?: string;
  belotag: string;
  amount?: string;
  currency?: string;
};

const team: TeamMember[] = JSON.parse(process.env.DEMO_TEAM || "[]");
if (!team.length) {
  console.error("DEMO_TEAM vacío. Pasá JSON con name, belotag, amount.");
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false } });

async function main() {
  await db.from("agency_profile").upsert({
    user_id: userId,
    agency_name: "Estudio Nómada",
    finance_owner: "Lucía",
    base_country: "PE",
    team_size: "8",
    main_service: "Diseño y producto digital",
    monthly_billing: "12000",
    clients: ["Acme US", "Northwind"],
    updated_at: new Date().toISOString(),
  });

  await db
    .from("treasury_rules")
    .update({ status: "superseded" })
    .eq("user_id", userId)
    .eq("status", "active");

  await db.from("treasury_rules").insert({
    user_id: userId,
    version: 1,
    raw_text:
      "40% nómina, 15% impuestos, 10% operación. Solo colaboradores. Fuera de nómina >500 USDT pide permiso.",
    rules: DEFAULT_RULES,
    ambiguities: [],
    status: "active",
    confirmed_at: new Date().toISOString(),
  });

  for (const m of team) {
    await db.from("collaborators").insert({
      user_id: userId,
      name: m.name,
      country: m.country ?? null,
      agreed_amount: m.amount ?? "1.00",
      currency: m.currency ?? "USDT",
      address_type: "BELOTAG",
      address: m.belotag,
      active: true,
    });
  }

  console.log(`Seed OK para user ${userId}: ${team.length} colaboradores`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
