"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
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
};

export function AgentBox({ demo, suggestions }: { demo: boolean; suggestions: string[] }) {
  const router = useRouter();
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [turn, setTurn] = useState<Turn | null>(null);
  const [history, setHistory] = useState<Array<{ role: "user" | "assistant"; content: string }>>([]);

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
      });
      setHistory([...messages, { role: "assistant" as const, content: reply }].slice(-8));
      if (data.changed) router.refresh();
    } catch {
      setTurn({
        user: message,
        text: "No pude responder: se cortó la conexión. No se movió dinero. Prueba de nuevo.",
        payments: [],
        clarification: null,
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
          Escribe una instrucción para el agente
        </label>
        <input
          id="agent-input"
          className="agent-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            turn?.clarification
              ? turn.clarification.question
              : "Escribe una instrucción…"
          }
          maxLength={500}
          autoComplete="off"
          disabled={busy}
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          aria-label="Enviar instrucción"
          aria-busy={busy}
          className="absolute right-1.5 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-primary text-primary-foreground transition-opacity disabled:opacity-40"
        >
          <ArrowUp aria-hidden className="size-4" />
        </button>
      </form>

      {!turn && !busy ? (
        <div className="flex flex-wrap gap-2">
          {suggestions.map((s) => (
            <button key={s} type="button" className="chip" onClick={() => void send(s)}>
              {s}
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
        <div className="rise-in surface p-4 text-sm sm:p-5" role="status" aria-live="polite">
          <p className="text-xs text-muted-foreground">Tú: {turn.user}</p>
          <p className="mt-2 text-[0.9375rem] leading-relaxed text-ink">{turn.text}</p>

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
              <Link href="/pagos" className="btn-primary mt-4 w-full sm:w-auto">
                Revisar en Pagos
              </Link>
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}