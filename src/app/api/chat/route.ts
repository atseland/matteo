import { streamText, type UIMessage } from "ai";
import { createClient } from "@/lib/supabase/server";
import { chatModel, imageModel } from "@/lib/ai/models";
import { hybridSearch } from "@/lib/rag/search";
import { assembleContext, type Message } from "@/lib/rag/context";
import { IMAGE_ANALYSIS_SYSTEM_PROMPT } from "@/lib/ai/image-analysis";
import { checkRateLimit } from "@/lib/rate-limit";
import { sanitizeText, validateMessageLength } from "@/lib/validation";

const CHAT_RATE_LIMIT = Number(process.env.CHAT_RATE_LIMIT ?? "30");
const IMAGE_RATE_LIMIT = Number(process.env.IMAGE_RATE_LIMIT ?? "10");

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

  // Rate limit check
  const rateLimitKey = `chat:${user.id}`;
  const rateResult = checkRateLimit(rateLimitKey, CHAT_RATE_LIMIT);
  if (!rateResult.allowed) {
    return Response.json(
      { error: `For mange meldinger. Prøv igjen om ${rateResult.retryAfterSeconds} sekunder.` },
      { status: 429, headers: { "Retry-After": String(rateResult.retryAfterSeconds) } }
    );
  }

  const body = await request.json();
  const { conversationId, imageUrl } = body as {
    conversationId?: string;
    imageUrl?: string;
  };
  const clientMessages = body.messages as UIMessage[];

  if (!conversationId) {
    return new Response("Missing conversationId", { status: 400 });
  }

  // Extract latest user message text
  const lastUserMessage = [...clientMessages]
    .reverse()
    .find((m) => m.role === "user");
  if (!lastUserMessage) {
    return new Response("No user message found", { status: 400 });
  }

  const rawText = extractTextFromUIMessage(lastUserMessage);
  const userText = sanitizeText(rawText);

  const lengthError = validateMessageLength(userText);
  if (lengthError) {
    return new Response(lengthError, { status: 400 });
  }

  // Verify conversation belongs to user
  const { data: conversation } = await supabase
    .from("conversations")
    .select("id, title")
    .eq("id", conversationId)
    .eq("user_id", user.id)
    .single();

  if (!conversation) {
    return new Response("Conversation not found", { status: 404 });
  }

  // Save user message to DB (with optional image URL)
  await supabase.from("messages").insert({
    conversation_id: conversationId,
    role: "user",
    content: userText,
    image_url: imageUrl ?? null,
  });

  // Auto-generate title from first user message
  if (conversation.title === "Ny samtale" && userText) {
    const title = userText.slice(0, 50) + (userText.length > 50 ? "..." : "");
    await supabase
      .from("conversations")
      .update({ title })
      .eq("id", conversationId);
  }

  // Route based on whether an image is present
  if (imageUrl) {
    const imageRateResult = checkRateLimit(`image:${user.id}`, IMAGE_RATE_LIMIT);
    if (!imageRateResult.allowed) {
      return Response.json(
        { error: `For mange bildeopplastinger. Prøv igjen om ${imageRateResult.retryAfterSeconds} sekunder.` },
        { status: 429, headers: { "Retry-After": String(imageRateResult.retryAfterSeconds) } }
      );
    }
    return handleImageChat(supabase, conversationId, userText, imageUrl);
  }

  return handleTextChat(supabase, conversationId, userText);
}

async function handleTextChat(
  supabase: Awaited<ReturnType<typeof createClient>>,
  conversationId: string,
  userText: string
) {
  // Get conversation history from DB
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

  // RAG: hybrid search
  const chunks = await hybridSearch(userText, 5);
  const { system, messages } = assembleContext(chunks, history);

  const sources = chunks.map((c) => ({
    id: c.id,
    chapter: c.chapter,
    topic: c.topic,
    content_type: c.content_type,
  }));

  const result = streamText({
    model: chatModel,
    system,
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
    async onFinish({ text }) {
      await supabase.from("messages").insert({
        conversation_id: conversationId,
        role: "assistant",
        content: text,
        sources,
      });
      await supabase
        .from("conversations")
        .update({ updated_at: new Date().toISOString() })
        .eq("id", conversationId);
    },
  });

  return result.toUIMessageStreamResponse();
}

async function handleImageChat(
  supabase: Awaited<ReturnType<typeof createClient>>,
  conversationId: string,
  userText: string,
  imageUrl: string
) {
  const result = streamText({
    model: imageModel,
    system: IMAGE_ANALYSIS_SYSTEM_PROMPT,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            image: new URL(imageUrl),
          },
          {
            type: "text",
            text: userText || "Analyser dette matematiske arbeidet.",
          },
        ],
      },
    ],
    async onFinish({ text }) {
      await supabase.from("messages").insert({
        conversation_id: conversationId,
        role: "assistant",
        content: text,
      });
      await supabase
        .from("conversations")
        .update({ updated_at: new Date().toISOString() })
        .eq("id", conversationId);
    },
  });

  return result.toUIMessageStreamResponse();
}
