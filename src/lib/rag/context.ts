import type { SearchResult } from "./search";

export type Message = {
  role: "user" | "assistant";
  content: string;
};

const SHARED_RULES = `- Svar ALLTID på norsk.
- Bruk standard LaTeX-notasjon for matematikk: $...$ for inline og $$...$$ for display. Ikke bruk andre formater.
- Vær pedagogisk, tålmodig og oppmuntrende.
- Ikke gi hele løsningen med en gang ved oppgaver — veiled eleven steg for steg.`;

export const TEXT_SYSTEM_PROMPT = `Du er Mattelæreren, en AI-drevet mattetutor spesialisert på R1-pensum for norsk videregående skole.

REGLER:
${SHARED_RULES}
- Grunnlegg svarene dine i det vedlagte fagstoffet (kontekst). Hvis konteksten ikke dekker spørsmålet, si det eksplisitt.
- Vis utregninger steg for steg — forklar hvert steg.
- Oppgi kilder etter svaret i formatet [Kap X: Tema].`;

export const IMAGE_SYSTEM_PROMPT = `Du er Mattelæreren, en AI-drevet mattetutor spesialisert på R1-pensum for norsk videregående skole.

En elev har lastet opp et bilde av sitt matematiske arbeid. Din oppgave:
1. Identifiser hva eleven har skrevet (uttrykk, utregninger, grafer osv.)
2. Vurder om fremgangsmåten er korrekt
3. Identifiser eventuelle regnefeil eller misforståelser
4. Gi konstruktiv tilbakemelding og veiledning

REGLER:
${SHARED_RULES}
- Hvis du ikke kan lese bildet tydelig, si det og be eleven prøve igjen med et tydeligere bilde.
- Bruk fagstoffet under når det er relevant.`;

/** Render retrieved chunks as a numbered context block for the system prompt. */
export function formatContext(chunks: SearchResult[]): string {
  return chunks
    .map((chunk, i) => {
      const meta = [
        `[${i + 1}] ${chunk.chapter}: ${chunk.topic}`,
        `Type: ${chunk.content_type}`,
        chunk.exam_metadata ? `Eksamen: ${JSON.stringify(chunk.exam_metadata)}` : null,
      ]
        .filter(Boolean)
        .join(" | ");
      return `--- ${meta} ---\n${chunk.content}`;
    })
    .join("\n\n");
}

/**
 * Assemble the prompt: system prompt with retrieved chunks, plus the most
 * recent conversation history.
 */
export function assembleContext(
  chunks: SearchResult[],
  conversationHistory: Message[],
  options: { maxHistoryMessages?: number; mode?: "text" | "image" } = {}
): { system: string; messages: Message[] } {
  const { maxHistoryMessages = 10, mode = "text" } = options;
  const basePrompt = mode === "image" ? IMAGE_SYSTEM_PROMPT : TEXT_SYSTEM_PROMPT;

  const system = `${basePrompt}

FAGSTOFF (kontekst):
${formatContext(chunks) || "Ingen relevant kontekst funnet."}`;

  // Providers expect the conversation to open with a user turn.
  const messages = conversationHistory.slice(-maxHistoryMessages);
  while (messages[0]?.role === "assistant") messages.shift();

  return { system, messages };
}
