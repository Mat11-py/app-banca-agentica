"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export type SetupCollaborator = {
  id: string;
  name: string;
  country: string | null;
  currency: string;
};

export type SetupCurrent = {
  name: string;
  clientName: string;
  budget: string;
  targetMarginPct: string;
  members: Array<{
    collaboratorId: string;
    payModel: string;
    rate: string;
    deliverables: Array<{ name: string; amount: string }>;
  }>;
};

const MODELS = [
  { value: "none", label: "No participa" },
  { value: "fixed_monthly", label: "Fijo mensual" },
  { value: "per_deliverable", label: "Por entregable" },
  { value: "hourly", label: "Por hora" },
  { value: "deliverables_extras", label: "Entregables y extras" },
];

type Row = { payModel: string; rate: string; deliverables: string };

function toLines(list: Array<{ name: string; amount: string }>): string {
  return list.map((x) => `${x.name} = ${x.amount}`).join("\n");
}

function parseLines(text: string): Array<{ name: string; amount: string }> {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [name, amount] = l.split(/=|:/).map((x) => x.trim());
      return { name: name ?? "", amount: (amount ?? "").replace(",", ".") };
    });
}

/**
 * Configuración mínima del proyecto activo: datos y modalidad de cada persona.
 * No crea personas nuevas (eso vive en Pagos → Equipo) ni varios proyectos.
 */
export function ProjectSetup({
  collaborators,
  current,
  onDone,
}: {
  collaborators: SetupCollaborator[];
  current: SetupCurrent | null;
  onDone?: () => void;
}) {
  const router = useRouter();
  const [form, setForm] = useState({
    name: current?.name ?? "",
    clientName: current?.clientName ?? "",
    budget: current?.budget ?? "",
    targetMarginPct: current?.targetMarginPct ?? "30",
  });
  const [rows, setRows] = useState<Record<string, Row>>(() =>
    Object.fromEntries(
      collaborators.map((c) => {
        const m = current?.members.find((x) => x.collaboratorId === c.id);
        return [
          c.id,
          { payModel: m?.payModel ?? "none", rate: m?.rate ?? "", deliverables: toLines(m?.deliverables ?? []) },
        ];
      }),
    ),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/project", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          budget: form.budget.replace(",", "."),
          targetMarginPct: form.targetMarginPct.replace(",", "."),
          members: collaborators.map((c) => {
            const r = rows[c.id];
            const usesList = r.payModel === "per_deliverable" || r.payModel === "deliverables_extras";
            return {
              collaboratorId: c.id,
              payModel: r.payModel,
              ...(r.payModel !== "none" && r.rate.trim() ? { rate: r.rate.trim().replace(",", ".") } : {}),
              ...(usesList ? { deliverables: parseLines(r.deliverables) } : {}),
            };
          }),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`${data.error ?? "No pude guardar el proyecto."} ${data.nextAction ?? ""}`.trim());
      router.refresh();
      onDone?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pude guardar el proyecto.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="flex flex-col gap-7" onSubmit={save}>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="field">
          <span className="font-medium">Proyecto</span>
          <input className="field-input" required maxLength={80} value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Portal Web" />
        </label>
        <label className="field">
          <span className="font-medium">Cliente</span>
          <input className="field-input" required maxLength={80} value={form.clientName}
            onChange={(e) => setForm({ ...form, clientName: e.target.value })} placeholder="Acme Corp" />
          <span className="field-hint">Se usa para reconocer sus cobros en Belo.</span>
        </label>
        <label className="field">
          <span className="font-medium">Presupuesto del proyecto</span>
          <input className="field-input" required inputMode="decimal" value={form.budget}
            onChange={(e) => setForm({ ...form, budget: e.target.value })} placeholder="10000" />
        </label>
        <label className="field">
          <span className="font-medium">Margen objetivo (%)</span>
          <input className="field-input" required inputMode="decimal" value={form.targetMarginPct}
            onChange={(e) => setForm({ ...form, targetMarginPct: e.target.value })} />
        </label>
      </div>

      <section className="flex flex-col gap-4">
        <p className="section-title">Equipo del proyecto</p>
        {collaborators.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Primero registra a tu equipo en Pagos → Equipo.
          </p>
        ) : null}
        {collaborators.map((c) => {
          const r = rows[c.id];
          const usesList = r.payModel === "per_deliverable" || r.payModel === "deliverables_extras";
          const set = (patch: Partial<Row>) => setRows({ ...rows, [c.id]: { ...r, ...patch } });
          return (
            <div key={c.id} className="surface grid gap-3 p-4 sm:grid-cols-3">
              <p className="text-sm font-medium text-ink sm:col-span-3">
                {c.name}
                {c.country ? <span className="text-muted-foreground"> · {c.country}</span> : null}
              </p>
              <label className="field">
                <span className="font-medium">Modalidad</span>
                <select className="field-input" value={r.payModel} onChange={(e) => set({ payModel: e.target.value })}>
                  {MODELS.map((m) => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                </select>
              </label>
              {r.payModel !== "none" ? (
                <label className="field">
                  <span className="font-medium">
                    {r.payModel === "hourly" ? `Tarifa por hora (${c.currency})` : r.payModel === "fixed_monthly" ? `Fijo mensual (${c.currency})` : `Importe de referencia (${c.currency})`}
                  </span>
                  <input className="field-input" inputMode="decimal" value={r.rate}
                    onChange={(e) => set({ rate: e.target.value })} />
                </label>
              ) : null}
              {usesList ? (
                <label className="field sm:col-span-3">
                  <span className="font-medium">Entregables pactados</span>
                  <textarea className="field-textarea min-h-20" value={r.deliverables}
                    onChange={(e) => set({ deliverables: e.target.value })}
                    placeholder={"Uno por línea: Diseño UX = 1200"} />
                </label>
              ) : null}
            </div>
          );
        })}
      </section>

      {error ? <p role="alert" className="notice" data-tone="danger">{error}</p> : null}
      <div>
        <button type="submit" className="btn-primary" disabled={busy} aria-busy={busy}>
          {busy ? "Guardando…" : current ? "Guardar cambios" : "Crear proyecto"}
        </button>
      </div>
    </form>
  );
}
