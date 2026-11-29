import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { listPaymentsForUser } from "@/lib/db/queries";
import { csvCell } from "@/lib/csv";
import { paymentStateLabel } from "@/lib/engine/payment-labels";
import { decisionSentence } from "@/lib/llm/explain";
import { fail } from "@/lib/security/guard";
import { getSession } from "@/lib/session";
import { limaPeriod } from "@/lib/time";

export const runtime = "nodejs";

const HEADER = [
  "fecha",
  "tipo",
  "destinatario",
  "direccion",
  "concepto",
  "importe",
  "moneda",
  "decision_de_reglas",
  "autorizado_por_usuario",
  "id_operacion_belo",
  "estado",
];

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return fail("Sesión requerida", 401);
  const periodParam = req.nextUrl.searchParams.get("period");
  const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).safeParse(periodParam).success
    ? (periodParam as string)
    : limaPeriod();

  const payments = await listPaymentsForUser(session.userId, 500);
  const lines = payments
    .filter((p) => String(p.updated_at || "").startsWith(period))
    .map((p) => {
      const name =
        p.collaborators && typeof p.collaborators === "object"
          ? String((p.collaborators as { name?: string }).name ?? "")
          : "";
      return [
        p.updated_at,
        p.kind === "adhoc" ? "pago_agente" : "pago_equipo",
        name,
        p.address,
        p.concept ?? "",
        p.amount,
        p.currency,
        decisionSentence({
          decision: p.rule_decision as string | null,
          exceptionApproved: Boolean(p.exception_approved_at),
          reasons: Array.isArray(p.rule_reasons) ? (p.rule_reasons as string[]) : [],
        }),
        p.user_approved_at ? "sí" : "no",
        p.belo_transaction_id ?? "",
        paymentStateLabel(String(p.state)),
      ]
        .map(csvCell)
        .join(",");
    });

  const csv = "\uFEFF" + [HEADER.join(","), ...lines].join("\n");
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="conciliacion-${period}.csv"`,
    },
  });
}