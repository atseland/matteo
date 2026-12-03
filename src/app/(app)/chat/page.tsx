import { redirect } from "next/navigation";
import { getUser } from "@/lib/http";
import { createConversation, listConversations } from "@/lib/repo/conversations";

/** Open the most recent conversation, or start the first one. */
export default async function ChatPage() {
  const user = await getUser();
  if (!user) redirect("/login");

  const [latest] = (await listConversations(user.id)).conversations;
  const conversation = latest ?? (await createConversation(user.id));
  redirect(`/chat/${conversation.id}`);
}
