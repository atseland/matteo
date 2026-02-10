import type { SearchResult } from "./search";

export type Message = {
  role: "user" | "assistant";
  content: string;
};

const SYSTEM_PROMPT = `Du er Mattelæreren, en AI-drevet mattetutor spesialisert på R1-pensum for norsk videregående skole.

REGLER:
- Svar ALLTID på norsk.
- Grunnlegg svarene dine i det vedlagte fagstoffet (kontekst). Hvis konteksten ikke dekker spørsmålet, si det eksplisitt.
- Bruk standard LaTeX-notasjon for matematikk: $...$ for inline og $$...$$ for display. Ikke bruk andre formater.
- Vis utregninger steg for steg — forklar hvert steg.
- Oppgi kilder etter svaret i formatet [Kap X: Tema].
- Vær pedagogisk, tålmodig og oppmuntrende.
- Ikke gi hele løsningen med en gang ved oppgaver — veiled eleven steg for steg.`;

/**
 * Assemble the full prompt context for the LLM.
 * Returns a system prompt with retrieved chunks + conversation history.
 */
export function assembleContext(
  chunks: SearchResult[],
  conversationHistory: Message[],
  maxHistoryMessages: number = 10
): { system: string; messages: Message[] } {
  // Build context section from retrieved chunks
  const contextSection = chunks
    .map((chunk, i) => {
      const meta = [
        `[${i + 1}] ${chunk.chapter}: ${chunk.topic}`,
        `Type: ${chunk.content_type}`,
        chunk.exam_metadata
          ? `Eksamen: ${JSON.stringify(chunk.exam_metadata)}`
          : null,
      ]
        .filter(Boolean)
        .join(" | ");

      return `--- ${meta} ---\n${chunk.content}`;
    })
    .join("\n\n");

  const system = `${SYSTEM_PROMPT}

FAGSTOFF (kontekst):
${contextSection || "Ingen relevant kontekst funnet."}`;

  // Trim conversation history to last N messages
  const trimmedHistory = conversationHistory.slice(-maxHistoryMessages);

  return { system, messages: trimmedHistory };
}
