import { env } from "cloudflare:workers";

/** The AI binding is optional for self-hosters; OpenAI is the fallback reader. */
export function importConfig() {
  const config = env as Partial<Pick<typeof env, "AI" | "AI_GATEWAY_ID" | "PDF_TEXT_EXTRACTION">> & { OPENAI_API_KEY?: string };
  return { ai: config.AI, gatewayId: config.AI_GATEWAY_ID?.trim() || undefined, openAiKey: config.OPENAI_API_KEY?.trim() || undefined,
    // Off unless explicitly enabled: PDF parsing can exceed the Workers Free CPU limit.
    pdfTextExtraction: String(config.PDF_TEXT_EXTRACTION ?? "").trim().toLowerCase() === "true" };
}
