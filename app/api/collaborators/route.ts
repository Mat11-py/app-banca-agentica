import { NextRequest, NextResponse } from "next/server";
import {
  listCollaborators,
  upsertCollaborator,
  writeAudit,
} from "@/lib/db/queries";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

function originOk(req: NextRequest) {
  const origin = req.headers.get("origin");
  const app = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  if (!origin || !app) return process.env.NODE_ENV !== "production";
  return origin.replace(/\/$/, "") === app;
}

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Sesión requerida" }, { status: 401 });
  }
  const rows = await listCollaborators(session.userId);
  return NextResponse.json({ collaborators: rows });
}

export async function POST(req: NextRequest) {
  if (!originOk(req)) {
    return NextResponse.json({ error: "Origen no permitido" }, { status: 403 });
  }
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Sesión requerida" }, { status: 401 });
  }

  const body = (await req.json()) as {
    id?: string;
    name?: string;
    country?: string;
    role?: string;
    agreedAmount?: string;
    currency?: string;
    addressType?: string;
    address?: string;
  };

  if (
    !body.name ||
    !body.agreedAmount ||
    !body.currency ||
    !body.addressType ||
    !body.address
  ) {
    return NextResponse.json(
      { error: "Faltan datos del colaborador" },
      { status: 400 },
    );
  }

  const row = await upsertCollaborator(session.userId, {
    id: body.id,
    name: body.name,
    country: body.country,
    role: body.role,
    agreedAmount: body.agreedAmount,
    currency: body.currency,
    addressType: body.addressType,
    address: body.address,
  });

  await writeAudit({
    userId: session.userId,
    actor: "user",
    action: body.id ? "collaborator.updated" : "collaborator.created",
    payload: { id: row.id },
  });

  return NextResponse.json({ collaborator: row });
}
