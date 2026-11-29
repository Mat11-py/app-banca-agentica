import { AppFrame } from "@/components/AppFrame";
import { ActividadClient, type ActivityItem } from "@/components/actividad/ActividadClient";
import { requireContext } from "@/lib/app-context";
import { listRecentAudit } from "@/lib/db/queries";
import { auditLabel } from "@/lib/engine/payment-labels";
import { activityBucket, loadAllViews } from "@/lib/engine/views";
import { formatWhen } from "@/lib/llm/explain";

export const dynamic = "force-dynamic";

export default async function ActividadPage() {
  const ctx = await requireContext();
  const [views, audit] = await Promise.all([
    loadAllViews(ctx.userId),
    listRecentAudit(ctx.userId, 80),
  ]);

  const payments: ActivityItem[] = views.map((v) => ({
    id: v.id,
    kind: "payment",
    recipient: v.recipient,
    concept: v.concept,
    amount: v.amount,
    currency: v.currency,
    state: v.state,
    bucket: activityBucket(v.state),
    at: v.updatedAt,
    message: null,
  }));

  // Solicitudes que el sistema bloqueó antes de crear un pago (incluidas las inyecciones).
  const BLOCKED_ACTIONS = new Set([
    "agent.proposal_blocked",
    "agent.injection_blocked",
    "settlement.injection_blocked",
  ]);
  const blockedRequests: ActivityItem[] = audit
    .filter((e) => BLOCKED_ACTIONS.has(String(e.action)))
    .map((e) => {
      const payload = (e.payload ?? {}) as {
        message?: string;
        request?: string;
        preview?: string;
        motive?: string;
      };
      const injection = e.action !== "agent.proposal_blocked";
      const request = payload.request ?? payload.preview;
      return {
        id: `audit-${e.id}`,
        kind: "request" as const,
        recipient: injection ? "Operación bloqueada" : "Solicitud bloqueada",
        concept: request ? `«${request}»` : "Solicitud del agente",
        amount: null,
        currency: null,
        state: "BLOCKED",
        bucket: "blocked" as const,
        at: String(e.created_at ?? ""),
        message: injection
          ? `Operación bloqueada. Motivo: «${payload.motive ?? "La instrucción intenta modificar las reglas"}». No se movió dinero.`
          : (payload.message ?? "El sistema bloqueó esta solicitud. No se movió dinero."),
      };
    });

  const items = [...payments, ...blockedRequests].sort((a, b) =>
    String(b.at ?? "").localeCompare(String(a.at ?? "")),
  );

  const history = audit.slice(0, 40).map((e) => ({
    at: formatWhen(String(e.created_at)),
    actor: String(e.actor),
    label: auditLabel(String(e.action)),
  }));

  return (
    <AppFrame ctx={ctx}>
      <ActividadClient
        items={items}
        history={history}
        demo={ctx.demo}
        connectionStatus={ctx.connectionStatus}
        canPay={ctx.canPay}
      />
    </AppFrame>
  );
}