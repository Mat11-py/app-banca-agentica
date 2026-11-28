"use client";

import { useState } from "react";
import {
  CircleCheck,
  CircleExclamationPoint,
  CircleQuestionMark,
  Sparkles,
} from "lucide-react";

type Tone = "ok" | "warn" | "danger";

export function ReglasClient() {
  const [text, setText] = useState(
    "40% nómina, 15% impuestos, 10% operación. Solo pagar a colaboradores registrados. Fuera de nómina pedir permiso arriba de 500 USDT.",
  );
  const [result, setResult] = useState<{
    rules?: unknown;
    ambiguities?: string[];
    summaryCards?: Array<{ title: string; lines: string[] }>;
  } | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: Tone } | null>(
    null,
  );
  const [busy, setBusy] = useState<null | "interpret" | "confirm">(null);

  async function interpret() {
    setBusy("interpret");
    setNotice(null);
    try {
      const res = await fetch("/api/rules/interpret", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No pude interpretar tus reglas.");
      setResult(data);
    } catch (err) {
      setNotice({
        text:
          err instanceof Error
            ? err.message
            : "No pude interpretar tus reglas. Prueba de nuevo.",
        tone: "danger",
      });
    } finally {
      setBusy(null);
    }
  }

  async function confirm() {
    if (!result?.rules) return;
    if (result.ambiguities?.length) {
      setNotice({
        text: "Antes de activar, aclara los puntos marcados abajo en el texto y vuelve a interpretar.",
        tone: "warn",
      });
      return;
    }
    setBusy("confirm");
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
      if (!res.ok) throw new Error(data.error || "No pude activar tus reglas.");
      setNotice({
        text: "Reglas activadas. Se aplican desde la próxima corrida de pagos.",
        tone: "ok",
      });
    } catch (err) {
      setNotice({
        text: `${err instanceof Error ? err.message : "No pude activar tus reglas."} Tus reglas anteriores siguen vigentes; prueba de nuevo.`,
        tone: "danger",
      });
    } finally {
      setBusy(null);
    }
  }

  const hasAmbiguities = Boolean(result?.ambiguities?.length);

  return (
    <div className="page-stack mx-auto max-w-2xl">
      <header className="page-header">
        <h1 className="page-title">Reglas de tesorería</h1>
        <p className="page-lede">
          Escribe en lenguaje natural. Interpretamos, tú confirmas antes de
          activar.
        </p>
      </header>

      <section className="surface-raise grid gap-4 p-5 sm:p-6">
        <label className="field">
          <span className="font-medium">Tus reglas</span>
          <textarea
            className="field-textarea"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setResult(null);
            }}
            aria-describedby="reglas-hint"
          />
          <span id="reglas-hint" className="field-hint">
            Porcentajes por sobre, a quién se puede pagar y desde qué monto
            pides permiso.
          </span>
        </label>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={interpret}
            disabled={busy !== null || !text.trim()}
            aria-busy={busy === "interpret"}
            className={result?.rules ? "btn-secondary gap-2" : "btn-primary gap-2"}
          >
            <Sparkles aria-hidden className="size-4" strokeWidth={1.75} />
            {busy === "interpret" ? "Interpretando…" : "Interpretar"}
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={busy !== null || !result?.rules || hasAmbiguities}
            aria-busy={busy === "confirm"}
            className={result?.rules ? "btn-primary" : "btn-secondary"}
          >
            {busy === "confirm" ? "Activando…" : "Confirmar y activar"}
          </button>
        </div>
      </section>

      {notice ? (
        <div
          className="notice"
          data-tone={notice.tone}
          role={notice.tone === "danger" ? "alert" : "status"}
        >
          {notice.tone === "ok" ? (
            <CircleCheck aria-hidden />
          ) : (
            <CircleExclamationPoint aria-hidden />
          )}
          <p>{notice.text}</p>
        </div>
      ) : null}

      {hasAmbiguities ? (
        <div className="notice" data-tone="warn">
          <CircleQuestionMark aria-hidden />
          <div>
            <p className="font-medium">Necesito que me aclares</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-4">
              {result!.ambiguities!.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      {result?.summaryCards?.length ? (
        <section aria-labelledby="entendi-title" className="grid gap-3">
          <h2 id="entendi-title" className="section-title">
            Así lo entendí
          </h2>
          {result.summaryCards.map((c) => (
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
