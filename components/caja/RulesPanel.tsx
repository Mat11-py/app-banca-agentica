"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { d, formatMoney } from "@/lib/money";
import type { Rules } from "@/lib/engine/rules.schema";

type Interpreted = {
  rules?: unknown;
  ambiguities?: string[];
  summaryCards?: Array<{ title: string; lines: string[] }>;
};

export function rulesSentences(rules: Rules): string[] {
  const { payroll, taxes, operations } = rules.allocation;
  const free = d("100").minus(d(payroll)).minus(d(taxes)).minus(d(operations)).toString();
  const cap = rules.limits.monthlyOutflowCap;
  return [
    `Cada ingreso se reparte en ${payroll}% nómina, ${taxes}% impuestos, ${operations}% operación y ${free}% libre.`,
    rules.destinations.onlyRegisteredCollaborators
      ? "Solo se paga a personas de tu equipo registrado."
      : "Se permite pagar a destinos fuera del equipo.",
    rules.payroll.payAgreedAmountOnly
      ? "Un pago por encima de lo pactado necesita tu permiso."
      : "Se permiten importes distintos a lo pactado.",
    cap
      ? `Presupuesto mensual de pagos: ${formatMoney(cap.amount, cap.currency)}. Un pago que lo exceda se bloquea.`
      : "Sin presupuesto mensual de pagos.",
  ];
}

export function RulesPanel({ rules, version }: { rules: Rules; version: number }) {
  const router = useRouter();
  const [payroll, setPayroll] = useState(rules.allocation.payroll);
  const [taxes, setTaxes] = useState(rules.allocation.taxes);
  const [operations, setOperations] = useState(rules.allocation.operations);
  const [cap, setCap] = useState(rules.limits.monthlyOutflowCap?.amount ?? "");
  const [text, setText] = useState("");
  const [result, setResult] = useState<Interpreted | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: "ok" | "danger" | "warn" } | null>(null);
  const [busy, setBusy] = useState<null | "save" | "interpret" | "confirm">(null);

  async function post(url: string, payload: unknown) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return { ok: res.ok, data: await res.json() };
  }

  async function saveValues(e: React.FormEvent) {
    e.preventDefault();
    setBusy("save");
    setNotice(null);
    const next: Rules = {
      ...rules,
      allocation: { ...rules.allocation, payroll, taxes, operations },
      limits: {
        ...rules.limits,
        monthlyOutflowCap: cap.trim()
          ? { amount: cap.trim(), currency: rules.limits.monthlyOutflowCap?.currency ?? "USDT" }
          : undefined,
      },
    };
    if (!cap.trim()) delete next.limits.monthlyOutflowCap;
    const { ok, data } = await post("/api/rules/confirm", {
      rawText: "Ajuste manual de valores",
      rules: next,
    });
    setBusy(null);
    if (!ok) {
      setNotice({
        text: `${data.error ?? "No pude activar esas reglas."} Tus reglas anteriores siguen vigentes.`,
        tone: "danger",
      });
      return;
    }
    setNotice({ text: "Reglas activadas. Se aplican desde ahora a cada pago.", tone: "ok" });
    router.refresh();
  }

  async function interpret() {
    setBusy("interpret");
    setNotice(null);
    const { ok, data } = await post("/api/rules/interpret", { text });
    setBusy(null);
    if (!ok) {
      setNotice({ text: data.error ?? "No pude interpretar tus reglas.", tone: "warn" });
      return;
    }
    setResult(data);
  }

  async function confirm() {
    if (!result?.rules || result.ambiguities?.length) return;
    setBusy("confirm");
    const { ok, data } = await post("/api/rules/confirm", {
      rawText: text,
      rules: result.rules,
      ambiguities: [],
    });
    setBusy(null);
    if (!ok) {
      setNotice({ text: `${data.error ?? "No pude activarlas."} Tus reglas anteriores siguen vigentes.`, tone: "danger" });
      return;
    }
    setResult(null);
    setText("");
    setNotice({ text: "Reglas activadas. Se aplican desde ahora a cada pago.", tone: "ok" });
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-7">
      <section>
        <p className="label-muted">Reglas vigentes{version ? ` · versión ${version}` : " · por defecto"}</p>
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-ink">
          {rulesSentences(rules).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>

      {notice ? (
        <div className="notice" data-tone={notice.tone} role={notice.tone === "danger" ? "alert" : "status"}>
          <p>{notice.text}</p>
        </div>
      ) : null}

      <form onSubmit={saveValues} className="grid gap-4">
        <p className="section-title">Ajustar valores</p>
        <div className="grid grid-cols-3 gap-3">
          {[
            ["Nómina %", payroll, setPayroll],
            ["Impuestos %", taxes, setTaxes],
            ["Operación %", operations, setOperations],
          ].map(([label, value, set]) => (
            <label key={label as string} className="field">
              <span className="font-medium">{label as string}</span>
              <input
                className="field-input"
                inputMode="decimal"
                value={value as string}
                onChange={(e) => (set as (v: string) => void)(e.target.value)}
              />
            </label>
          ))}
        </div>
        <label className="field">
          <span className="font-medium">Presupuesto mensual de pagos ({rules.limits.monthlyOutflowCap?.currency ?? "USDT"})</span>
          <input
            className="field-input"
            inputMode="decimal"
            value={cap}
            placeholder="Sin presupuesto"
            onChange={(e) => setCap(e.target.value)}
          />
          <span className="field-hint">Un pago que haga pasar este total se bloquea.</span>
        </label>
        <button type="submit" className="btn-primary" disabled={busy !== null} aria-busy={busy === "save"}>
          {busy === "save" ? "Activando…" : "Guardar y activar"}
        </button>
      </form>

      <section className="grid gap-3 border-t border-line pt-6">
        <p className="section-title">O descríbelo con tus palabras</p>
        <textarea
          className="field-textarea min-h-28"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setResult(null);
          }}
          placeholder="Ej.: 40% nómina, 15% impuestos, 15% operación. Presupuesto mensual de 3.000 USDT."
          aria-label="Reglas en lenguaje natural"
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={result?.rules ? "btn-secondary" : "btn-primary"}
            onClick={interpret}
            disabled={busy !== null || !text.trim()}
            aria-busy={busy === "interpret"}
          >
            {busy === "interpret" ? "Interpretando…" : "Interpretar"}
          </button>
          {result?.rules && !result.ambiguities?.length ? (
            <button type="button" className="btn-primary" onClick={confirm} disabled={busy !== null}>
              {busy === "confirm" ? "Activando…" : "Confirmar y activar"}
            </button>
          ) : null}
        </div>
        {result?.ambiguities?.length ? (
          <div className="notice" data-tone="warn">
            <div>
              <p className="font-medium">Necesito que aclares</p>
              <ul className="mt-1 list-disc pl-4">
                {result.ambiguities.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}
        {result?.summaryCards?.map((c) => (
          <div key={c.title} className="surface p-4 text-sm">
            <p className="font-medium text-ink">{c.title}</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-muted-foreground">
              {c.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </div>
  );
}