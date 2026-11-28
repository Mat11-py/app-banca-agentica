import { z } from "zod";
import { RulesSchema } from "@/lib/engine/rules.schema";
import { getGroq, groqModel } from "./groq";

const InterpretResultSchema = z.object({
  rules: RulesSchema,
  ambiguities: z.array(z.string()),
  summaryCards: z.array(
    z.object({
      title: z.string(),
      lines: z.array(z.string()),
    }),
  ),
});

export type InterpretResult = z.infer<typeof InterpretResultSchema>;

export async function interpretRules(input: {
  text: string;
  agencyProfile?: Record<string, unknown>;
}): Promise<InterpretResult> {
  const groq = getGroq();
  const prompt = `Convertí el siguiente texto de reglas de tesorería a JSON con esta forma:
{
  "rules": { allocation, payroll, destinations, limits, conversions? },
  "ambiguities": string[],
  "summaryCards": [{ "title": string, "lines": string[] }]
}
Porcentajes y montos como strings decimales. Si algo no está claro, ponelo en ambiguities y no inventes.
Texto:
${input.text}
Perfil:
${JSON.stringify(input.agencyProfile ?? {})}`;

  async function once() {
    const completion = await groq.chat.completions.create({
      model: groqModel(),
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "Sos un intérprete de reglas financieras. Solo respondés JSON válido.",
        },
        { role: "user", content: prompt },
      ],
    });
    const raw = completion.choices[0]?.message?.content ?? "{}";
    return InterpretResultSchema.parse(JSON.parse(raw));
  }

  try {
    return await once();
  } catch {
    return await once();
  }
}
