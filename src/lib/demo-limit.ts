/** What a student is told when the demo has no answer left today, for the limit that turned them down. Client-safe. */
import type { DemoLimitInfo } from "@/lib/chat-types";

export function demoLimitText({ scope, limit, guest }: DemoLimitInfo, { held, stored = true }: { held: boolean; stored?: boolean }) {
  const title =
    scope === "everyone"
      ? "Demoen har brukt opp dagens svar for alle"
      : scope === "guests"
        ? "Gjestedemoen er brukt opp for i dag"
        : `Dagens ${limit} svar${guest ? " som gjest" : ""} er brukt opp`;
  const when =
    scope === "student"
      ? `Du får ${limit} nye i morgen.`
      : `${scope === "guests" ? "Alle gjester" : "Alle som bruker demoen"} deler på et visst antall svar om dagen. Prøv igjen i morgen.`;
  const kept = !held
    ? ""
    : !stored
      ? " Nettleseren fikk ikke lagret spørsmålet ditt, så det står her bare så lenge siden er åpen."
      : guest
        ? " Spørsmålet ditt er lagret i denne nettleseren, så du slipper å skrive det på nytt hvis du fortsetter som gjest."
        : " Spørsmålet ditt er lagret i denne nettleseren, så du slipper å skrive det på nytt.";
  return {
    title,
    body: when + kept,
    action: guest ? { label: "Lag en konto", href: "/signup" } : { label: "Koble til din egen AI-konto", href: "/settings#tilkoblinger" },
    note: guest
      ? "En ny konto starter tom: samtalene herfra blir ikke med. Der kan du koble til din egen AI-konto, for eksempel ChatGPT. Da gjelder ikke grensen."
      : "Med egen konto, for eksempel ChatGPT, gjelder ikke grensen.",
  };
}

/** Whether the demo still has nothing for this student, from what GET /api/demo says. */
export function demoStillUsedUp(demo: { remaining: number; usedUp: boolean } | null): boolean {
  return Boolean(demo && (demo.usedUp || demo.remaining <= 0));
}
