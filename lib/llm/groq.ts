import Groq from "groq-sdk";

export function getGroq() {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error("GROQ_API_KEY no configurada");
  return new Groq({ apiKey: key });
}

export function groqModel() {
  return process.env.GROQ_MODEL || "openai/gpt-oss-120b";
}
