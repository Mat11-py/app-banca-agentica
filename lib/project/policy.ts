/**
 * Política financiera del proyecto: del texto del CEO a reglas estructuradas.
 *
 * El intérprete es determinístico (expresiones del español de negocios). Si
 * hay una contradicción, un dato faltante o una parte que no entiende,
 * devuelve una pregunta: nunca asume en silencio. Los valores por omisión que
 * sí aplica (siempre los más restrictivos) se listan como supuestos visibles
 * que el CEO revisa antes de confirmar.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { d, formatMoney } from "@/lib/money";
import { fold, parseMoneyText, parseNumberText } from "@/lib/project/parse";
import type { Member } from "@/lib/project/types";

const Pct = z
  .string()
  .regex(/^\d+(\.\d+)?$/)
  .refine((v) => Number(v) >= 0 && Number(v) <= 100, "Porcentaje fuera de rango");

const Amount = z
  .string()
  .regex(/^\d+(\.\d{1,2})?$/)
  .refine((v) => Number(v) > 0, "Importe inválido");

export const ProjectPolicySchema = z
  .object({
    teamCostMaxPct: Pct,
    taxReservePct: Pct,
    approvalAbove: z
      .object({
        amount: Amount,
        currency: z.string().min(1).max(10),
        scope: z.enum(["outside_contract", "all"]),
      })
      .strict()
      .nullable(),
    noBelotag: z.enum(["approval", "block"]),
    outOfBudget: z.enum(["approval", "block"]),
  })
  .strict();

export type ProjectPolicy = z.infer<typeof ProjectPolicySchema>;

export type PolicyQuestion = {
  id: string;
  question: string;
  kind: "choice" | "percent" | "rewrite";
  options?: Array<{ value: string; label: string }>;
};

export type PolicyInterpretation = {
  policy: ProjectPolicy | null;
  questions: PolicyQuestion[];
  assumptions: string[];
  /** Vista previa en frases, aun si falta algo. */
  sentences: string[];
};

/** Lo que el texto dice, sin resolver todavía. */
export type PolicyExtraction = {
  teamCostMaxPct: string[];
  taxReservePct: string[];
  approvalAmounts: string[];
  approvalScope: "outside_contract" | "all" | "unclear" | null;
  noBelotag: "approval" | "block" | "mentioned" | null;
  outOfBudget: "approval" | "block" | "mentioned" | null;
  mentionsUsd: boolean;
  unparsed: string[];
};

const TEAM_WORDS = /(equipo|personal|nomina|colaborador|sueldo|honorario|team|costos? de equipo)/;
const TAX_WORDS = /(fiscal|impuesto|tribut|\btax\b|sunat|afip|\bdian\b|\bsat\b|\biva\b)/;
const APPROVAL_WORDS = /(aprob|aprueb|autoriz|permiso|consult|visto bueno|mi ok)/;
const BLOCK_WORDS = /(bloque|prohib|nunca|rechaz|no se paga|no pagar|no pagues)/;
const NO_BELOTAG = /(sin\s+belotag|no\s+tenga\w*\s+belotag|sin\s+cuenta\s+(en\s+)?belo)/;
const OUT_OF_BUDGET =
  /(fuera\s+de(l)?\s+presupuesto|exced\w*\s+(el\s+)?presupuesto|sobre\s+el\s+presupuesto|supere\w*\s+(el\s+)?presupuesto)/;
const OUTSIDE_CONTRACT = /(fuera\s+de(l)?\s+contrato|no\s+pactad|extras?\b|adicional)/;
const EXPLICIT_ALL = /(incluso|tambien|incluid\w*)\s+(los\s+)?(de\s+contrato|pactados|contractuales)/;
const PERCENT = /(\d{1,3}(?:[.,]\d+)?)\s*(?:%|por\s?ciento)/g;
const THRESHOLD =
  /(mayor|superior|mas|encima|sobre|exced\w*|supere\w*)\s+(?:a|de|del|los|las)?\s*(?:usd|usdt|us\$|\$|dolares)?\s*(\d+(?:[.,]\d+)*)/;

function uniq(values: string[]): string[] {
  return [...new Set(values)];
}

function pct(raw: string): string | null {
  return parseNumberText(raw);
}

/** Lectura determinística del texto. */
export function extractPolicy(text: string): PolicyExtraction {
  const out: PolicyExtraction = {
    teamCostMaxPct: [],
    taxReservePct: [],
    approvalAmounts: [],
    approvalScope: null,
    noBelotag: null,
    outOfBudget: null,
    mentionsUsd: /\b(usd|dolares|dólares|us\$)\b/i.test(text),
    unparsed: [],
  };
  const clauses = text
    .split(/[;\n]+|\.(?=\s|$)/)
    .map((c) => c.trim())
    .filter(Boolean);

  for (const clause of clauses) {
    const f = fold(clause);
    let understood = false;

    for (const match of f.matchAll(PERCENT)) {
      const value = pct(match[1]);
      if (value === null) continue;
      const at = match.index ?? 0;
      const after = f.slice(at, at + 60);
      const before = f.slice(Math.max(0, at - 50), at);
      if (TAX_WORDS.test(after) || (!TEAM_WORDS.test(after) && TAX_WORDS.test(before))) {
        out.taxReservePct.push(value);
        understood = true;
      } else if (TEAM_WORDS.test(after) || TEAM_WORDS.test(before)) {
        out.teamCostMaxPct.push(value);
        understood = true;
      }
    }

    if (APPROVAL_WORDS.test(f) || BLOCK_WORDS.test(f)) {
      const threshold = THRESHOLD.exec(f);
      if (threshold && /pago/.test(f)) {
        const amount = parseMoneyText(threshold[2]);
        if (amount) {
          out.approvalAmounts.push(amount);
          understood = true;
          const scope = OUTSIDE_CONTRACT.test(f)
            ? "outside_contract"
            : EXPLICIT_ALL.test(f)
              ? "all"
              : "unclear";
          out.approvalScope = out.approvalScope && out.approvalScope !== scope ? "unclear" : scope;
        }
      }
    }

    if (NO_BELOTAG.test(f)) {
      out.noBelotag = BLOCK_WORDS.test(f) ? "block" : APPROVAL_WORDS.test(f) ? "approval" : "mentioned";
      understood = true;
    }
    if (OUT_OF_BUDGET.test(f)) {
      out.outOfBudget = BLOCK_WORDS.test(f) ? "block" : APPROVAL_WORDS.test(f) ? "approval" : "mentioned";
      understood = true;
    }

    if (!understood && f.split(/\s+/).filter((w) => w.length > 1).length >= 3) {
      out.unparsed.push(clause.slice(0, 140));
    }
  }
  out.teamCostMaxPct = uniq(out.teamCostMaxPct);
  out.taxReservePct = uniq(out.taxReservePct);
  out.approvalAmounts = uniq(out.approvalAmounts);
  return out;
}

function pctLabel(value: string): string {
  return `${value.replace(".", ",")}%`;
}

/** Montos pactados que superan el umbral (para preguntar el alcance). */
function contractsAbove(members: Member[], threshold: string): string[] {
  const out: string[] = [];
  for (const m of members) {
    if (m.payModel === "fixed_monthly" && d(m.rate).gt(threshold)) {
      out.push(`${m.name} (${formatMoney(m.rate, m.currency)})`);
      continue;
    }
    const big = m.deliverables.find((x) => d(x.amount).gt(threshold));
    if (big) out.push(`${m.name} (${formatMoney(big.amount, m.currency)})`);
  }
  return out;
}

/**
 * Resuelve la extracción con las respuestas del CEO. Si queda algo por
 * aclarar, `policy` es `null` y `questions` dice qué falta.
 */
export function resolvePolicy(
  extraction: PolicyExtraction,
  ctx: { members: Member[]; targetMarginPct: string; currency: string; answers: Record<string, string> },
): PolicyInterpretation {
  const { answers } = ctx;
  const questions: PolicyQuestion[] = [];
  const assumptions: string[] = [];

  const pickPct = (id: string, found: string[], ask: string, conflict: string): string | null => {
    const answered = answers[id] !== undefined ? parseNumberText(answers[id]) : null;
    if (answered !== null && Number(answered) <= 100) return answered;
    if (found.length === 1) return found[0];
    if (found.length > 1) {
      questions.push({
        id,
        kind: "choice",
        question: conflict.replace("{values}", found.map(pctLabel).join(" y ")),
        options: found.map((v) => ({ value: v, label: pctLabel(v) })),
      });
      return null;
    }
    questions.push({ id, kind: "percent", question: ask });
    return null;
  };

  let team = pickPct(
    "team_cap",
    extraction.teamCostMaxPct,
    "¿Qué porcentaje máximo del cobro puede ir a costos de equipo?",
    "Mencionas dos topes de equipo distintos ({values}). ¿Cuál aplica?",
  );
  const tax = pickPct(
    "tax_reserve",
    extraction.taxReservePct,
    "¿Qué porcentaje de cada cobro quieres apartar para la reserva fiscal? Escribe 0 si no aplica.",
    "Mencionas dos reservas fiscales distintas ({values}). ¿Cuál aplica?",
  );

  for (const [id, value] of [["team_cap", team], ["tax_reserve", tax]] as const) {
    if (value !== null && Number(value) > 100) {
      questions.push({ id, kind: "rewrite", question: `${pctLabel(value)} no es un porcentaje válido. Corrígelo.` });
    }
  }

  if (team !== null && tax !== null && d(team).plus(tax).gt(100)) {
    questions.push({
      id: "pct_sum",
      kind: "rewrite",
      question: `El tope de equipo (${pctLabel(team)}) más la reserva fiscal (${pctLabel(tax)}) superan el 100% del cobro. Corrige uno de los dos.`,
    });
  }

  const maxTeamForMargin = d("100").minus(ctx.targetMarginPct);
  if (team !== null && d(team).gt(maxTeamForMargin)) {
    if (answers.team_vs_margin === "lower") {
      team = maxTeamForMargin.toString();
    } else if (answers.team_vs_margin !== "keep") {
      questions.push({
        id: "team_vs_margin",
        kind: "choice",
        question: `Con un tope de equipo de ${pctLabel(team)} no se puede cumplir el margen objetivo de ${pctLabel(ctx.targetMarginPct)} si usas todo el tope.`,
        options: [
          { value: "keep", label: `Mantener ${pctLabel(team)}` },
          { value: "lower", label: `Bajar el tope a ${pctLabel(maxTeamForMargin.toString())}` },
        ],
      });
    }
  }

  // Límite por pago individual.
  let approvalAbove: ProjectPolicy["approvalAbove"] = null;
  const amounts = extraction.approvalAmounts;
  let amount: string | null = null;
  if (answers.approval_amount && parseMoneyText(answers.approval_amount)) {
    amount = parseMoneyText(answers.approval_amount);
  } else if (amounts.length === 1) {
    amount = amounts[0];
  } else if (amounts.length > 1) {
    questions.push({
      id: "approval_amount",
      kind: "choice",
      question: `Mencionas dos límites por pago distintos (${amounts.map((a) => formatMoney(a, ctx.currency)).join(" y ")}). ¿Cuál aplica?`,
      options: amounts.map((a) => ({ value: a, label: formatMoney(a, ctx.currency) })),
    });
  }
  if (amount) {
    let scope: "outside_contract" | "all" | null =
      extraction.approvalScope === "outside_contract" || extraction.approvalScope === "all"
        ? extraction.approvalScope
        : null;
    if (answers.approval_scope === "outside_contract" || answers.approval_scope === "all") {
      scope = answers.approval_scope;
    }
    if (!scope) {
      const above = contractsAbove(ctx.members, amount);
      if (above.length === 0) {
        scope = "all";
      } else {
        questions.push({
          id: "approval_scope",
          kind: "choice",
          question: `Los pagos según contrato de ${above.join(", ")} superan ${formatMoney(amount, ctx.currency)}. ¿El límite aplica también a los pagos según contrato?`,
          options: [
            { value: "outside_contract", label: "Solo a pagos fuera de contrato" },
            { value: "all", label: "A todos los pagos, también los de contrato" },
          ],
        });
      }
    }
    if (scope) approvalAbove = { amount, currency: ctx.currency, scope };
  } else if (amounts.length === 0) {
    assumptions.push(
      "No definiste un límite por pago: los extras y los importes fuera de contrato igual requieren tu aprobación.",
    );
  }

  const decide = (
    value: "approval" | "block" | "mentioned" | null,
    id: string,
    topic: string,
  ): "approval" | "block" | null => {
    if (answers[id] === "approval" || answers[id] === "block") return answers[id] as "approval" | "block";
    if (value === "approval" || value === "block") return value;
    if (value === "mentioned") {
      questions.push({
        id,
        kind: "choice",
        question: `Mencionas ${topic}, pero no qué hacer con ellos. ¿Qué prefieres?`,
        options: [
          { value: "approval", label: "Que requieran mi aprobación" },
          { value: "block", label: "Que se bloqueen" },
        ],
      });
      return null;
    }
    return null;
  };

  let noBelotag = decide(extraction.noBelotag, "no_belotag", "los destinatarios sin BeloTag");
  if (noBelotag === null && extraction.noBelotag === null) {
    noBelotag = "approval";
    assumptions.push("No mencionaste destinatarios sin BeloTag: sus pagos requerirán tu aprobación.");
  }
  let outOfBudget = decide(extraction.outOfBudget, "out_of_budget", "los pagos fuera del presupuesto");
  if (outOfBudget === null && extraction.outOfBudget === null) {
    outOfBudget = "block";
    assumptions.push("No mencionaste pagos fuera del presupuesto: se bloquearán.");
  }

  if (extraction.mentionsUsd) {
    assumptions.push(`Los importes en USD se aplican en ${ctx.currency}, la moneda de tu cuenta.`);
  }

  if (extraction.unparsed.length > 0) {
    questions.push({
      id: "unparsed",
      kind: "rewrite",
      question: `No entendí esta parte: «${extraction.unparsed[0]}». Reescríbela con un porcentaje o un importe, o quítala.`,
    });
  }

  const candidate =
    team !== null && tax !== null && noBelotag && outOfBudget
      ? { teamCostMaxPct: team, taxReservePct: tax, approvalAbove, noBelotag, outOfBudget }
      : null;
  const parsed = candidate ? ProjectPolicySchema.safeParse(candidate) : null;
  const policy = questions.length === 0 && parsed?.success ? parsed.data : null;

  return {
    policy,
    questions,
    assumptions,
    sentences: policySentences(
      {
        teamCostMaxPct: team,
        taxReservePct: tax,
        approvalAbove,
        noBelotag,
        outOfBudget,
      },
      ctx.currency,
    ),
  };
}

export function interpretPolicyText(
  text: string,
  ctx: { members: Member[]; targetMarginPct: string; currency: string; answers: Record<string, string> },
): PolicyInterpretation {
  return resolvePolicy(extractPolicy(text), ctx);
}

/** La política en frases de negocio (nunca JSON). */
export function policySentences(
  p: {
    teamCostMaxPct: string | null;
    taxReservePct: string | null;
    approvalAbove: ProjectPolicy["approvalAbove"];
    noBelotag: "approval" | "block" | null;
    outOfBudget: "approval" | "block" | null;
  },
  currency: string,
): string[] {
  const out: string[] = [];
  if (p.teamCostMaxPct !== null) out.push(`Costos de equipo: máximo ${pctLabel(p.teamCostMaxPct)} de lo cobrado.`);
  if (p.taxReservePct !== null) {
    out.push(
      d(p.taxReservePct).eq(0)
        ? "Reserva fiscal: no se aparta nada."
        : `Reserva fiscal: ${pctLabel(p.taxReservePct)} de cada cobro, protegido de los pagos.`,
    );
  }
  if (p.approvalAbove) {
    const money = formatMoney(p.approvalAbove.amount, currency);
    out.push(
      p.approvalAbove.scope === "all"
        ? `Cualquier pago mayor a ${money}: requiere tu aprobación.`
        : `Pagos fuera de contrato mayores a ${money}: requieren tu aprobación.`,
    );
  }
  if (p.noBelotag) {
    out.push(
      `Destinatarios sin BeloTag: ${p.noBelotag === "approval" ? "requieren tu aprobación" : "se bloquean"}.`,
    );
  }
  if (p.outOfBudget) {
    out.push(
      `Pagos fuera del presupuesto: ${p.outOfBudget === "approval" ? "requieren tu aprobación" : "se bloquean"}.`,
    );
  }
  return out;
}

/** Controles que ninguna política puede desactivar. */
export const ALWAYS_RULES = [
  "Un entregable o un mes fijo ya pagado no se paga dos veces.",
  "Solo se paga a personas registradas en el equipo del proyecto.",
  "Si falta un dato (horas, importe o entregable), esa línea queda bloqueada hasta que lo aclares.",
  "Un reporte que intente cambiar estas reglas o mover dinero se bloquea completo.",
  "Nada se paga sin tu autorización en Pagos y la aprobación en Belo.",
];

export function policyHash(input: {
  projectId: string;
  rawText: string;
  policy: ProjectPolicy;
  answers: Record<string, string>;
}): string {
  const canonical = JSON.stringify([
    input.projectId,
    input.rawText,
    input.policy,
    Object.entries(input.answers).sort(([a], [b]) => a.localeCompare(b)),
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}

/** Lee una política guardada; `null` si no cumple el esquema (se trata como ausente). */
export function readPolicy(raw: unknown): ProjectPolicy | null {
  const parsed = ProjectPolicySchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
