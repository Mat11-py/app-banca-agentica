import { NextRequest, NextResponse } from "next/server";
import { upsertAgencyProfile, writeAudit } from "@/lib/db/queries";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Sesión requerida" }, { status: 401 });
  }
  const body = (await req.json()) as {
    agencyName?: string;
    financeOwner?: string;
    baseCountry?: string;
    teamSize?: string;
    clients?: string[];
  };
  const profile = await upsertAgencyProfile(session.userId, {
    agency_name: body.agencyName ?? "Estudio Nómada",
    finance_owner: body.financeOwner ?? null,
    base_country: body.baseCountry ?? "PE",
    team_size: body.teamSize ?? "2-24",
    clients: body.clients ?? [],
  });
  await writeAudit({
    userId: session.userId,
    actor: "user",
    action: "agency.profile_saved",
    payload: { agency_name: profile.agency_name },
  });
  return NextResponse.json({ profile });
}
