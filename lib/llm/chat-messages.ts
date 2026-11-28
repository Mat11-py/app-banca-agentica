import { z } from "zod";

const ChatBodySchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.string(),
        content: z.string().max(2000),
      }),
    )
    .max(20)
    .optional()
    .default([]),
});

export type ClientChatMessage = {
  role: "user" | "assistant";
  content: string;
};

/** Acepta solo user|assistant. Cualquier otro rol se descarta. */
export function clientChatMessages(
  body: unknown,
): { ok: true; messages: ClientChatMessage[] } | { ok: false } {
  const parsed = ChatBodySchema.safeParse(body ?? {});
  if (!parsed.success) return { ok: false };
  const messages: ClientChatMessage[] = [];
  for (const message of parsed.data.messages) {
    if (message.role === "user" || message.role === "assistant") {
      messages.push({ role: message.role, content: message.content });
    }
  }
  return { ok: true, messages };
}
