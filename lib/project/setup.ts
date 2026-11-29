/**
 * Configuración mínima del proyecto activo (cuentas reales): datos del
 * proyecto y modalidad de cada persona. Sin borrar, archivar ni varios proyectos.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { listCollaborators, writeAudit } from "@/lib/db/queries";
import { d } from "@/lib/money";
import { ProjectError } from "@/lib/project/errors";
import { fold } from "@/lib/project/parse";
import {
  createProject,
  getActiveProject,
  listMembers,
  removeMember,
  updateProject,
  upsertMember,
} from "@/lib/project/queries";
import type { Deliverable, PayModel } from "@/lib/project/types";

const Money = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,2})?$/, "Importe inválido")
  .refine((v) => Number(v) > 0, "Importe inválido");

export const ProjectSetupSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    clientName: z.string().trim().min(2).max(80),
    budget: Money,
    targetMarginPct: z
      .string()
      .trim()
      .regex(/^\d{1,2}(\.\d{1,2})?$/, "Margen inválido"),
    members: z
      .array(
        z
          .object({
            collaboratorId: z.string().uuid(),
            payModel: z.enum(["none", "fixed_monthly", "per_deliverable", "hourly", "deliverables_extras"]),
            rate: z.string().trim().max(20).optional(),
            deliverables: z
              .array(z.object({ name: z.string().trim().min(1).max(80), amount: Money }).strict())
              .max(20)
              .optional(),
          })
          .strict(),
      )
      .max(50),
  })
  .strict();

export type ProjectSetupInput = z.infer<typeof ProjectSetupSchema>;

export async function saveProjectSetup(userId: string, input: ProjectSetupInput) {
  const team = await listCollaborators(userId);
  const ids = new Set(team.map((c) => c.id));
  for (const m of input.members) {
    if (!ids.has(m.collaboratorId)) throw new ProjectError("Una persona no está en tu equipo.", "Actualiza la pantalla.");
  }
  const currency = team[0]?.currency ?? "USDT";
  const data = {
    name: input.name,
    clientName: input.clientName,
    budget: d(input.budget).toFixed(2),
    targetMarginPct: d(input.targetMarginPct).toString(),
  };
  let project = await getActiveProject(userId);
  if (project) {
    project = await updateProject(userId, project.id, data);
  } else {
    project = await createProject(userId, { ...data, currency });
  }
  if (!project) throw new ProjectError("El proyecto cambió mientras lo guardabas.", "Actualiza la pantalla.", 409);

  const current = await listMembers(userId, project.id);
  for (const m of input.members) {
    if (m.payModel === "none") {
      await removeMember(userId, project.id, m.collaboratorId);
      continue;
    }
    const deliverablesNeeded = m.payModel === "per_deliverable" || m.payModel === "deliverables_extras";
    const list = deliverablesNeeded ? (m.deliverables ?? []) : [];
    if (m.payModel === "per_deliverable" && list.length === 0) {
      throw new ProjectError("Agrega al menos un entregable para quien cobra por entregable.");
    }
    const rate =
      m.payModel === "per_deliverable" || m.payModel === "deliverables_extras"
        ? (m.rate && Money.safeParse(m.rate).success ? m.rate : list[0]?.amount)
        : m.rate;
    if (!rate || !Money.safeParse(rate).success) {
      throw new ProjectError("Indica un importe válido para cada persona del proyecto.");
    }
    // Se conservan los ids de los entregables que ya existían: los reclamos de pago dependen de ellos.
    const previous = current.find((x) => x.collaboratorId === m.collaboratorId)?.deliverables ?? [];
    const deliverables: Deliverable[] = list.map((x) => ({
      id: previous.find((p) => fold(p.name) === fold(x.name))?.id ?? randomUUID(),
      name: x.name,
      amount: d(x.amount).toFixed(2),
    }));
    await upsertMember(userId, project.id, m.collaboratorId, {
      payModel: m.payModel as PayModel,
      rate: d(rate).toFixed(2),
      deliverables,
    });
  }
  await writeAudit({
    userId,
    actor: "user",
    action: "project.setup_saved",
    entityId: project.id,
    payload: { name: project.name, members: input.members.length },
  });
  return project;
}
