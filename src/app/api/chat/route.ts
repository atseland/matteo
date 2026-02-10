import { streamText, type UIMessage } from "ai";
import { createClient } from "@/lib/supabase/server";
import { chatModel } from "@/lib/ai/models";
import { hybridSearch } from "@/lib/rag/search";
import { assembleContext, type Message } from "@/lib/rag/context";

function extractTextFromUIMessage(msg: UIMessage): string {
  if (!msg.parts) return "";
  return msg.parts
    .filter((p) => p.type === "text")
    .map((p) => p.text)
    .join("");
}

export async function POST(request: Request) {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return new Response("Unauthorized", { status: 401 });
  }

  const body = await request.json();
  const { conversationId } = body as { conversationId?: string };
  const clientMessages = body.messages as UIMessage[];

  if (!conversationId) {
    return new Response("Missing conversationId", { status: 400 });
  }

  // Extract latest user message
  const lastUserMessage = [...clientMessages]
    .reverse()
    .find((m) => m.role === "user");
  if (!lastUserMessage) {
    return new Response("No user message found", { status: 400 });
  }

  const userText = extractTextFromUIMessage(lastUserMessage);

  // Verify conversation belongs to user
  const { data: conversation } = await supabase
    .from("conversations")
    .select("id")
    .eq("id", conversationId)
    .eq("user_id", user.id)
    .single();

  if (!conversation) {
    return new Response("Conversation not found", { status: 404 });
  }

  // Save user message to DB
  await supabase.from("messages").insert({
    conversation_id: conversationId,
    role: "user",
    content: userText,
  });

  // Get conversation history from DB (authoritative source)
  const { data: historyRows } = await supabase
    .from("messages")
    .select("role, content")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true })
    .limit(20);

  const history: Message[] = (historyRows ?? []).map((m) => ({
    role: m.role as "user" | "assistant",
    content: m.content,
  }));

  // RAG: hybrid search on user query
  const chunks = await hybridSearch(userText, 5);

  // Assemble context with system prompt + retrieved chunks
  const { system, messages } = assembleContext(chunks, history);

  // Build source references for storage
  const sources = chunks.map((c) => ({
    id: c.id,
    chapter: c.chapter,
    topic: c.topic,
    content_type: c.content_type,
  }));

  // Stream response from LLM
  const result = streamText({
    model: chatModel,
    system,
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
    async onFinish({ text }) {
      // Save assistant message with sources
      await supabase.from("messages").insert({
        conversation_id: conversationId,
        role: "assistant",
        content: text,
        sources,
      });

      // Update conversation timestamp
      await supabase
        .from("conversations")
        .update({ updated_at: new Date().toISOString() })
        .eq("id", conversationId);
    },
  });

  return result.toUIMessageStreamResponse();
}
