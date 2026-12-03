/**
 * Reading a photo of the student's work (board v2): its own small model call, before the tutor says anything. The
 * student's own model and credential (or the demo tutor's, for a student without one), no tools, low reasoning, and
 * an answer of one JSON line that isn't streamed to the student. The tutor never sees the photo in this flow: it
 * reads the lines, as the student approved them (student-work.ts). A demo student's photo is read by the demo tutor's
 * model, as the one answer the photo counts as; a reading that fails is told to the student, never sent on.
 *
 * The instruction is to copy faithfully, mistakes included, and never to fill in: a reading that is «more right» than
 * the sheet makes the check meaningless.
 */
import type { Api, Message, Model, Models } from "@earendil-works/pi-ai";
import { runTutorTurn } from "@/lib/ai/tutor-turn";
import { MAX_READING_LINE, MAX_READING_LINES } from "../sheet";

export const READING_PROMPT = `Du leser av håndskrevet matematikk fra et bilde av et ark. En elev i R1 (videregående skole) har regnet, og du skriver av nøyaktig det som står, linje for linje.
- Skriv av det eleven har skrevet, også feil. Rett aldri noe, regn aldri selv, og fyll ikke inn steg eller ledd som mangler.
- Én regnelinje per linje på arket. Begynner en linje på arket med =, begynner linja di også med =.
- Skriv i CAS-syntaks (Giac): * mellom alle faktorer (2*x*e^x), ^ for potens (x^2, e^(3*x)), brøk med / og parenteser ((x^2-4)/(x-2)), sqrt(x), ln(x), lg(x), sin(x), derivert som f'(x), desimalpunktum (0.5).
- Ta bare med matematikken, ikke tekst, navn, oppgavenummer eller piler i margen.
- Er noe utydelig, skriv det du mener er mest sannsynlig ut fra håndskriften, ikke ut fra hva som ville vært riktig.
Svar med nøyaktig én linje JSON og ingenting annet: {"linjer":["f(x)=x^2*e^x","f'(x)=2*x*e^x"]}
Er det ingen utregning eleven har skrevet på bildet (for eksempel bare en trykt oppgave): {"linjer":[]}`;

/** Past this, an answer is not a reading of one sheet: it can't be used. */
const MAX_ANSWER_LINES = MAX_READING_LINES * 2;
const MAX_ANSWER_LINE = MAX_READING_LINE * 4;

/**
 * The lines in the reader's answer, or null when it doesn't follow the format. Nothing is cut here: a line too long
 * for the board stands as a line that can't be read, and lines past the board's limit are left out with a word to the
 * student (student-work.ts).
 */
export function parseReading(text: string): string[] | null {
  const json = text.trim().match(/\{[\s\S]*\}/)?.[0];
  if (!json) return null;
  try {
    const x = JSON.parse(json) as { linjer?: unknown };
    if (!Array.isArray(x.linjer) || x.linjer.length > MAX_ANSWER_LINES) return null;
    if (!x.linjer.every((l) => typeof l === "string" && l.length <= MAX_ANSWER_LINE)) return null;
    return (x.linjer as string[]).map((l) => l.trim()).filter(Boolean);
  } catch {
    return null;
  }
}

export type ReadingResult = { ok: true; lines: string[]; ms: number } | { ok: false; reason: "format" | "model"; failure?: string; ms: number };

/** Reads the photo with the given model: the lines as written, an empty list when there is no work on it. */
export async function readPhoto({
  models,
  model,
  image,
  signal,
}: {
  models: Models;
  model: Model<Api>;
  image: { data: Buffer; mimeType: string };
  signal?: AbortSignal;
}): Promise<ReadingResult> {
  const start = performance.now();
  const messages: Message[] = [
    {
      role: "user",
      content: [
        { type: "image", data: image.data.toString("base64"), mimeType: image.mimeType },
        { type: "text", text: "Skriv av utregningen på bildet." },
      ],
      timestamp: Date.now(),
    },
  ];
  let text = "";
  const result = await runTutorTurn({
    models,
    model,
    systemPrompt: READING_PROMPT,
    messages,
    signal,
    tools: [],
    reasoning: "low",
    limits: { maxRounds: 1, maxOutputTokens: 2000 },
    onText: (delta) => {
      text += delta;
    },
  });
  const ms = Math.round(performance.now() - start);
  if (result.failure) return { ok: false, reason: "model", failure: result.failure, ms };
  const lines = parseReading(text);
  return lines ? { ok: true, lines, ms } : { ok: false, reason: "format", ms };
}
