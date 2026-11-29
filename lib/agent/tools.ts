/**
 * Herramientas del agente. Todas leen o PREPARAN; ninguna ejecuta.
 * Cada resultado trae un texto determinístico: el modelo nunca redacta cifras.
 */
import { computeSuggestions, loadSignals } from "@/lib/agent/insights";
import { listDistributionProposals } from "@/lib/db/queries";
import { loadCajaData } from "@/lib/engine/caja";
import { loadCash } from "@/lib/engine/context";
import { preparePayrollRun } from "@/lib/engine/payroll";
import { presentPayment, type PaymentView } from "@/lib/engine/present";
import { proposePayment } from "@/lib/engine/propose";
import { syncNow } from "@/lib/engine/sync";
import { d, formatMoney } from "@/lib/money";
import { prepareSettlement, readAnswers } from "@/lib/project/settlement";
import { projectSummaryText } from "@/lib/project/view";

export type ToolName =
  | "get_cash_summary"
  | "propose_distribution"
  | "prepare_payroll_run"
  | "propose_payment"
  | "draft_rule_change"
  | "prepare_settlement"
  | "get_project_summary";

export type ToolArgs = Record<string, unknown>;

export type Clarification = {
  tool: ToolName;
  args: ToolArgs;
  field: string;
  question: string;
  options?: string[];
};

export type ToolResult = {
  tool: ToolName;
  status: "ok" | "needs_clarification" | "blocked" | "error";
  text: string;
  payments?: PaymentView[];
  clarification?: Clarification;
  proposals?: number;
  /** Plan de liquidación preparado (queda para revisión en Pagos). */
  settlementId?: string;
  /** Motivo si el sistema bloqueó la instrucción. */
  motive?: string;
};

const SUGGESTION_NOTE =
  "Te dejé en Caja una sugerencia para ajustar el presupuesto; solo se aplica si la apruebas.";

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : undefined;
}

export async function runTool(
  userId: string,
  tool: ToolName,
  args: ToolArgs,
  requestText: string,
): Promise<ToolResult> {
  try {
    switch (tool) {
      case "get_cash_summary": {
        const { cash } = await loadCash(userId);
        if (!cash) {
          return {
            tool,
            status: "error",
            text: "No pude leer tu saldo ahora, así que no calculo nada. No se movió dinero.",
          };
        }
        const signals = await loadSignals(userId, await loadCajaData(userId)).catch(() => []);
        return {
          tool,
          status: "ok",
          text: [
            `Tienes ${formatMoney(cash.disponible, cash.currency)} disponibles para distribuir. Es tu saldo de ${formatMoney(cash.saldo, cash.currency)} menos ${formatMoney(cash.reservas, cash.currency)} en reservas y ${formatMoney(cash.compromisos, cash.currency)} en compromisos.`,
            signals[0]?.text,
          ]
            .filter(Boolean)
            .join(" "),
        };
      }

      case "propose_distribution": {
        await syncNow(userId).catch(() => undefined);
        const pending = await listDistributionProposals(userId, "proposed");
        if (pending.length === 0) {
          return {
            tool,
            status: "ok",
            text: "Tus ingresos ya están distribuidos según tus reglas.",
            proposals: 0,
          };
        }
        const total = pending.length;
        const first = pending[0];
        return {
          tool,
          status: "ok",
          proposals: total,
          text:
            total === 1
              ? `Llegó un ingreso de ${formatMoney(d(String(first.amount)).toFixed(2), String(first.currency))}. Te dejé una propuesta de distribución según tus reglas; tú decides si la aceptas.`
              : `Hay ${total} ingresos nuevos con propuesta de distribución. Revísalas y decide cuáles aceptar.`,
        };
      }

      case "prepare_payroll_run": {
        const { payments } = await preparePayrollRun(userId);
        const views = payments.map((p) => presentPayment(p));
        const ready = views.filter((v) => v.state === "QUOTED");
        const blocked = views.filter((v) => v.state === "BLOCKED");
        const needs = views.filter((v) => v.state === "NEEDS_EXCEPTION");
        const locked = views.length - ready.length - blocked.length - needs.length;
        const parts = [
          `Preparé la corrida: ${ready.length} ${ready.length === 1 ? "pago listo" : "pagos listos"} para tu revisión`,
          blocked.length ? `${blocked.length} bloqueado${blocked.length === 1 ? "" : "s"} por tus reglas` : null,
          needs.length ? `${needs.length} que necesita${needs.length === 1 ? "" : "n"} tu permiso` : null,
          locked > 0 ? `${locked} que ya estaba${locked === 1 ? "" : "n"} en curso o enviado${locked === 1 ? "" : "s"}` : null,
        ].filter(Boolean);
        const blockedIds = new Set(blocked.map((v) => v.id));
        const suggested = (await computeSuggestions(userId).catch(() => [])).some((sg) =>
          blockedIds.has(sg.paymentId),
        );
        return {
          tool,
          status: "ok",
          text: [
            `${parts.join(", ")}. Nada se envía hasta que lo autorices en Pagos.`,
            suggested ? SUGGESTION_NOTE : null,
          ]
            .filter(Boolean)
            .join(" "),
          payments: views,
        };
      }

      case "propose_payment": {
        const collaborator = str(args.collaborator);
        if (!collaborator) {
          return {
            tool,
            status: "needs_clarification",
            text: "¿A quién quieres pagar? Dime el nombre de una persona de tu equipo.",
            clarification: {
              tool,
              args,
              field: "collaborator",
              question: "¿A quién quieres pagar?",
            },
          };
        }
        const result = await proposePayment(userId, {
          collaborator,
          amount: str(args.amount) ?? null,
          currency: str(args.currency) ?? null,
          concept: str(args.concept) ?? null,
          requestText,
        });
        if (result.status === "needs_clarification") {
          const field = result.options ? "collaborator" : "amount";
          return {
            tool,
            status: "needs_clarification",
            text: result.options
              ? `${result.question} ${result.options.join(", ")}.`
              : result.question,
            clarification: {
              tool,
              args,
              field,
              question: result.question,
              options: result.options,
            },
          };
        }
        if (result.status === "blocked") {
          const paymentId = result.payment?.id;
          const suggested = paymentId
            ? (await computeSuggestions(userId).catch(() => [])).some((sg) => sg.paymentId === paymentId)
            : false;
          return {
            tool,
            status: "blocked",
            text: suggested ? `${result.message} ${SUGGESTION_NOTE}` : result.message,
            payments: result.payment ? [result.payment] : undefined,
          };
        }
        return {
          tool,
          status: "ok",
          text: result.message,
          payments: [result.payment],
        };
      }

      case "draft_rule_change":
        return {
          tool,
          status: "ok",
          text: "No cambio tus reglas por mi cuenta. Abre Reglas en Caja, escribe el cambio y confírmalo tú.",
        };

      case "prepare_settlement": {
        // El reporte es texto del usuario (no confiable): solo se lee como dato.
        const report = typeof args.report === "string" ? args.report.slice(0, 2000) : requestText;
        const answers = readAnswers(args);
        const outcome = await prepareSettlement(userId, { report, answers });
        if (outcome.status === "blocked") {
          return { tool, status: "blocked", text: outcome.text, motive: outcome.motive };
        }
        if (outcome.status !== "prepared") {
          return { tool, status: "ok", text: outcome.text };
        }
        const q = outcome.question;
        return {
          tool,
          status: q ? "needs_clarification" : "ok",
          text: outcome.text,
          settlementId: outcome.settlementId,
          clarification: q
            ? {
                tool,
                args: { ...answers, report },
                field: q.field,
                question: q.question,
                options: q.options,
              }
            : undefined,
        };
      }

      case "get_project_summary": {
        const text = await projectSummaryText(userId);
        return {
          tool,
          status: "ok",
          text: text ?? "Todavía no hay un proyecto activo. Configúralo en el Perfil del proyecto.",
        };
      }
    }
  } catch (err) {
    console.error("[agent/tool]", tool, err instanceof Error ? err.message : "error");
    return {
      tool,
      status: "error",
      text: "No pude completar eso ahora. No se movió dinero. Prueba de nuevo en un momento.",
    };
  }
}
