import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";

export default async function ChatPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  // Create a new conversation and redirect to it
  const { data: conversation } = await supabase
    .from("conversations")
    .insert({ user_id: user.id })
    .select("id")
    .single();

  if (conversation) {
    redirect(`/chat/${conversation.id}`);
  }

  // Fallback — should not happen
  return (
    <div className="flex h-screen items-center justify-center">
      <p className="text-red-600">Kunne ikke opprette samtale</p>
    </div>
  );
}
