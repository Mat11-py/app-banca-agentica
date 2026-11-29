"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowUp } from "lucide-react";
import { LogoLoader } from "@/components/LogoLoader";
import { paymentStateLabel, paymentStateTone } from "@/lib/engine/payment-labels";
import { formatMoney } from "@/lib/money";

type PaymentLite = {
  id: string;
  recipient: string;
  amount: string;
  currency: string;
  state: string;
  concept: string;
};

type Clarification = {
  tool: string;
  args: Record<string, unknown>;
  field: string;
  question: string;
  options?: string[];
};

type Turn = {
  user: string;
  text: string;
  payments: PaymentLite[];
  clarification: Clarification | null;
  settlementId: string | null;
  blocked: { motive: string } | null;
};

export type AgentSuggestion = { label: string; text: string };

const MAX_HEIGHT = 168;

/**
 * Conversador del agente: punto de entrada a las operaciones de Pagos.
 * Interpreta y prepara; nunca envía dinero.
 */
export function AgentBox({
  demo,
  suggestions,
  onChanged,
}: {
  demo: boolean;
  suggestions: AgentSuggestion[];
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [turn, setTurn] = useState<Turn | null>(null);
  const [history, setHistory] = useState<Array<{ role: "user" | "assistant"; content: string }>>([]);
  const fieldRef = useRef<HTMLTextAreaElement>(null);

  // Crece con el texto (para pegar un reporte) sin cambiar su aspecto de una línea.
  useEffect(() => {
    const el = fieldRef.current;
    if (!el) return;
    el.style.height = "";
    // Vacío se ve igual que antes (una línea), aunque el texto de ayuda sea largo.
    const grow = input.length > 0 && el.scrollHeight > el.clientHeight + 1;
    if (grow) el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
    el.dataset.multiline = grow ? "true" : "false";
  }, [input]);

  async function send(text: string, answerTo?: Clarification | null) {
    const message = text.trim();
    if (!message || busy) return;
    setBusy(true);
    setInput("");
    const messages = [...history, { role: "user" as const, content: message }].slice(-8);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages,
          answerTo: answerTo
            ? { tool: answerTo.tool, args: answerTo.args, field: answerTo.field }
            : null,
        }),
      });
      const data = await res.json();
      const reply: string = data.text ?? data.error ?? "No pude responder. No se movió dinero.";
      setTurn({
        user: message,
        text: reply,
        payments: data.payments ?? [],
        clarification: data.clarification ?? null,
        settlementId: data.settlementId ?? null,
        blocked: data.blocked ?? null,
      });
      setHistory([...messages, { role: "assistant" as const, content: reply }].slice(-8));
      if (data.changed) {
        onChanged?.();
        router.refresh();
      }
    } catch {
      setTurn({
        user: message,
        text: "No pude responder: se cortó la conexión. No se movió dinero. Prueba de nuevo.",
        payments: [],
        clarification: null,
        settlementId: null,
        blocked: null,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Agente" className="flex flex-col gap-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(input, turn?.clarification ?? null);
        }}
        className="relative"
      >
        <label htmlFor="agent-input" className="sr-only">
          Escribe una instrucción o pega el reporte de tu equipo
        </label>
        <textarea
          id="agent-input"
          ref={fieldRef}
          rows={1}
          className="agent-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(input, turn?.clarification ?? null);
            }
          }}
          placeholder={
            turn?.clarification ? turn.clarification.question : "Escribe una instrucción…"
          }
          maxLength={2000}
          autoComplete="off"
          disabled={busy}
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          aria-label="Enviar instrucción"
          aria-busy={busy}
          className="absolute bottom-1.5 right-1.5 grid size-10 place-items-center rounded-full bg-primary text-primary-foreground transition-opacity disabled:opacity-40"
        >
          <ArrowUp aria-hidden className="size-4" />
        </button>
      </form>

      {!turn && !busy ? (
        <div className="flex flex-wrap gap-2">
          {suggestions.map((s) => (
            <button key={s.label} type="button" className="chip" onClick={() => void send(s.text)}>
              {s.label}
            </button>
          ))}
        </div>
      ) : null}

      {busy ? (
        <div className="flex justify-center py-3">
          <LogoLoader size="sm" label="Preparando" />
        </div>
      ) : null}

      {turn && !busy ? (
        <div
          className="rise-in surface p-4 text-sm sm:p-5"
          role={turn.blocked ? "alert" : "status"}
          aria-live="polite"
        >
          <p className="whitespace-pre-line text-xs text-muted-foreground">Tú: {turn.user}</p>
          {turn.blocked ? (
            <div className="notice mt-3" data-tone="danger">
              <div>
                <p className="font-semibold">Operación bloqueada.</p>
                <p className="mt-1">Motivo: «{turn.blocked.motive}».</p>
              </div>
            </div>
          ) : null}
          <p className="mt-2 text-[0.9375rem] leading-relaxed text-ink">
            {turn.blocked
              ? turn.text.replace(/^Operación bloqueada\. Motivo: «[^»]*»\.\s*/, "")
              : turn.text}
          </p>

          {turn.clarification?.options?.length ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {turn.clarification.options.map((o) => (
                <button
                  key={o}
                  type="button"
                  className="chip"
                  onClick={() => void send(o, turn.clarification)}
                >
                  {o}
                </button>
              ))}
            </div>
          ) : null}

          {turn.settlementId ? (
            <a href="#plan-liquidacion" className="btn-primary mt-4 w-full sm:w-auto">
              Revisar el plan
            </a>
          ) : null}

          {turn.payments.length > 0 ? (
            <>
              <ul className="mt-4 divide-y divide-line">
                {turn.payments.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                    <span className="min-w-0 truncate">
                      {p.recipient}
                      <span className="text-muted-foreground"> · {p.concept}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="money font-medium">{formatMoney(p.amount, p.currency)}</span>
                      <span className="status-pill" data-tone={paymentStateTone(p.state)}>
                        {paymentStateLabel(p.state, demo)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
              <a href="#pagos-lista" className="btn-primary mt-4 w-full sm:w-auto">
                Revisar en la lista
              </a>
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
