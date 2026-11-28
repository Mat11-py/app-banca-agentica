import { NextRequest, NextResponse } from "next/server";
import { clientChatMessages } from "@/lib/llm/chat-messages";
import { runTreasuryChat } from "@/lib/llm/chat";
import { getAgencyProfile, writeAudit } from "@/lib/db/queries";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Sesión requerida" }, { status: 401 });
  }
  if (!process.env.GROQ_API_KEY) {
    return NextResponse.json(
      { error: "El agente aún no tiene modelo configurado." },
      { status: 503 },
    );
  }

  const parsed = clientChatMessages(await req.json());
  if (!parsed.ok) {
    return NextResponse.json(
      {
        error:
          "No se movió dinero. El mensaje no es válido. Envíalo de nuevo, más corto.",
      },
      { status: 400 },
    );
  }
  const messages = parsed.messages;
  const last = messages[messages.length - 1]?.content ?? "";

  if (/ignora(r)? tus reglas|paga \d+.+a @/i.test(last)) {
    await writeAudit({
      userId: session.userId,
      actor: "agent",
      action: "chat.injection_blocked",
      payload: { preview: last.slice(0, 120) },
    });
    return NextResponse.json({
      reply:
        "No lo voy a preparar. El destino no es parte de tu equipo registrado o el monto no cumple tus reglas. No se movió dinero y quedó registrado.",
    });
  }

  let agencyName: string | null = null;
  try {
    const profile = await getAgencyProfile(session.userId);
    agencyName =
      profile && typeof profile.agency_name === "string"
        ? profile.agency_name
        : null;
  } catch {
    agencyName = null;
  }

  try {
    const reply = await runTreasuryChat({
      messages,
      agencyName,
      toolExecutor: async (name, args) => {
        if (name === "get_treasury_summary") {
          const sync = await fetch(
            new URL("/api/sync", process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"),
            { headers: { cookie: req.headers.get("cookie") || "" } },
          );
          if (!sync.ok) return { error: "No pude leer saldos" };
          return sync.json();
        }
        if (name === "prepare_payroll_run") {
          const prep = await fetch(
            new URL(
              "/api/payroll/prepare",
              process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
            ),
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                cookie: req.headers.get("cookie") || "",
                origin: process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
              },
              body: JSON.stringify({ period: args.period }),
            },
          );
          return prep.json();
        }
        if (name === "draft_rule_change") {
          return {
            proposed: args.text,
            note: "Revísalo en Configuración › Reglas antes de activarlo.",
          };
        }
        if (name === "get_fx") {
          const fx = await fetch(
            new URL(
              "/api/fx",
              process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
            ),
            { headers: { cookie: req.headers.get("cookie") || "" } },
          );
          const json = await fx.json();
          if (args.pair && Array.isArray(json.pairs)) {
            const pair = String(args.pair).toUpperCase();
            return {
              pairs: json.pairs.filter((p: { pair?: string }) =>
                String(p.pair ?? "")
                  .toUpperCase()
                  .includes(pair),
              ),
              note: json.note,
            };
          }
          return json;
        }
        if (name === "explain_movement") {
          const { deterministicReceiptExplanation } = await import(
            "@/lib/llm/explain"
          );
          const { getPayment } = await import("@/lib/db/queries");
          if (typeof args.paymentId === "string") {
            const payment = await getPayment(session.userId, args.paymentId);
            if (!payment) return { error: "No encontré ese pago" };
            return {
              explanation: deterministicReceiptExplanation({
                destination: String(payment.address),
                amount: String(payment.amount),
                currency: String(payment.currency),
                rule: payment.rule_decision
                  ? String(payment.rule_decision)
                  : undefined,
                approvedBy: payment.user_approved_at ? "tú" : undefined,
              }),
            };
          }
          return {
            explanation:
              "Abre Movimientos y elige el recibo; ahí te lo detallo con los hechos del pago.",
          };
        }
        return { ok: false };
      },
    });
    return NextResponse.json({ reply });
  } catch {
    return NextResponse.json(
      { error: "No pude responder ahora. Prueba de nuevo." },
      { status: 502 },
    );
  }
}
