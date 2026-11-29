"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Question = {
  id: string;
  question: string;
  kind: "choice" | "percent" | "rewrite";
  options?: Array<{ value: string; label: string }>;
};

type Draft = {
  draftId: string | null;
  hash: string | null;
  ready: boolean;
  sentences: string[];
  questions: Question[];
  assumptions: string[];
};

/**
 * El CEO escribe sus reglas; el sistema las interpreta, pregunta lo que falta
 * y solo las activa cuando el CEO confirma exactamente lo que revisó.
 */
export function PolicyEditor({ initialText, onDone }: { initialText: string; onDone: () => void }) {
  const router = useRouter();
  const [text, setText] = useState(initialText);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<null | "interpret" | "confirm">(null);
  const [error, setError] = useState<string | null>(null);
  const [percent, setPercent] = useState<Record<string, string>>({});

  async function post(payload: unknown) {
    const res = await fetch("/api/project/policy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return { ok: res.ok, data: await res.json().catch(() => ({})) };
  }

  async function interpret(nextAnswers = answers) {
    setBusy("interpret");
    setError(null);
    const { ok, data } = await post({ action: "interpret", text, answers: nextAnswers });
    setBusy(null);
    if (!ok) {
      setError(`${data.error ?? "No pude interpretar tus reglas."} ${data.nextAction ?? ""}`.trim());
      return;
    }
    setDraft(data as Draft);
  }

  async function answer(id: string, value: string) {
    const next = { ...answers, [id]: value };
    setAnswers(next);
    await interpret(next);
  }

  async function confirm() {
    if (!draft?.ready || !draft.draftId || !draft.hash) return;
    setBusy("confirm");
    setError(null);
    const { ok, data } = await post({ action: "confirm", draftId: draft.draftId, hash: draft.hash });
    setBusy(null);
    if (!ok) {
      setError(`${data.error ?? "No pude activarla."} ${data.nextAction ?? ""} Tu política anterior sigue vigente.`.trim());
      return;
    }
    router.refresh();
    onDone();
  }

  return (
    <div className="flex flex-col gap-6">
      <label className="field">
        <span className="font-medium">Tus reglas, con tus palabras</span>
        <textarea
          className="field-textarea min-h-32"
          value={text}
          maxLength={2000}
          onChange={(e) => {
            setText(e.target.value);
            setDraft(null);
            setAnswers({});
          }}
          placeholder="Ej.: Máximo 60% del cobro en costos de equipo; apartar 15% para reserva fiscal; cualquier pago mayor a 500 USDT requiere mi aprobación."
        />
        <span className="field-hint">Nada se activa hasta que revises y confirmes la versión interpretada.</span>
      </label>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={draft?.ready ? "btn-secondary" : "btn-primary"}
          disabled={busy !== null || !text.trim()}
          aria-busy={busy === "interpret"}
          onClick={() => void interpret()}
        >
          {busy === "interpret" ? "Interpretando…" : "Interpretar"}
        </button>
        {draft?.ready ? (
          <button
            type="button"
            className="btn-primary"
            disabled={busy !== null}
            aria-busy={busy === "confirm"}
            onClick={() => void confirm()}
          >
            {busy === "confirm" ? "Activando…" : "Confirmar y activar"}
          </button>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="notice" data-tone="danger">
          {error}
        </p>
      ) : null}

      {draft ? (
        <section className="flex flex-col gap-4" aria-live="polite">
          {draft.sentences.length > 0 ? (
            <div className="surface p-4 text-sm">
              <p className="font-medium text-ink">Así la entendí</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-ink">
                {draft.sentences.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {draft.questions.length > 0 ? (
            <div className="notice" data-tone="warn">
              <div className="flex flex-col gap-4">
                <p className="font-medium">Necesito que aclares antes de activarla</p>
                {draft.questions.map((q) => (
                  <div key={q.id}>
                    <p>{q.question}</p>
                    {q.kind === "choice" && q.options ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {q.options.map((o) => (
                          <button
                            key={o.value}
                            type="button"
                            className="chip"
                            disabled={busy !== null}
                            onClick={() => void answer(q.id, o.value)}
                          >
                            {o.label}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    {q.kind === "percent" ? (
                      <form
                        className="mt-2 flex gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (percent[q.id]?.trim()) void answer(q.id, percent[q.id].trim());
                        }}
                      >
                        <input
                          className="field-input w-28"
                          inputMode="decimal"
                          aria-label={q.question}
                          value={percent[q.id] ?? ""}
                          onChange={(e) => setPercent({ ...percent, [q.id]: e.target.value })}
                          placeholder="%"
                        />
                        <button type="submit" className="btn-secondary btn-sm" disabled={busy !== null}>
                          Usar
                        </button>
                      </form>
                    ) : null}
                    {q.kind === "rewrite" ? (
                      <p className="mt-1 text-xs">Corrige el texto de arriba y vuelve a interpretarlo.</p>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {draft.assumptions.length > 0 ? (
            <div className="text-sm">
              <p className="font-medium text-ink">Lo que aplicaré si confirmas</p>
              <ul className="mt-1 list-disc space-y-1 pl-4 text-muted-foreground">
                {draft.assumptions.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
