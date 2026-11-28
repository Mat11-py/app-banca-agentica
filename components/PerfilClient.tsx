"use client";

import { useState } from "react";
import { CircleCheck, CircleExclamationPoint, Info } from "lucide-react";

type Tone = "ok" | "warn" | "danger";

const FIELDS = [
  { key: "agencyName", label: "Nombre de la agencia", autoComplete: "organization" },
  { key: "financeOwner", label: "Responsable de finanzas", autoComplete: "name" },
  { key: "baseCountry", label: "País base", autoComplete: "country-name" },
  {
    key: "teamSize",
    label: "Tamaño del equipo",
    inputMode: "numeric",
    hint: "Cantidad de personas a las que pagas cada mes.",
  },
  {
    key: "clients",
    label: "Clientes",
    hint: "Separados por coma. Los usamos para etiquetar cobros.",
  },
] as const;

export function PerfilClient({
  initial,
}: {
  initial: {
    agencyName: string;
    financeOwner: string;
    baseCountry: string;
    teamSize: string;
    clients: string;
  };
}) {
  const [form, setForm] = useState(initial);
  const [notice, setNotice] = useState<{ text: string; tone: Tone } | null>(
    null,
  );
  const [busy, setBusy] = useState<null | "save" | "suggest">(null);
  const [suggestion, setSuggestion] = useState<{
    summaryCards?: Array<{ title: string; lines: string[] }>;
  } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy("save");
    setNotice(null);
    try {
      const res = await fetch("/api/agency/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agencyName: form.agencyName,
          financeOwner: form.financeOwner,
          baseCountry: form.baseCountry,
          teamSize: form.teamSize,
          clients: form.clients
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No pude guardar el perfil.");
      setNotice({ text: "Perfil guardado.", tone: "ok" });
    } catch (err) {
      setNotice({
        text: `${err instanceof Error ? err.message : "No pude guardar el perfil."} Revisa los datos y prueba de nuevo.`,
        tone: "danger",
      });
    } finally {
      setBusy(null);
    }
  }

  async function suggest() {
    setBusy("suggest");
    setNotice(null);
    try {
      const res = await fetch("/api/rules/suggest", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No pude sugerir reglas.");
      setSuggestion(data);
      setNotice({
        text: "Sugerencia lista. Revisa impuestos con tu contador antes de activarla en Reglas.",
        tone: "warn",
      });
    } catch (err) {
      setNotice({
        text: `${err instanceof Error ? err.message : "No pude sugerir reglas."} Guarda el perfil completo y prueba de nuevo.`,
        tone: "danger",
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="page-stack mx-auto max-w-2xl">
      <header className="page-header">
        <h1 className="page-title">Perfil de la agencia</h1>
        <p className="page-lede">
          Datos para sugerir reglas y etiquetar cobros por cliente.
        </p>
      </header>

      <form onSubmit={save} className="surface-raise grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
        {FIELDS.map((f) => (
          <label
            key={f.key}
            className={[
              "field",
              f.key === "clients" || f.key === "agencyName" ? "sm:col-span-2" : "",
            ].join(" ")}
          >
            <span className="font-medium">{f.label}</span>
            <input
              className="field-input"
              value={form[f.key]}
              onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
              inputMode={"inputMode" in f ? f.inputMode : undefined}
              autoComplete={"autoComplete" in f ? f.autoComplete : "off"}
              aria-describedby={"hint" in f ? `perfil-${f.key}-hint` : undefined}
            />
            {"hint" in f ? (
              <span id={`perfil-${f.key}-hint`} className="field-hint">
                {f.hint}
              </span>
            ) : null}
          </label>
        ))}
        <div className="flex flex-wrap gap-2 pt-1 sm:col-span-2">
          <button
            type="submit"
            disabled={busy !== null}
            aria-busy={busy === "save"}
            className="btn-primary"
          >
            {busy === "save" ? "Guardando…" : "Guardar perfil"}
          </button>
          <button
            type="button"
            onClick={suggest}
            disabled={busy !== null}
            aria-busy={busy === "suggest"}
            className="btn-secondary"
          >
            {busy === "suggest" ? "Pensando reglas…" : "Sugerir reglas de tesorería"}
          </button>
        </div>
      </form>

      {notice ? (
        <div
          className="notice"
          data-tone={notice.tone}
          role={notice.tone === "danger" ? "alert" : "status"}
        >
          {notice.tone === "ok" ? (
            <CircleCheck aria-hidden />
          ) : notice.tone === "warn" ? (
            <Info aria-hidden />
          ) : (
            <CircleExclamationPoint aria-hidden />
          )}
          <p>{notice.text}</p>
        </div>
      ) : null}

      {suggestion?.summaryCards?.length ? (
        <section aria-labelledby="sugerencia-title" className="grid gap-3">
          <h2 id="sugerencia-title" className="section-title">
            Así lo sugeriría
          </h2>
          {suggestion.summaryCards.map((c) => (
            <div key={c.title} className="surface p-4 text-sm">
              <p className="font-medium text-ink">{c.title}</p>
              <ul className="mt-2 list-disc space-y-1 pl-4 text-muted-foreground">
                {c.lines.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}
