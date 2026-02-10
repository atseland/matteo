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

  // Check for existing conversations — redirect to most recent
  const { data: conversations } = await supabase
    .from("conversations")
    .select("id")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false })
    .limit(1);

  if (conversations && conversations.length > 0) {
    redirect(`/chat/${conversations[0].id}`);
  }

  // No conversations — create one and redirect
  const { data: conversation } = await supabase
    .from("conversations")
    .insert({ user_id: user.id })
    .select("id")
    .single();

  if (conversation) {
    redirect(`/chat/${conversation.id}`);
  }

  return (
    <div className="flex h-screen items-center justify-center">
      <p className="text-red-600">Kunne ikke opprette samtale</p>
    </div>
  );
}
