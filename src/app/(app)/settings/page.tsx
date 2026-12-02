import Link from "next/link";
import { redirect } from "next/navigation";
import { AiSettings } from "@/components/settings/AiSettings";
import { getUser } from "@/lib/http";
import { isLoginFailure } from "@/lib/ai/login-results";

export const metadata = { title: "Innstillinger · Mattelæreren" };

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const user = await getUser();
  if (!user) redirect("/login");
  const { welcome, login } = await searchParams;
  // A sign-in that returned to the app (OpenRouter) says how it ended; only known codes are shown.
  const loginResult = login === "ok" || isLoginFailure(login) ? login : undefined;

  return (
    <main className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
      <Link href="/chat" className="text-sm text-[var(--text-secondary)] hover:underline">
        ← Tilbake til chat
      </Link>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight">AI-tilkobling</h1>
      <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
        Innlogget som {user.email}. Velg hvilken AI-konto Mattelæreren skal bruke.
      </p>
      <div className="mt-8">
        <AiSettings welcome={welcome === "1"} loginResult={loginResult} />
      </div>
    </main>
  );
}
