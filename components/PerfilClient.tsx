"use client";

import { useState } from "react";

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
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [suggestion, setSuggestion] = useState<{
    summaryCards?: Array<{ title: string; lines: string[] }>;
  } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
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
      if (!res.ok) throw new Error(data.error || "No se pudo guardar");
      setMessage("Perfil guardado.");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  async function suggest() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/rules/suggest", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo sugerir");
      setSuggestion(data);
      setMessage(
        "Sugerencia lista. Revisá impuestos con tu contador antes de activar en Reglas.",
      );
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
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

      <form onSubmit={save} className="surface-raise grid gap-4 p-5 sm:p-6">
        {(
          [
            ["agencyName", "Nombre"],
            ["financeOwner", "Responsable de finanzas"],
            ["baseCountry", "País base"],
            ["teamSize", "Tamaño del equipo"],
            ["clients", "Clientes (separados por coma)"],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="field">
            {label}
            <input
              className="field-input"
              value={form[key]}
              onChange={(e) => setForm({ ...form, [key]: e.target.value })}
            />
          </label>
        ))}
        <div className="flex flex-wrap gap-2 pt-1">
          <button type="submit" disabled={busy} className="btn-primary">
            Guardar
          </button>
          <button
            type="button"
            onClick={suggest}
            disabled={busy}
            className="btn-secondary"
          >
            Sugerir reglas de tesorería
          </button>
        </div>
      </form>

      {message ? <p className="text-sm text-primary-ink">{message}</p> : null}

      {suggestion?.summaryCards?.map((c) => (
        <div
          key={c.title}
          className="rounded-[14px] border border-primary-line bg-primary-tint p-4 text-sm"
        >
          <p className="font-medium text-primary-ink">
            Así lo sugeriría · {c.title}
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            {c.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
