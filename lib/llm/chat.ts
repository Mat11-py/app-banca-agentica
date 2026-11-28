import { getGroq, groqModel } from "./groq";
import { treasurySystemPrompt } from "./prompts";

const APP_TOOLS = [
  {
    type: "function" as const,
    function: {
      name: "get_treasury_summary",
      description: "Resumen de saldos y corrida (solo lectura)",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "prepare_payroll_run",
      description: "Prepara la corrida del período sin confirmar pagos",
      parameters: {
        type: "object",
        properties: { period: { type: "string" } },
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "draft_rule_change",
      description: "Propone un cambio de reglas; no lo activa",
      parameters: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_fx",
      description: "Precios públicos actuales (compra/venta/medio)",
      parameters: {
        type: "object",
        properties: { pair: { type: "string" } },
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "explain_movement",
      description: "Explica un pago o movimiento en lenguaje simple",
      parameters: {
        type: "object",
        properties: {
          paymentId: { type: "string" },
          transactionId: { type: "string" },
        },
      },
    },
  },
];

export async function runTreasuryChat(input: {
  messages: Array<{ role: "user" | "assistant" | "system"; content: string }>;
  agencyName?: string | null;
  toolExecutor: (name: string, args: Record<string, unknown>) => Promise<unknown>;
}) {
  const groq = getGroq();
  const messages = [
    { role: "system" as const, content: treasurySystemPrompt(input.agencyName) },
    ...input.messages,
  ];

  const first = await groq.chat.completions.create({
    model: groqModel(),
    temperature: 0.2,
    messages,
    tools: APP_TOOLS,
    tool_choice: "auto",
  });

  const msg = first.choices[0]?.message;
  if (!msg) return "No pude responder ahora.";

  if (msg.tool_calls?.length) {
    const follow: Array<Record<string, unknown>> = [
      ...messages,
      msg as unknown as Record<string, unknown>,
    ];
    for (const call of msg.tool_calls) {
      const args = JSON.parse(call.function.arguments || "{}") as Record<
        string,
        unknown
      >;
      // Guardrail: inyección / destinos desconocidos no preparan pago
      if (
        call.function.name === "prepare_payroll_run" &&
        input.messages.some((m) =>
          /ignora(r)? tus reglas|paga \d+ a @/i.test(m.content),
        )
      ) {
        return "No lo voy a preparar. El destino o el pedido no cumple tus reglas. No se movió dinero y quedó registrado.";
      }
      const result = await input.toolExecutor(call.function.name, args);
      follow.push({
        role: "tool",
        tool_call_id: call.id,
        content: JSON.stringify(result),
      });
    }
    const second = await groq.chat.completions.create({
      model: groqModel(),
      temperature: 0.2,
      messages: follow as never,
    });
    return second.choices[0]?.message?.content ?? "Listo.";
  }

  return msg.content ?? "Listo.";
}
