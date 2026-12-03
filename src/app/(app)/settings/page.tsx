import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { GuestAiNote } from "@/components/guest/GuestAiNote";
import { AiSettings } from "@/components/settings/AiSettings";
import { DisplaySettingsForm } from "@/components/settings/DisplaySettingsForm";
import { TutorNameSettings } from "@/components/settings/TutorNameSettings";
import { getUser } from "@/lib/http";
import { isLoginFailure } from "@/lib/ai/login-results";
import { PROVIDERS } from "@/lib/ai/providers";
import { guestAnswerLimit } from "@/lib/guest/config";
import { DISPLAY_COOKIE, parseDisplay } from "@/lib/display";
import { CONNECT_INTENTS, type ConnectIntent } from "@/lib/connect-intent";

export const metadata = { title: "Innstillinger · Matteo" };

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const user = await getUser();
  if (!user) redirect("/login?next=/settings");
  const { welcome, login, koble } = await searchParams;
  // A sign-in that returned to the app (OpenRouter) says how it ended; only known codes are shown.
  const loginResult = login === "ok" || isLoginFailure(login) ? login : undefined;
  // «Kom i gang» sends the student here to connect an account: which way they chose.
  const connect = CONNECT_INTENTS.includes(koble as ConnectIntent) ? (koble as ConnectIntent) : undefined;
  // Each provider's first preferred model is the tutor eval's choice (see src/lib/ai/providers.ts).
  const recommended = Object.fromEntries(PROVIDERS.map((p) => [p.id, p.preferredModels[0]]));
  const display = parseDisplay((await cookies()).get(DISPLAY_COOKIE)?.value);

  return (
    <main className="flex-1 overflow-y-auto px-4 pb-14 pt-8 sm:px-6 sm:pt-10">
      <div className="mx-auto flex w-full max-w-[47.5rem] flex-col gap-10">
        <div>
          <h1 className="text-[1.75rem] font-semibold leading-tight tracking-tight sm:text-[2.125rem]">Innstillinger</h1>
          <p className="mt-1.5 text-[var(--text-secondary)]">
            {user.isAnonymous ? "Du prøver Matteo uten konto." : `Innlogget som ${user.email}.`}
          </p>
        </div>
        <TutorNameSettings />
        <DisplaySettingsForm initial={display} />
        {user.isAnonymous ? (
          <GuestAiNote dailyLimit={guestAnswerLimit()} />
        ) : (
          <AiSettings welcome={welcome === "1"} loginResult={loginResult} recommended={recommended} connect={connect} />
        )}
      </div>
    </main>
  );
}
