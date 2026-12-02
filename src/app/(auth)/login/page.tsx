import { safeNextPath } from "@/lib/auth-forms";
import { LoginForm } from "./LoginForm";

export const metadata = { title: "Logg inn · Mattelæreren" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { next, reset } = await searchParams;
  return <LoginForm next={safeNextPath(next)} passwordReset={reset === "1"} />;
}
