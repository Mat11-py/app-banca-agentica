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

  // Solicitudes del agente que el sistema bloqueó antes de crear un pago.
  const blockedRequests: ActivityItem[] = audit
    .filter((e) => e.action === "agent.proposal_blocked")
    .map((e) => {
      const payload = (e.payload ?? {}) as { message?: string; request?: string };
      return {
        id: `audit-${e.id}`,
        kind: "request" as const,
        recipient: "Solicitud bloqueada",
        concept: payload.request ? `«${payload.request}»` : "Solicitud del agente",
        amount: null,
        currency: null,
        state: "BLOCKED",
        bucket: "blocked" as const,
        at: String(e.created_at ?? ""),
        message: payload.message ?? "El sistema bloqueó esta solicitud. No se movió dinero.",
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