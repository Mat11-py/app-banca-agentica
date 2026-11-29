import { AppFrame } from "@/components/AppFrame";
import { ProjectSetup } from "@/components/proyecto/ProjectSetup";
import { ProyectoClient } from "@/components/proyecto/ProyectoClient";
import { requireContext } from "@/lib/app-context";
import { listCollaborators } from "@/lib/db/queries";
import { syncNow } from "@/lib/engine/sync";
import { loadProjectProfile } from "@/lib/project/view";

export const dynamic = "force-dynamic";

/** Perfil del proyecto: acceso discreto desde Caja, sin pestaña propia. */
export default async function ProyectoPage() {
  const ctx = await requireContext();
  // Movimientos nuevos de Belo → propuestas del ledger (nunca asignaciones automáticas dudosas).
  await syncNow(ctx.userId).catch(() => undefined);
  const [profile, team] = await Promise.all([
    loadProjectProfile(ctx.userId),
    listCollaborators(ctx.userId),
  ]);
  const collaborators = team
    .filter((c) => c.active)
    .map((c) => ({ id: c.id, name: c.name, country: c.country, currency: c.currency }));
  const current = profile
    ? {
        name: profile.project.name,
        clientName: profile.project.clientName,
        budget: profile.project.budget,
        targetMarginPct: profile.project.targetMarginPct,
        members: profile.team.map((m) => ({
          collaboratorId: m.collaboratorId,
          payModel: m.payModel,
          rate: m.rate,
          deliverables: m.deliverables.map((x) => ({ name: x.name, amount: x.amount })),
        })),
      }
    : null;

  return (
    <AppFrame ctx={ctx}>
      {profile ? (
        <ProyectoClient profile={profile} demo={ctx.demo} setup={{ collaborators, current }} />
      ) : (
        <div className="flex flex-col gap-8">
          <header>
            <p className="label-muted">Perfil del proyecto</p>
            <h1 className="page-title mt-1">Configura tu proyecto</h1>
            <p className="page-lede mt-1">
              Un proyecto activo, su cliente, su presupuesto y cómo cobra cada persona. Con eso el perfil te dice
              cuánto ganas, cuánto puedes gastar y qué pagos necesitan tu decisión.
            </p>
          </header>
          <ProjectSetup collaborators={collaborators} current={null} />
        </div>
      )}
    </AppFrame>
  );
}
