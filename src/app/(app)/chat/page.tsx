import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { logout } from "../../(auth)/actions";

export default async function ChatPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4">
      <h1 className="text-2xl font-bold">Mattelæreren</h1>
      <p className="text-gray-600">Logget inn som {user.email}</p>
      <form action={logout}>
        <button
          type="submit"
          className="rounded bg-gray-200 px-4 py-2 hover:bg-gray-300"
        >
          Logg ut
        </button>
      </form>
    </div>
  );
}
