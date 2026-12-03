import { redirect } from "next/navigation";
import { Wordmark } from "@/components/brand/Logo";
import { DEMO_DAILY_LIMIT, demoEnabled } from "@/lib/ai/demo";
import { getUser } from "@/lib/http";
import { getTutorName, isWelcomed } from "@/lib/repo/settings";
import { finishWelcome } from "./actions";
import { WelcomeTutorName } from "./WelcomeTutorName";

export const metadata = { title: "Kom i gang · Matteo" };

const linkButton =
  "flex min-h-12 items-center justify-center rounded-full border border-[var(--border-hover)] bg-[var(--surface)] px-5 text-center font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-secondary)]";

/**
 * «Kom i gang», shown once after the first sign-in (src/app/(app)/chat/page.tsx sends a new student here): what to
 * call the tutor, and how to start, with the demo tutor or the student's own AI account.
 */
export default async function WelcomePage() {
  const user = await getUser();
  if (!user) redirect("/login");
  if (await isWelcomed(user.id)) redirect("/chat");
  const demo = demoEnabled();
  const tutorName = await getTutorName(user.id);
  // The name from the signup form; older accounts have the start of the e-mail address there instead.
  const firstName = user.name && !user.email.startsWith(`${user.name}@`) ? user.name.split(" ")[0] : null;

  return (
    <div className="min-h-dvh bg-[var(--paper)] px-4 pb-12 pt-8 sm:px-6 sm:pt-10">
      <main className="mx-auto flex w-full max-w-[57.5rem] flex-col gap-8">
        <Wordmark />
        <h1 className="text-[2rem] font-semibold leading-[1.15] tracking-tight sm:text-[2.5rem]">
          {firstName ? `Velkommen, ${firstName}.` : "Velkommen."} To valg, så er du i gang.
        </h1>

        <WelcomeTutorName initial={tutorName} />

        {/* Each way to start is a submit button: choosing one finishes «Kom i gang» (see ./actions.ts). */}
        <form action={finishWelcome} aria-labelledby="start-heading" className="flex flex-col gap-3">
          <h2 id="start-heading" className="text-xl font-semibold">
            2. Hvordan vil du starte?
          </h2>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(22.5rem,100%),1fr))] gap-4">
            {demo && (
              <div className="flex flex-col gap-3 rounded-[20px] border-2 border-[var(--accent)] bg-[var(--surface)] p-6">
                <span className="self-start rounded-xl bg-[var(--accent)] px-2.5 py-0.5 text-sm font-semibold text-[var(--on-accent)]">
                  Enklest
                </span>
                <h3 className="text-[1.375rem] font-semibold leading-tight">Start med en gang</h3>
                <p className="text-[1.0625rem]">
                  Du får {DEMO_DAILY_LIMIT} svar hver dag, uten å koble til noe. Det holder til de fleste lekseøkter.
                </p>
                <div className="flex-1" />
                <button
                  type="submit"
                  name="to"
                  value="/chat"
                  className="flex min-h-[3.25rem] items-center justify-center rounded-full bg-[var(--accent)] text-[1.0625rem] font-semibold text-[var(--on-accent)] transition-colors hover:bg-[var(--accent-hover)]"
                >
                  Start å chatte
                </button>
              </div>
            )}
            <div className="flex flex-col gap-3 rounded-[20px] border border-[var(--border-hover)] bg-[var(--surface)] p-6">
              <h3 className="text-[1.375rem] font-semibold leading-tight">Bruk din egen AI-konto</h3>
              <p className="text-[1.0625rem]">
                Har du ChatGPT-abonnement eller en annen AI-konto, kan læreren bruke den.
                {demo
                  ? ` Da bruker du ikke av de ${DEMO_DAILY_LIMIT} svarene.`
                  : " Det tar et par minutter, og vi viser deg stegene."}
              </p>
              <div className="flex flex-col gap-2">
                <button type="submit" name="to" value="/settings?koble=chatgpt" className={linkButton}>
                  Logg inn med ChatGPT
                </button>
                <button type="submit" name="to" value="/settings?koble=openrouter" className={linkButton}>
                  Logg inn med OpenRouter
                </button>
                <button type="submit" name="to" value="/settings?koble=nokkel" className={linkButton}>
                  Lim inn en API-nøkkel
                </button>
              </div>
              <details open className="rounded-[14px] bg-[var(--surface-secondary)] px-4 pb-3 pt-1 text-[0.9375rem]">
                <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Hva er en API-nøkkel?</summary>
                <p>
                  En lang kode som gir læreren lov til å bruke AI-kontoen din. Du lager den hos leverandøren, for
                  eksempel OpenAI eller Google, og limer den inn her. Vi viser deg stegene.
                </p>
              </details>
            </div>
          </div>
        </form>

        <p className="text-[0.9375rem] text-[var(--text-secondary)]">
          Du kan endre begge valgene senere under Innstillinger.
        </p>
      </main>
    </div>
  );
}
