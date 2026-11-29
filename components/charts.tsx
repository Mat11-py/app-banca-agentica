import { ArrowRight } from "lucide-react";
import { d, formatMoney } from "@/lib/money";

/**
 * Gráficos funcionales. Siempre reciben datos del sistema (o los sintéticos de la demo).
 * Los anchos se calculan con decimales exactos; no hay cifras decorativas.
 */

function pct(part: string, total: string): string {
  const t = d(total);
  if (t.lte(0)) return "0%";
  const value = d(part).div(t).mul(100);
  const clamped = value.lt(0) ? d("0") : value.gt(100) ? d("100") : value;
  return `${clamped.toFixed(2)}%`;
}

function share(part: string, total: string): string {
  const t = d(total);
  if (t.lte(0)) return "0";
  return d(part).div(t).mul(100).toFixed(0);
}

export const COLORS = {
  reserve: "#5b1bcc",
  commitment: "#b45309",
  available: "#0f7a55",
  payroll: "#5b1bcc",
  taxes: "#b45309",
  operations: "#9b7be0",
  free: "#12c98f",
} as const;

export type Cash = {
  currency: string;
  saldo: string;
  reservas: string;
  compromisos: string;
  disponible: string;
};

/** Saldo = reservas + compromisos + disponible. Deja claro que saldo no es liquidez. */
export function CashBar({ cash }: { cash: Cash }) {
  const parts = [
    { key: "Reservas", value: cash.reservas, color: COLORS.reserve },
    { key: "Compromisos", value: cash.compromisos, color: COLORS.commitment },
    { key: "Disponible", value: cash.disponible, color: COLORS.available },
  ];
  // Si reservas + compromisos superan el saldo, la barra se normaliza al mayor de los dos.
  const sum = parts.reduce((acc, p) => acc.plus(d(p.value)), d("0"));
  const base = sum.gt(d(cash.saldo)) ? sum.toFixed(2) : cash.saldo;
  return (
    <div>
      <div
        className="bar"
        role="img"
        aria-label={`Saldo ${formatMoney(cash.saldo, cash.currency)}: ${parts
          .map((p) => `${p.key} ${formatMoney(p.value, cash.currency)}`)
          .join(", ")}`}
      >
        {parts.map((p) => (
          <span key={p.key} style={{ width: pct(p.value, base), background: p.color }} />
        ))}
      </div>
      <ul className="legend mt-3">
        {parts.map((p) => (
          <li key={p.key}>
            <i style={{ background: p.color }} />
            {p.key} <span className="money font-medium text-ink">{formatMoney(p.value, cash.currency)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export type Slice = { envelope: string; amount: string; currency: string };

const ENVELOPE_META: Record<string, { label: string; color: string }> = {
  payroll: { label: "Nómina", color: COLORS.payroll },
  taxes: { label: "Impuestos", color: COLORS.taxes },
  operations: { label: "Operación", color: COLORS.operations },
  free: { label: "Libre", color: COLORS.free },
};

export function sumSlices(slices: Slice[]): Slice[] {
  const order = ["payroll", "taxes", "operations", "free"];
  return order.map((envelope) => ({
    envelope,
    currency: slices[0]?.currency ?? "USDT",
    amount: slices
      .filter((s) => s.envelope === envelope)
      .reduce((acc, s) => acc.plus(d(s.amount)), d("0"))
      .toFixed(2),
  }));
}

/** Cómo se repartió un ingreso entre sobres. */
export function DistributionBar({
  slices,
  showPercent = false,
}: {
  slices: Slice[];
  showPercent?: boolean;
}) {
  const grouped = sumSlices(slices);
  const total = grouped.reduce((acc, s) => acc.plus(d(s.amount)), d("0")).toFixed(2);
  const currency = grouped[0]?.currency ?? "USDT";
  return (
    <div>
      <div
        className="bar"
        role="img"
        aria-label={`Distribución de ${formatMoney(total, currency)}: ${grouped
          .map((s) => `${ENVELOPE_META[s.envelope].label} ${formatMoney(s.amount, currency)}`)
          .join(", ")}`}
      >
        {grouped.map((s) => (
          <span
            key={s.envelope}
            style={{ width: pct(s.amount, total), background: ENVELOPE_META[s.envelope].color }}
          />
        ))}
      </div>
      <ul className="legend mt-3">
        {grouped.map((s) => (
          <li key={s.envelope}>
            <i style={{ background: ENVELOPE_META[s.envelope].color }} />
            {ENVELOPE_META[s.envelope].label}{" "}
            <span className="money font-medium text-ink">{formatMoney(s.amount, currency)}</span>
            {showPercent ? <span> · {share(s.amount, total)}%</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Presupuesto mensual de pagos: comprometido frente al tope. */
export function BudgetMeter({
  used,
  cap,
  currency,
}: {
  used: string;
  cap: string | null;
  currency: string;
}) {
  if (!cap) {
    return (
      <p className="text-sm text-muted-foreground">
        Sin presupuesto mensual definido. Puedes fijarlo en Reglas.
      </p>
    );
  }
  const over = d(used).gt(d(cap));
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-muted-foreground">Presupuesto del mes</span>
        <span className="money font-medium text-ink">
          {formatMoney(used, currency)} de {formatMoney(cap, currency)}
        </span>
      </div>
      <div
        className="bar bar-thin mt-2"
        role="img"
        aria-label={`Presupuesto usado: ${formatMoney(used, currency)} de ${formatMoney(cap, currency)}`}
      >
        <span
          style={{ width: pct(used, cap), background: over ? "#b42318" : COLORS.reserve }}
        />
      </div>
    </div>
  );
}

/** Diagrama 01: del ingreso a los pagos. */
export function FlowDiagram({
  currency,
  ingreso,
  reservas,
  compromisos,
  disponible,
  pagos,
}: {
  currency: string;
  ingreso: string;
  reservas: string;
  compromisos: string;
  disponible: string;
  pagos: string;
}) {
  const steps = [
    { title: "Ingreso", value: ingreso, hint: "Lo que entró este mes" },
    { title: "Reservas", value: reservas, hint: "Impuestos y operación", sign: "−" },
    { title: "Compromisos", value: compromisos, hint: "Obligaciones y pagos en curso", sign: "−" },
    { title: "Disponible", value: disponible, hint: "Saldo − reservas − compromisos", strong: true },
    { title: "Pagos", value: pagos, hint: "Preparados esta corrida" },
  ];
  return (
    <ol className="grid gap-2">
      {steps.map((s, i) => (
        <li key={s.title} className="flex items-center gap-3">
          <div
            className={`flex-1 rounded-[12px] border px-3.5 py-2.5 ${
              s.strong ? "border-primary-line bg-primary-tint" : "border-line bg-white"
            }`}
          >
            <p className="text-xs text-muted-foreground">{s.title}</p>
            <p className="money text-base font-semibold text-ink">
              {s.sign ? `${s.sign} ` : ""}
              {formatMoney(s.value, currency)}
            </p>
            <p className="text-xs text-muted-foreground">{s.hint}</p>
          </div>
          {i < steps.length - 1 ? (
            <ArrowRight aria-hidden className="size-4 shrink-0 rotate-90 text-muted-foreground sm:rotate-0" />
          ) : null}
        </li>
      ))}
    </ol>
  );
}

/** Diagrama 03: quién decide qué. */
export function DecisionDiagram() {
  const steps = [
    { title: "Tu solicitud", text: "Escribes lo que necesitas." },
    { title: "La IA interpreta", text: "Entiende la frase. No decide nada." },
    { title: "Las reglas validan", text: "El motor del sistema permite o bloquea." },
    { title: "Tú autorizas", text: "Ves importe, comisión y total exactos." },
    { title: "Belo ejecuta", text: "Pide su propia aprobación en su app." },
  ];
  return (
    <ol className="grid gap-2">
      {steps.map((s, i) => (
        <li key={s.title} className="flex items-start gap-3">
          <span
            className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold ${
              i === 2 ? "bg-primary text-primary-foreground" : "bg-neutral-soft text-ink"
            }`}
            style={i === 2 ? undefined : { background: "#eef0f3" }}
          >
            {i + 1}
          </span>
          <div>
            <p className="text-sm font-medium text-ink">{s.title}</p>
            <p className="text-sm text-muted-foreground">{s.text}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

export type StateCounts = {
  done: number;
  pending: number;
  blocked: number;
  rejected: number;
};

const STATE_META = [
  { key: "done", label: "Completadas", color: "#0f7a55" },
  { key: "pending", label: "Pendientes", color: "#5b1bcc" },
  { key: "blocked", label: "Bloqueadas", color: "#b42318" },
  { key: "rejected", label: "Rechazadas", color: "#8b919b" },
] as const;

/** Diagrama 04: estado de las operaciones. */
export function StateBars({ counts }: { counts: StateCounts }) {
  const total = counts.done + counts.pending + counts.blocked + counts.rejected;
  return (
    <div>
      <div
        className="bar"
        role="img"
        aria-label={STATE_META.map((m) => `${m.label}: ${counts[m.key]}`).join(", ")}
      >
        {STATE_META.map((m) => (
          <span
            key={m.key}
            style={{
              width: total === 0 ? "0%" : `${((counts[m.key] / total) * 100).toFixed(2)}%`,
              background: m.color,
            }}
          />
        ))}
      </div>
      <ul className="legend mt-3">
        {STATE_META.map((m) => (
          <li key={m.key}>
            <i style={{ background: m.color }} />
            {m.label} <span className="money font-medium text-ink">{counts[m.key]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Diagrama de pasos genérico, con el mismo estilo que DecisionDiagram. */
export function StepDiagram({
  steps,
  highlight,
}: {
  steps: Array<{ title: string; text: string }>;
  highlight?: number;
}) {
  return (
    <ol className="grid gap-2">
      {steps.map((s, i) => (
        <li key={s.title} className="flex items-start gap-3">
          <span
            className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold ${
              i === highlight ? "bg-primary text-primary-foreground" : "text-ink"
            }`}
            style={i === highlight ? undefined : { background: "#eef0f3" }}
          >
            {i + 1}
          </span>
          <div>
            <p className="text-sm font-medium text-ink">{s.title}</p>
            <p className="text-sm text-muted-foreground">{s.text}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Saldo repartido entre lo comprometido, lo reservado, lo protegido y el excedente. */
export function LiquidityBar({
  currency,
  committed,
  reserves,
  protectedAmount,
  surplus,
}: {
  currency: string;
  committed: string;
  reserves: string;
  protectedAmount: string;
  surplus: string;
}) {
  const parts = [
    { key: "Comprometido", value: committed, color: COLORS.commitment },
    { key: "Reservas", value: reserves, color: COLORS.reserve },
    { key: "Protegido", value: protectedAmount, color: "#8b919b" },
    { key: "Excedente", value: surplus, color: COLORS.available },
  ];
  const total = parts.reduce((acc, p) => acc.plus(d(p.value)), d("0")).toFixed(2);
  return (
    <div>
      <div
        className="bar"
        role="img"
        aria-label={parts.map((p) => `${p.key} ${formatMoney(p.value, currency)}`).join(", ")}
      >
        {parts.map((p) => (
          <span key={p.key} style={{ width: pct(p.value, total), background: p.color }} />
        ))}
      </div>
      <ul className="legend mt-3">
        {parts.map((p) => (
          <li key={p.key}>
            <i style={{ background: p.color }} />
            {p.key} <span className="money font-medium text-ink">{formatMoney(p.value, currency)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
