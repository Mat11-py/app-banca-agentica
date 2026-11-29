import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { preparePayrollRun } from "@/lib/engine/payroll";
import { presentPayment } from "@/lib/engine/present";
import { fail, guardMutation, paymentErrorBody, parseBody } from "@/lib/security/guard";

export const runtime = "nodejs";

const Body = z.object({
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
});

export async function POST(req: NextRequest) {
  const guard = await guardMutation(req, { name: "prepare", limit: 12 });
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, Body);
  if (!body.ok) return body.response;

  try {
    const { run, payments, rulesSource } = await preparePayrollRun(
      guard.session.userId,
      body.data.period,
    );
    return NextResponse.json({
      run,
      rulesSource,
      payments: payments.map((p) => presentPayment(p)),
    });
  } catch (err) {
    console.error("[payroll/prepare]", err instanceof Error ? err.message : "error");
    return fail(paymentErrorBody(err).message, 500, paymentErrorBody(err));
  }
}