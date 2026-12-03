import Link from "next/link";
import { redirect } from "next/navigation";
import { GuestAiNote } from "@/components/guest/GuestAiNote";
import { GuestBanner } from "@/components/guest/GuestBanner";
import { AiSettings } from "@/components/settings/AiSettings";
import { TutorNameSettings } from "@/components/settings/TutorNameSettings";
import { getUser } from "@/lib/http";
import { isLoginFailure } from "@/lib/ai/login-results";
import { PROVIDERS } from "@/lib/ai/providers";
import { guestAnswerLimit } from "@/lib/guest/config";

export const metadata = { title: "Innstillinger · Matteo" };

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const user = await getUser();
  if (!user) redirect("/login?next=/settings");
  const { welcome, login } = await searchParams;
  // A sign-in that returned to the app (OpenRouter) says how it ended; only known codes are shown.
  const loginResult = login === "ok" || isLoginFailure(login) ? login : undefined;
  // Each provider's first preferred model is the tutor eval's choice (see src/lib/ai/providers.ts).
  const recommended = Object.fromEntries(PROVIDERS.map((p) => [p.id, p.preferredModels[0]]));

  return (
    <>
      <GuestBanner />
      <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-10">
        <Link
          href="/chat"
          className="-ml-1 inline-flex min-h-11 items-center px-1 text-sm text-[var(--text-secondary)] hover:underline"
        >
          ← Tilbake til chatten
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">{welcome === "1" ? "Kom i gang" : "Innstillinger"}</h1>
        <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
          {user.isAnonymous ? "Du prøver Matteo uten konto." : `Her velger du hvilken AI som svarer deg. Innlogget som ${user.email}.`}
        </p>
        <div className="mt-8">
          <TutorNameSettings />
        </div>
        <div className="mt-10">
          {user.isAnonymous ? (
            <GuestAiNote dailyLimit={guestAnswerLimit()} />
          ) : (
            <AiSettings welcome={welcome === "1"} loginResult={loginResult} recommended={recommended} />
          )}
        </div>
      </main>
    </>
  );
}
