/**
 * Política del proyecto: interpretar (borrador) y confirmar (versión activa).
 * Ninguna política se activa sin que el CEO confirme exactamente el borrador
 * que revisó (id + huella). Con aclaraciones pendientes no hay borrador.
 */
import { writeAudit } from "@/lib/db/queries";
import { ProjectError } from "@/lib/project/errors";
import { extractPolicyWithModel } from "@/lib/project/extract-llm";
import {
  extractPolicy,
  policyHash,
  policySentences,
  readPolicy,
  resolvePolicy,
  type PolicyExtraction,
  type PolicyQuestion,
} from "@/lib/project/policy";
import {
  activatePolicyRow,
  getActiveProject,
  getPolicyRow,
  insertPolicyDraft,
  listMembers,
  listPolicyRows,
  reservePolicyVersion,
  supersedeOlderPolicies,
} from "@/lib/project/queries";
import { s } from "@/lib/project/types";

const ANSWER_KEYS = new Set([
  "team_cap",
  "tax_reserve",
  "approval_amount",
  "approval_scope",
  "team_vs_margin",
  "no_belotag",
  "out_of_budget",
]);

export function readPolicyAnswers(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (ANSWER_KEYS.has(k) && typeof v === "string" && v.trim()) out[k] = v.trim().slice(0, 40);
  }
  return out;
}

export type PolicyDraftView = {
  draftId: string | null;
  hash: string | null;
  ready: boolean;
  sentences: string[];
  questions: PolicyQuestion[];
  assumptions: string[];
  source: "rules" | "model";
};

function fillFromModel(base: PolicyExtraction, model: Partial<PolicyExtraction>): PolicyExtraction {
  return {
    ...base,
    teamCostMaxPct: base.teamCostMaxPct.length ? base.teamCostMaxPct : (model.teamCostMaxPct ?? []),
    taxReservePct: base.taxReservePct.length ? base.taxReservePct : (model.taxReservePct ?? []),
    approvalAmounts: base.approvalAmounts.length ? base.approvalAmounts : (model.approvalAmounts ?? []),
    approvalScope: base.approvalScope ?? model.approvalScope ?? null,
    noBelotag: base.noBelotag ?? model.noBelotag ?? null,
    outOfBudget: base.outOfBudget ?? model.outOfBudget ?? null,
  };
}

/** Del texto a un borrador. No activa nada. */
export async function interpretPolicy(
  userId: string,
  input: { text: string; answers?: unknown },
): Promise<PolicyDraftView> {
  const project = await getActiveProject(userId);
  if (!project) throw new ProjectError("No hay un proyecto activo.", "Configura tu proyecto primero.", 404);
  const text = input.text.trim().slice(0, 2000);
  if (!text) throw new ProjectError("Escribe tus reglas antes de interpretarlas.");
  const members = await listMembers(userId, project.id);
  const answers = readPolicyAnswers(input.answers);

  let extraction = extractPolicy(text);
  let source: "rules" | "model" = "rules";
  const incomplete =
    extraction.teamCostMaxPct.length === 0 ||
    extraction.taxReservePct.length === 0 ||
    extraction.unparsed.length > 0;
  if (incomplete) {
    const model = await extractPolicyWithModel(text);
    if (model) {
      extraction = fillFromModel(extraction, model);
      source = "model";
    }
  }

  const result = resolvePolicy(extraction, {
    members,
    targetMarginPct: project.targetMarginPct,
    currency: project.currency,
    answers,
  });
  if (!result.policy) {
    return {
      draftId: null,
      hash: null,
      ready: false,
      sentences: result.sentences,
      questions: result.questions,
      assumptions: result.assumptions,
      source,
    };
  }
  const hash = policyHash({ projectId: project.id, rawText: text, policy: result.policy, answers });
  const row = await insertPolicyDraft({
    userId,
    projectId: project.id,
    rawText: text,
    policy: result.policy,
    answers,
    assumptions: result.assumptions,
    contentHash: hash,
  });
  return {
    draftId: s(row.id),
    hash,
    ready: true,
    sentences: result.sentences,
    questions: [],
    assumptions: result.assumptions,
    source,
  };
}

/** Activa exactamente el borrador revisado. Concurrencia: gana una sola versión. */
export async function confirmPolicy(userId: string, draftId: string, hashSeen: string) {
  const project = await getActiveProject(userId);
  if (!project) throw new ProjectError("No hay un proyecto activo.", "Configura tu proyecto primero.", 404);
  const draft = await getPolicyRow(userId, draftId);
  if (!draft || s(draft.project_id) !== project.id) {
    throw new ProjectError("No encontré ese borrador de política.", "Vuelve a interpretarla.", 404);
  }
  if (draft.status !== "draft") {
    throw new ProjectError("Ese borrador ya se activó o se descartó.", "Revisa la política vigente.", 409);
  }
  if (s(draft.content_hash) !== hashSeen || !readPolicy(draft.policy)) {
    throw new ProjectError("La política cambió desde que la revisaste. No se activó nada.", "Interprétala de nuevo.", 409);
  }

  let version = 0;
  for (let attempt = 0; attempt < 3 && version === 0; attempt++) {
    const rows = await listPolicyRows(userId, project.id);
    const next = rows.reduce((max, r) => Math.max(max, Number(r.version ?? 0)), 0) + 1;
    const reserved = await reservePolicyVersion(userId, draftId, next);
    if (reserved) version = next;
    else {
      const current = await getPolicyRow(userId, draftId);
      if (!current || current.status !== "draft") {
        throw new ProjectError("Ese borrador ya se activó o se descartó.", "Revisa la política vigente.", 409);
      }
    }
  }
  if (version === 0) {
    throw new ProjectError("Otra versión de la política se activó al mismo tiempo.", "Revisa la política vigente.", 409);
  }
  await supersedeOlderPolicies(userId, project.id, version);
  const active = await activatePolicyRow(userId, draftId);
  if (!active) {
    throw new ProjectError("Otra versión de la política se activó al mismo tiempo. No se activó esta.", "Revisa la política vigente.", 409);
  }
  await writeAudit({
    userId,
    actor: "user",
    action: "project.policy_activated",
    entityId: project.id,
    payload: { version, policyId: draftId },
  });
  return { version };
}

export type PolicyVersionView = {
  version: number;
  status: string;
  confirmedAt: string | null;
  rawText: string;
  sentences: string[];
  assumptions: string[];
};

/** Versiones confirmadas (activa y anteriores), la más reciente primero. */
export async function policyHistory(userId: string, projectId: string, currency: string): Promise<PolicyVersionView[]> {
  const rows = await listPolicyRows(userId, projectId);
  return rows
    .filter((r) => r.status === "active" || r.status === "superseded")
    .map((r) => {
      const policy = readPolicy(r.policy);
      return {
        version: Number(r.version ?? 0),
        status: s(r.status),
        confirmedAt: r.confirmed_at ? s(r.confirmed_at) : null,
        rawText: s(r.raw_text),
        sentences: policy ? policySentences(policy, currency) : [],
        assumptions: Array.isArray(r.assumptions) ? (r.assumptions as unknown[]).map(String) : [],
      };
    })
    .sort((a, b) => b.version - a.version);
}
