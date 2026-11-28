"use client";

import { useState } from "react";

export function ReglasClient() {
  const [text, setText] = useState(
    "40% nómina, 15% impuestos, 10% operación. Solo pagar a colaboradores registrados. Fuera de nómina pedir permiso arriba de 500 USD.",
  );
  const [result, setResult] = useState<{
    rules?: unknown;
    ambiguities?: string[];
    summaryCards?: Array<{ title: string; lines: string[] }>;
  } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function interpret() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/rules/interpret", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo interpretar");
      setResult(data);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!result?.rules) return;
    if (result.ambiguities?.length) {
      setMessage("Resolvé las aclaraciones antes de activar.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/rules/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawText: text,
          rules: result.rules,
          ambiguities: result.ambiguities ?? [],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo activar");
      setMessage("Reglas activadas.");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-stack mx-auto max-w-2xl">
      <header className="page-header">
        <h1 className="page-title">Reglas de tesorería</h1>
        <p className="page-lede">
          Escribí en lenguaje natural. Interpretamos, vos confirmás antes de
          activar.
        </p>
      </header>

      <label className="field">
        Escribí tus reglas
        <textarea
          className="min-h-40 w-full rounded-[14px] border border-line bg-white px-3.5 py-3 leading-relaxed focus:border-primary/40 focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--primary)_16%,transparent)] focus:outline-none"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={interpret}
          disabled={busy}
          className="btn-primary"
        >
          Interpretar
        </button>
        <button
          type="button"
          onClick={confirm}
          disabled={busy || !result?.rules}
          className="btn-secondary"
        >
          Confirmar y activar
        </button>
      </div>

      {message ? (
        <p className="text-sm text-primary-ink">{message}</p>
      ) : null}

      {result?.summaryCards?.map((c) => (
        <div
          key={c.title}
          className="rounded-[14px] border border-primary-line bg-primary-tint p-4 text-sm"
        >
          <p className="font-medium text-primary-ink">
            Así lo entendí · {c.title}
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-4 text-primary-ink/90">
            {c.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      ))}

      {result?.ambiguities && result.ambiguities.length > 0 ? (
        <div className="rounded-[14px] border border-warn/40 bg-warn-soft p-4 text-sm text-warn-ink">
          <p className="font-medium">Necesito que me aclares</p>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            {result.ambiguities.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
