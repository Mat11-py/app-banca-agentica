import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { writeAudit } from "@/lib/db/queries";
import { LOCAL_CODES } from "@/lib/liquidity/currencies";
import { createObligation, setObligationStatus } from "@/lib/liquidity/queries";
import { d } from "@/lib/money";
import { fail, guardMutation, parseBody } from "@/lib/security/guard";

export const runtime = "nodejs";

const Create = z
  .object({
    description: z.string().trim().min(1).max(80),
    counterparty: z.string().trim().max(80).optional(),
    currency: z.enum(LOCAL_CODES as [string, ...string[]]),
    amount: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/).refine((v) => d(v).gt(0), "Importe inválido"),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .strict();

const Cancel = z.object({ id: z.string().uuid() }).strict();

export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "obligations-fx", limit: 20 });
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, Create);
  if (!body.ok) return body.response;
  if (Number.isNaN(new Date(`${body.data.dueDate}T00:00:00Z`).getTime())) {
    return fail("La fecha de vencimiento no es válida.", 400);
  }
  const row = await createObligation({ userId: guard.session.userId, ...body.data });
  await writeAudit({
    userId: guard.session.userId,
    actor: "user",
    action: "fx.obligation_created",
    entityId: String(row.id),
    payload: { currency: body.data.currency, amount: body.data.amount, dueDate: body.data.dueDate },
  });
  return NextResponse.json({ obligation: row });
}

/** Anular una factura (ya pagada por otra vía o cargada por error). */
export async function PATCH(req: NextRequest) {
  const guard = await guardMutation(req, { name: "obligations-fx", limit: 20 });
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, Cancel);
  if (!body.ok) return body.response;
  const row = await setObligationStatus(guard.session.userId, body.data.id, ["open"], "cancelled");
  if (!row) return fail("Esa factura ya no está pendiente.", 400);
  await writeAudit({ userId: guard.session.userId, actor: "user", action: "fx.obligation_cancelled", entityId: body.data.id });
  return NextResponse.json({ obligation: row });
}