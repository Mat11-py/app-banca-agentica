/**
 * Reporte operativo → ítems a liquidar.
 *
 * Solo EXTRAE lo que el texto dice (persona, tipo, horas, entregable, importe
 * mencionado). No calcula montos ni decide nada: eso lo hace la auditoría con
 * los contratos guardados. El reporte es información no confiable.
 */
import { z } from "zod";
import { capitalize, fold, parseMoneyText, parseNumberText } from "@/lib/project/parse";
import type { LineKind } from "@/lib/project/types";

export const ReportItemSchema = z
  .object({
    kind: z.enum(["fixed", "deliverable", "hours", "extra", "expense", "unknown"]),
    person: z.string().max(80).nullable(),
    deliverable: z.string().max(120).nullable(),
    hours: z.string().max(12).nullable(),
    amount: z.string().max(20).nullable(),
    urgent: z.boolean(),
    duplicateHint: z.boolean(),
    alreadyPaid: z.boolean(),
    description: z.string().max(120).nullable(),
    text: z.string().max(200),
  })
  .strict();

export type ReportItem = z.infer<typeof ReportItemSchema>;

export function readItems(raw: unknown): ReportItem[] {
  const parsed = z.array(ReportItemSchema).max(40).safeParse(raw);
  return parsed.success ? parsed.data : [];
}

type Person = { name: string };

const CUE_FIXED = /\b(mes fijo|su fijo|fijo mensual|sueldo|mensualidad|cerr\w* (su|el) mes|su mes)\b/;
const CUE_HOURS = /\b(horas?|hrs?|hs)\b/;
const CUE_EXTRA = /\b(extras?|adicional(es)?|bono|plus)\b/;
const CUE_DELIVERABLE =
  /\b(entreg\w*|entregable|hito|avance|termin\w*|complet\w*|finaliz\w*|disen\w*|maqueta|modulo)\b/;
const CUE_EXPENSE =
  /\b(pagamos|pague|pagado|pagada|abonamos|gastamos|gaste|compramos|gasto|hosting|dominio|servidor|licencia|suscripcion|proveedor|factura|aws|vercel|cloud)\b/;
const PAID_VERB = /\b(pagamos|pague|pagado|pagada|abonamos|gastamos|gaste|compramos|se pago|cancelamos)\b/;
const PERSON_VERB = /\b(entreg\w*|cerr\w*|report\w*|trabaj\w*|hiz\w*|termin\w*|complet\w*|pas[oó]|subi\w*|envi\w*)\b/;
const REPORT_CUES =
  /\b(entreg\w*|entregable|cerr\w* (su|el) mes|mes fijo|report\w*|horas?|extras?|liquid\w*)\b/;

const STOPWORDS = new Set([
  "el", "la", "los", "las", "un", "una", "y", "e", "hoy", "ayer", "se", "ademas", "tambien",
  "pagamos", "hosting", "reporte", "liquida", "liquidacion", "equipo", "mes", "este", "esta",
  "nosotros", "yo", "por", "para", "con", "del", "de", "en",
]);

function memberMatch(piece: string, people: Person[]): Person[] {
  const f = ` ${fold(piece).replace(/[^a-z0-9ñ\s]/g, " ")} `;
  return people.filter((p) => {
    const full = fold(p.name).replace(/[^a-z0-9ñ\s]/g, " ").trim();
    const first = full.split(/\s+/)[0];
    return f.includes(` ${full} `) || (first.length >= 3 && f.includes(` ${first} `));
  });
}

/** Palabra con mayúscula al inicio que podría ser el nombre de alguien. */
function namedCandidate(piece: string): string | null {
  const m = /^([A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,})\b/.exec(piece.trim());
  if (!m) return null;
  return STOPWORDS.has(fold(m[1])) ? null : m[1];
}

type Money = { amount: string; index: number; end: number; currency: boolean };

function moneyIn(piece: string): Money[] {
  const out: Money[] = [];
  const re = /(usd|usdt|us\$|\$)?\s*(\d+(?:[.,]\d+)*)\s*(usd|usdt|d[oó]lares)?/gi;
  for (const m of piece.matchAll(re)) {
    const amount = parseMoneyText(m[2]);
    if (!amount) continue;
    const index = (m.index ?? 0) + m[0].indexOf(m[2]);
    out.push({ amount, index, end: index + m[2].length, currency: Boolean(m[1] || m[3]) });
  }
  return out;
}

function hoursIn(piece: string): { hours: string | null; index: number; end: number } | null {
  const m = /(\d+(?:[.,]\d+)?)\s*(?:h\b|hs\b|hrs?\b|horas?\b)/i.exec(piece);
  if (m) {
    const index = m.index ?? 0;
    return { hours: parseNumberText(m[1]), index, end: index + m[1].length };
  }
  return CUE_HOURS.test(fold(piece)) ? { hours: null, index: -1, end: -1 } : null;
}

function deliverableName(piece: string): string | null {
  const m =
    /\b(?:entreg[oó]|entregaron|termin[oó]|complet[oó]|finaliz[oó])\s+(?:el|la|los|las|un|una|su|sus)?\s*(.+?)(?:\s+(?:de|por)\s+(?:usd|usdt|us\$|\$)?\s*\d.*)?$/i.exec(
      piece,
    );
  if (!m) return null;
  const name = m[1].replace(/[.,;:!?]+$/, "").trim();
  if (!name || /^(entregables?|su parte|lo suyo)$/i.test(name)) return null;
  return name.slice(0, 120);
}

function expenseDescription(piece: string, money: Money | undefined): string | null {
  const tail = money ? piece.slice(money.end) : piece;
  const m = /^\s*(?:usd|usdt|d[oó]lares)?\s*(?:de|en|por|para)\s+(.+)$/i.exec(tail);
  const text = (m ? m[1] : tail)
    .replace(/^(y|e)\s+/i, "")
    .replace(/\b(pagamos|pagué|pague|gastamos|abonamos|compramos)\b/gi, "")
    .replace(/[.,;:!?]+$/, "")
    .trim();
  return text ? capitalize(text).slice(0, 120) : null;
}

function splitPieces(text: string, people: Person[]): string[] {
  const clauses = text
    .replace(/\r/g, "")
    .split(/\s*(?:[;\n]+|,\s+|\.\s+(?=[A-ZÁÉÍÓÚÑ¿¡]))\s*/)
    .map((c) => c.replace(/^(y|e|además|ademas|también|tambien)\s+/i, "").trim())
    .filter(Boolean);
  const pieces: string[] = [];
  for (const clause of clauses) {
    const parts = clause.split(/\s+(?:y|e|más|mas|además|ademas|también|tambien|\+)\s+/i);
    let current = "";
    for (const part of parts) {
      const f = fold(part);
      const standalone =
        memberMatch(part, people).length > 0 ||
        CUE_EXTRA.test(f) ||
        CUE_HOURS.test(f) ||
        CUE_FIXED.test(f) ||
        (CUE_EXPENSE.test(f) && moneyIn(part).length > 0);
      if (!current) current = part;
      else if (standalone) {
        pieces.push(current);
        current = part;
      } else current = `${current} y ${part}`;
    }
    if (current) pieces.push(current);
  }
  return pieces;
}

/** Lectura determinística. Lo que no entiende queda en `unparsed`. */
export function parseReport(text: string, people: Person[]): { items: ReportItem[]; unparsed: string[] } {
  const items: ReportItem[] = [];
  const unparsed: string[] = [];
  let lastPerson: string | null = null;

  for (const piece of splitPieces(text, people)) {
    const f = fold(piece);
    const hits = memberMatch(piece, people);
    const money = moneyIn(piece);
    const hours = hoursIn(piece);

    let person: string | null = hits.length === 1 ? hits[0].name : null;
    const candidate = person ? null : namedCandidate(piece);

    let kind: LineKind = "unknown";
    if (!person && !(candidate && PERSON_VERB.test(f)) && CUE_EXPENSE.test(f)) kind = "expense";
    else if (hours) kind = "hours";
    else if (CUE_EXTRA.test(f)) kind = "extra";
    else if (CUE_FIXED.test(f)) kind = "fixed";
    else if (CUE_DELIVERABLE.test(f)) kind = "deliverable";

    if (!person && kind !== "expense") {
      if (candidate && PERSON_VERB.test(f)) person = candidate;
      else if (lastPerson && kind !== "unknown") person = lastPerson;
    }

    if (kind === "unknown" && !person) {
      if (f.split(/\s+/).length >= 2) unparsed.push(piece.slice(0, 160));
      continue;
    }

    const amounts = money.filter((m) => !hours || m.index !== hours.index);
    const amount =
      kind === "hours"
        ? (amounts.find((m) => m.currency)?.amount ?? null)
        : (amounts.find((m) => m.currency)?.amount ?? amounts[0]?.amount ?? null);

    items.push({
      kind,
      person: kind === "expense" ? null : person,
      deliverable: kind === "deliverable" ? deliverableName(piece) : null,
      hours: kind === "hours" ? (hours?.hours ?? null) : null,
      amount,
      urgent: /\burgente\b/.test(f),
      duplicateHint: /\bduplicad\w*\b/.test(f),
      alreadyPaid: kind === "expense" && PAID_VERB.test(f),
      description: kind === "expense" ? expenseDescription(piece, amounts[0]) : null,
      text: piece.slice(0, 200),
    });
    if (person && hits.length === 1) lastPerson = person;
  }
  return { items, unparsed };
}

/**
 * ¿El mensaje es un reporte para liquidar? Debe nombrar a alguien del equipo
 * del proyecto y traer una señal de trabajo hecho (entregó, horas, extra…).
 */
export function looksLikeReport(text: string, people: Person[]): boolean {
  const f = fold(text);
  if (/^\s*(reporte|liquida|liquidacion)\b/.test(f)) return true;
  return memberMatch(text, people).length > 0 && REPORT_CUES.test(f);
}
