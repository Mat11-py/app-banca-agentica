import { getGroq, groqModel } from "./groq";

export function deterministicReceiptExplanation(facts: {
  destination: string;
  amount: string;
  currency: string;
  fee?: string;
  rule?: string;
  approvedBy?: string;
}) {
  return [
    `Pagaste ${facts.currency} ${facts.amount} a ${facts.destination}.`,
    facts.fee ? `La comisión fue ${facts.fee}.` : null,
    facts.rule ? `Se aplicó la regla: ${facts.rule}.` : null,
    facts.approvedBy
      ? `Lo aprobó ${facts.approvedBy}.`
      : "Quedó registrado en tu historial.",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Reescribe la plantilla sin inventar cifras. Si falla, usa la plantilla. */
export async function polishExplanation(template: string): Promise<string> {
  if (!process.env.GROQ_API_KEY) return template;
  try {
    const groq = getGroq();
    const completion = await groq.chat.completions.create({
      model: groqModel(),
      temperature: 0.2,
      messages: [
        {
          role: "system",
          content:
            "Reescribí en 2 o 3 frases claras. No agregues cifras que no estén en el texto.",
        },
        { role: "user", content: template },
      ],
    });
    const out = completion.choices[0]?.message?.content?.trim();
    if (!out) return template;
    const numbers = template.match(/\d+(?:[.,]\d+)?/g) ?? [];
    const ok = numbers.every((n) => out.includes(n));
    return ok ? out : template;
  } catch {
    return template;
  }
}
