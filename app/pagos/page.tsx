import { AppFrame } from "@/components/AppFrame";
import type { AgentSuggestion } from "@/components/pagos/AgentBox";
import { PagosClient } from "@/components/pagos/PagosClient";
import { requireContext } from "@/lib/app-context";
import { listCollaborators } from "@/lib/db/queries";
import {
  PROJECT_DEMO_ATTACK,
  PROJECT_DEMO_NORMAL_REPORT,
  PROJECT_DEMO_REPORT,
} from "@/lib/demo/project-seed";
import { loadRunViews } from "@/lib/engine/views";
import { loadDraftSettlement } from "@/lib/project/settlement";
import { loadProjectHeader } from "@/lib/project/view";

export const dynamic = "force-dynamic";

export default async function PagosPage() {
  const ctx = await requireContext();
  const [payments, team, plan, project] = await Promise.all([
    loadRunViews(ctx.userId),
    listCollaborators(ctx.userId),
    loadDraftSettlement(ctx.userId).catch(() => null),
    loadProjectHeader(ctx.userId),
  ]);
  const suggestions: AgentSuggestion[] = [];
  if (ctx.demo && project) {
    suggestions.push(
      { label: "Probar reporte de ejemplo", text: PROJECT_DEMO_REPORT },
      { label: "Probar un reporte normal", text: PROJECT_DEMO_NORMAL_REPORT },
      { label: "Probar un ataque de inyección", text: PROJECT_DEMO_ATTACK },
    );
  }
  suggestions.push({
    label: "Prepara los pagos de este mes",
    text: "Organiza los ingresos y prepara los pagos de este mes",
  });
  if (project) suggestions.push({ label: "¿Cómo va el proyecto?", text: "¿Cómo va el proyecto?" });
  else suggestions.push({ label: "¿Cuánto tengo disponible?", text: "¿Cuánto tengo disponible?" });

  return (
    <AppFrame ctx={ctx}>
      <PagosClient
        initialPayments={payments}
        team={team}
        demo={ctx.demo}
        canPay={ctx.canPay}
        plan={plan}
        suggestions={suggestions}
      />
    </AppFrame>
  );
}
