import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  getCollaborator,
  listCollaborators,
  setCollaboratorActive,
  upsertCollaborator,
  writeAudit,
} from "@/lib/db/queries";
import { fail, guardMutation, parseBody } from "@/lib/security/guard";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

const ADDRESS_TYPES = ["BELOTAG", "CVU", "CBU", "ALIAS", "EMAIL"] as const;

const Body = z
  .object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(1).max(80),
    country: z.string().trim().max(60).optional(),
    role: z.string().trim().max(60).optional(),
    agreedAmount: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/),
    currency: z.string().trim().toUpperCase().regex(/^[A-Za-z]{2,10}$/),
    addressType: z.enum(ADDRESS_TYPES),
    address: z.string().trim().min(2).max(120),
  })
  .strict();

const Toggle = z.object({ id: z.string().uuid(), active: z.boolean() }).strict();

export async function GET() {
  const session = await getSession();
  if (!session) return fail("Sesión requerida", 401);
  return NextResponse.json({ collaborators: await listCollaborators(session.userId) });
}

export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "collaborators", limit: 30 });
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, Body);
  if (!body.ok) return body.response;
  const { userId } = guard.session;

  if (body.data.id && !(await getCollaborator(userId, body.data.id))) {
    return fail("No encontré a esa persona.", 404);
  }
  const row = await upsertCollaborator(userId, {
    id: body.data.id,
    name: body.data.name,
    country: body.data.country,
    role: body.data.role,
    agreedAmount: body.data.agreedAmount,
    currency: body.data.currency === "USD" ? "USDT" : body.data.currency,
    addressType: body.data.addressType,
    address: body.data.address,
  });
  await writeAudit({
    userId,
    actor: "user",
    action: body.data.id ? "collaborator.updated" : "collaborator.created",
    payload: { id: row.id },
  });
  return NextResponse.json({ collaborator: row });
}

/** Desactivar a alguien lo saca del equipo registrado: ya no se le puede pagar. */
export async function PATCH(req: NextRequest) {
  const guard = await guardMutation(req, { name: "collaborators", limit: 30 });
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, Toggle);
  if (!body.ok) return body.response;
  const row = await setCollaboratorActive(guard.session.userId, body.data.id, body.data.active);
  if (!row) return fail("No encontré a esa persona.", 404);
  await writeAudit({
    userId: guard.session.userId,
    actor: "user",
    action: body.data.active ? "collaborator.activated" : "collaborator.deactivated",
    payload: { id: row.id },
  });
  return NextResponse.json({ collaborator: row });
}