import { safeNextPath } from "@/lib/auth-forms";
import { LoginForm } from "./LoginForm";

export const metadata = { title: "Logg inn · Matteo" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { next, reset, verified } = await searchParams;
  return <LoginForm next={safeNextPath(next)} passwordReset={reset === "1"} emailVerified={verified === "1"} />;
}
