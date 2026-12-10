import { redirect } from "next/navigation";
import { getUser } from "@/lib/http";
import { createConversation, listConversations } from "@/lib/repo/conversations";
import { isWelcomed } from "@/lib/repo/settings";

/** Open the most recent conversation, or start the first one. A new student sees «Kom i gang» first. */
export default async function ChatPage() {
  const user = await getUser();
  if (!user) redirect("/login");
  // A guest starts in the new empty conversation made for them (welcomeGuest), with the examples below it in the
  // list, not on «Kom i gang».
  if (!user.isAnonymous && !(await isWelcomed(user.id))) redirect("/welcome");

  const [latest] = (await listConversations(user.id)).conversations;
  const conversation = latest ?? (await createConversation(user.id));
  redirect(`/chat/${conversation.id}`);
}
