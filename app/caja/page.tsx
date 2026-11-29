import { AppFrame } from "@/components/AppFrame";
import { CajaClient } from "@/components/caja/CajaClient";
import { requireContext } from "@/lib/app-context";
import { computeSuggestions, loadSignals } from "@/lib/agent/insights";
import { loadCajaData } from "@/lib/engine/caja";
import { syncNow } from "@/lib/engine/sync";
import { loadProjectHeader } from "@/lib/project/view";

export const dynamic = "force-dynamic";

export default async function CajaPage() {
  const ctx = await requireContext();
  // Detecta ingresos nuevos y deja lista la propuesta de distribución (no aplica nada).
  await syncNow(ctx.userId).catch(() => undefined);
  const data = await loadCajaData(ctx.userId);
  // Avisos y sugerencias del agente: se calculan, no se aplican.
  const [signals, suggestions, project] = await Promise.all([
    loadSignals(ctx.userId, data).catch(() => []),
    computeSuggestions(ctx.userId).catch(() => []),
    loadProjectHeader(ctx.userId),
  ]);
  return (
    <AppFrame ctx={ctx}>
      <CajaClient
        data={data}
        demo={ctx.demo}
        agencyName={ctx.agencyName}
        signals={signals}
        suggestions={suggestions}
        project={project}
      />
    </AppFrame>
  );
}