# Vercel AI SDK — Patterns & Best Practices

> Reference document for Mattelæreren chat application
>
> Version: 1.0 | Date: 2026-02-10 | AI SDK v4.x

---

## Table of Contents

1. [Core API Overview](#core-api-overview)
2. [Provider Setup](#provider-setup)
3. [Streaming in Next.js App Router](#streaming-in-nextjs-app-router)
4. [Multi-Model Routing](#multi-model-routing)
5. [Multimodal Input (Images)](#multimodal-input-images)
6. [System Prompts & RAG Context](#system-prompts--rag-context)
7. [Tool Use / Function Calling](#tool-use--function-calling)
8. [Error Handling](#error-handling)
9. [Cost Optimization](#cost-optimization)
10. [Message History Management](#message-history-management)
11. [Production Patterns](#production-patterns)

---

## Core API Overview

The Vercel AI SDK (package: `ai`) provides three main functions for working with LLMs.

### `streamText` — Streaming Text Generation

Use when you need real-time token-by-token streaming responses in a chat interface.

**When to use:**
- Chat interfaces where perceived latency matters
- Long-form responses where users want immediate feedback
- Real-time progress indication

**Key features:**
- Server-Sent Events (SSE) compatible
- Automatic chunking and buffering
- Works seamlessly with `useChat` hook on client

**Basic usage:**
```typescript
import { streamText } from 'ai';
import { openai } from '@ai-sdk/openai';

const result = streamText({
  model: openai('gpt-4'),
  messages: [
    { role: 'user', content: 'Explain derivatives' }
  ],
});

// Stream to client via Response
return result.toDataStreamResponse();
```

### `generateText` — Non-Streaming Text Generation

Use when you need the complete response at once, or when streaming is not necessary.

**When to use:**
- Background processing
- Batch operations
- When you need the full response before proceeding
- Simple one-off generations

**Basic usage:**
```typescript
import { generateText } from 'ai';
import { openai } from '@ai-sdk/openai';

const { text, usage } = await generateText({
  model: openai('gpt-4'),
  messages: [
    { role: 'system', content: 'You are a math tutor' },
    { role: 'user', content: 'What is the derivative of x²?' }
  ],
});

console.log(text); // Complete response
console.log(usage); // Token usage stats
```

### `streamObject` — Structured Data Streaming

Use when you need type-safe structured output conforming to a schema.

**When to use:**
- Extracting structured data from unstructured input
- Type-safe LLM responses
- Generating JSON that matches a Zod schema
- Tool calling responses

**Basic usage:**
```typescript
import { streamObject } from 'ai';
import { openai } from '@ai-sdk/openai';
import { z } from 'zod';

const result = streamObject({
  model: openai('gpt-4'),
  schema: z.object({
    sources: z.array(z.object({
      chapter: z.string(),
      section: z.string(),
      relevance: z.number(),
    })),
  }),
  prompt: 'Extract source citations from this answer',
});

// Consume partial objects as they stream
for await (const partialObject of result.partialObjectStream) {
  console.log(partialObject);
}
```

---

## Provider Setup

### Installation

```bash
npm install ai @ai-sdk/openai @ai-sdk/google
```

### OpenAI Provider Configuration

```typescript
// lib/ai/providers.ts
import { createOpenAI } from '@ai-sdk/openai';

// Basic setup
export const openai = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// Advanced setup with custom baseURL (for proxies/gateways)
export const openaiWithGateway = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  baseURL: process.env.AI_GATEWAY_URL, // e.g., Vercel AI Gateway
  headers: {
    'X-Custom-Header': 'value',
  },
});

// Model instantiation
const gptModel = openai('gpt-4o-2024-08-06');
const gptOSS = openai('gpt-oss-120b'); // Custom model ID
```

### Google Provider Configuration

```typescript
// lib/ai/providers.ts
import { createGoogleGenerativeAI } from '@ai-sdk/google';

export const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_API_KEY,
});

// Model instantiation
const gemini = google('gemini-2.0-flash-exp');
const gemini3Flash = google('gemini-3-flash'); // Latest model
```

### Provider Registry Pattern (Recommended)

For applications using multiple models, create a registry:

```typescript
// lib/ai/model-registry.ts
import { createOpenAI } from '@ai-sdk/openai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';

const openai = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  baseURL: process.env.AI_GATEWAY_URL,
});

const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_API_KEY,
});

export const models = {
  // Text chat model
  textChat: openai('gpt-oss-120b'),

  // Image analysis model
  imageAnalysis: google('gemini-3-flash'),

  // Embedding model (for RAG)
  embedding: openai.embedding('text-embedding-3-small'),
} as const;

export type ModelKey = keyof typeof models;

export function getModel(key: ModelKey) {
  return models[key];
}
```

**Benefits:**
- Centralized model configuration
- Easy model swapping (change one line)
- Type-safe model selection
- Environment-specific model routing

---

## Streaming in Next.js App Router

### Server-Side: API Route with `streamText`

```typescript
// app/api/chat/route.ts
import { streamText } from 'ai';
import { models } from '@/lib/ai/model-registry';

export const runtime = 'edge'; // Optional: use Edge Runtime for lower latency

export async function POST(req: Request) {
  try {
    const { messages } = await req.json();

    const result = streamText({
      model: models.textChat,
      messages,
      system: 'You are a helpful math tutor for Norwegian R1 students.',
      temperature: 0.7,
      maxTokens: 2000,
    });

    // Convert to Data Stream Response (SSE format)
    return result.toDataStreamResponse();

  } catch (error) {
    console.error('Chat API error:', error);
    return new Response('Internal Server Error', { status: 500 });
  }
}
```

### Client-Side: `useChat` Hook

The `useChat` hook automatically handles:
- Sending messages to the API
- Streaming responses token-by-token
- Managing message history
- Handling errors and retries
- Aborting requests

```typescript
// app/chat/page.tsx
'use client';

import { useChat } from 'ai/react';

export default function ChatPage() {
  const {
    messages,
    input,
    handleInputChange,
    handleSubmit,
    isLoading,
    error,
    reload,
    stop,
  } = useChat({
    api: '/api/chat',
    initialMessages: [],
    onFinish: (message) => {
      console.log('Message complete:', message);
    },
    onError: (error) => {
      console.error('Chat error:', error);
    },
  });

  return (
    <div>
      <div className="messages">
        {messages.map((msg) => (
          <div key={msg.id} className={msg.role}>
            {msg.content}
          </div>
        ))}
      </div>

      <form onSubmit={handleSubmit}>
        <input
          value={input}
          onChange={handleInputChange}
          disabled={isLoading}
          placeholder="Ask a math question..."
        />
        <button type="submit" disabled={isLoading}>
          {isLoading ? 'Sending...' : 'Send'}
        </button>
      </form>

      {error && (
        <div className="error">
          <p>{error.message}</p>
          <button onClick={reload}>Retry</button>
        </div>
      )}
    </div>
  );
}
```

### How Streaming Works (SSE)

The AI SDK uses Server-Sent Events (SSE) for streaming:

1. **Client** sends POST to `/api/chat` with messages
2. **Server** calls `streamText()` and returns `toDataStreamResponse()`
3. **Response** is a `ReadableStream` with `Content-Type: text/event-stream`
4. **Client** (`useChat`) consumes the stream via `EventSource`-like interface
5. **Tokens** are appended to the message in real-time
6. **Finish** event signals completion

**Data format:**
```
data: {"type":"text","value":"The "}
data: {"type":"text","value":"derivative "}
data: {"type":"text","value":"of e^x is e^x"}
data: {"type":"finish","usage":{"promptTokens":50,"completionTokens":12}}
```

---

## Multi-Model Routing

For applications needing different models for different tasks (e.g., text vs. images), use conditional routing.

### Pattern 1: Route-Level Routing

**Separate API routes for different models:**

```typescript
// app/api/chat/text/route.ts
import { streamText } from 'ai';
import { models } from '@/lib/ai/model-registry';

export async function POST(req: Request) {
  const { messages } = await req.json();

  const result = streamText({
    model: models.textChat, // GPT-OSS-120B
    messages,
  });

  return result.toDataStreamResponse();
}
```

```typescript
// app/api/chat/image/route.ts
import { streamText } from 'ai';
import { models } from '@/lib/ai/model-registry';

export async function POST(req: Request) {
  const { messages } = await req.json();

  const result = streamText({
    model: models.imageAnalysis, // Gemini 3 Flash
    messages, // Contains image content
  });

  return result.toDataStreamResponse();
}
```

**Client-side:**
```typescript
const { messages, append } = useChat({
  api: hasImage ? '/api/chat/image' : '/api/chat/text',
});
```

### Pattern 2: Single Route with Conditional Logic

**Recommended for this project:**

```typescript
// app/api/chat/route.ts
import { streamText } from 'ai';
import { models } from '@/lib/ai/model-registry';

export async function POST(req: Request) {
  const { messages, imageUrl } = await req.json();

  // Determine which model to use
  const model = imageUrl
    ? models.imageAnalysis  // Gemini 3 Flash (multimodal)
    : models.textChat;      // GPT-OSS-120B (text only)

  const result = streamText({
    model,
    messages,
  });

  return result.toDataStreamResponse();
}
```

### Pattern 3: Model Selection by Request Header

```typescript
export async function POST(req: Request) {
  const modelKey = req.headers.get('X-Model') || 'textChat';
  const model = getModel(modelKey as ModelKey);

  const result = streamText({
    model,
    messages: await req.json(),
  });

  return result.toDataStreamResponse();
}
```

---

## Multimodal Input (Images)

### Image Format for AI SDK

The AI SDK uses a standardized message content format for multimodal input:

```typescript
type Message = {
  role: 'user' | 'assistant' | 'system';
  content: string | Array<TextPart | ImagePart>;
};

type TextPart = {
  type: 'text';
  text: string;
};

type ImagePart = {
  type: 'image';
  image: string | URL; // Base64 data URI or public URL
};
```

### Example: Sending Image + Text

```typescript
const messages = [
  {
    role: 'user',
    content: [
      {
        type: 'text',
        text: 'Can you analyze this handwritten solution and find errors?',
      },
      {
        type: 'image',
        image: 'https://example.com/uploads/handwritten-work.jpg',
        // OR: image: 'data:image/jpeg;base64,/9j/4AAQSkZJRg...',
      },
    ],
  },
];

const result = streamText({
  model: models.imageAnalysis, // Must be multimodal model
  messages,
});
```

### Google Gemini Image Input Best Practices

1. **Supported formats**: JPEG, PNG, WebP, GIF (non-animated)
2. **Max size**: 20MB (recommended: < 5MB for faster processing)
3. **Resolution**: Max 3072×3072 pixels (auto-downscaled if larger)
4. **URL vs Base64**:
   - **Public URL**: Faster, less token overhead
   - **Base64**: Works for private images, no external hosting needed

### Complete Image Upload Flow

```typescript
// app/api/chat/route.ts
import { streamText } from 'ai';
import { models } from '@/lib/ai/model-registry';
import { createClient } from '@/lib/supabase/server';

export async function POST(req: Request) {
  const { messages, conversationId } = await req.json();
  const supabase = await createClient();

  // Check if last message contains an image
  const lastMessage = messages[messages.length - 1];
  const hasImage = Array.isArray(lastMessage.content) &&
    lastMessage.content.some(part => part.type === 'image');

  // Select model based on content type
  const model = hasImage ? models.imageAnalysis : models.textChat;

  // For images, inject analysis instructions
  const systemPrompt = hasImage
    ? `You are a math tutor analyzing handwritten student work.
       Identify errors, explain mistakes, and suggest corrections.
       Be encouraging and pedagogical.`
    : `You are a math tutor for Norwegian R1 students.
       Answer questions based on the provided curriculum context.`;

  const result = streamText({
    model,
    messages,
    system: systemPrompt,
  });

  return result.toDataStreamResponse();
}
```

### Client-Side Image Upload

```typescript
'use client';

import { useChat } from 'ai/react';
import { useState } from 'react';
import { createClient } from '@/lib/supabase/client';

export default function ChatWithImages() {
  const { messages, append, isLoading } = useChat();
  const [imageFile, setImageFile] = useState<File | null>(null);
  const supabase = createClient();

  const handleImageUpload = async (file: File) => {
    // Upload to Supabase Storage
    const fileName = `${Date.now()}-${file.name}`;
    const { data, error } = await supabase.storage
      .from('chat-images')
      .upload(fileName, file);

    if (error) throw error;

    // Get public URL
    const { data: { publicUrl } } = supabase.storage
      .from('chat-images')
      .getPublicUrl(fileName);

    return publicUrl;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (imageFile) {
      const imageUrl = await handleImageUpload(imageFile);

      await append({
        role: 'user',
        content: [
          { type: 'text', text: input },
          { type: 'image', image: imageUrl },
        ],
      });

      setImageFile(null);
    } else {
      await append({
        role: 'user',
        content: input,
      });
    }
  };

  return (
    <form onSubmit={handleSubmit}>
      <input type="file" accept="image/*" onChange={(e) => {
        setImageFile(e.target.files?.[0] || null);
      }} />
      <button type="submit" disabled={isLoading}>Send</button>
    </form>
  );
}
```

---

## System Prompts & RAG Context

### System Prompt Structure

The AI SDK supports system prompts via the `system` parameter:

```typescript
const result = streamText({
  model: models.textChat,
  system: 'You are a helpful assistant.',
  messages: [...],
});
```

### RAG Context Injection Pattern

For RAG applications, inject retrieved context into the system prompt or as a special message:

**Pattern 1: System Prompt with Context**

```typescript
// app/api/chat/route.ts
import { streamText } from 'ai';
import { models } from '@/lib/ai/model-registry';
import { searchRAG } from '@/lib/rag/search';

export async function POST(req: Request) {
  const { messages } = await req.json();
  const userQuery = messages[messages.length - 1].content;

  // Retrieve relevant chunks from RAG database
  const ragChunks = await searchRAG(userQuery, { topK: 5 });

  // Construct context from chunks
  const contextBlocks = ragChunks.map((chunk, i) => `
[Source ${i + 1}: ${chunk.chapter} — ${chunk.topic}]
${chunk.content}
  `).join('\n\n');

  // Build system prompt with RAG context
  const systemPrompt = `You are a math tutor for Norwegian R1 students.

IMPORTANT INSTRUCTIONS:
1. Answer ONLY based on the context provided below
2. If the context does not contain information to answer the question, say so explicitly
3. Use Norwegian language in your responses
4. Format mathematics using standard LaTeX: $...$ for inline, $$...$$ for display
5. Reference which source(s) you used in your answer (e.g., "I kap 3...")

CONTEXT FROM CURRICULUM:
${contextBlocks}

Remember: Stay grounded in the provided context. Do not make up information.`;

  const result = streamText({
    model: models.textChat,
    system: systemPrompt,
    messages,
    temperature: 0.7,
  });

  return result.toDataStreamResponse();
}
```

**Pattern 2: Context as Separate Message**

```typescript
const augmentedMessages = [
  {
    role: 'system',
    content: 'You are a math tutor. Answer based on the provided curriculum context.',
  },
  {
    role: 'user',
    content: `CONTEXT:\n${contextBlocks}\n\nQUESTION:\n${userQuery}`,
  },
  ...messages.slice(0, -1), // Previous conversation history
];

const result = streamText({
  model: models.textChat,
  messages: augmentedMessages,
});
```

### Dynamic System Prompts

For different use cases (text vs. image), use dynamic system prompts:

```typescript
function getSystemPrompt(hasImage: boolean, ragContext?: string): string {
  if (hasImage) {
    return `You are a math tutor analyzing handwritten student work.
Identify mathematical errors, explain mistakes, and provide corrections.
Be encouraging and pedagogical. Use Norwegian.`;
  }

  return `You are a math tutor for Norwegian R1 students.

INSTRUCTIONS:
- Answer ONLY based on the curriculum context below
- Use Norwegian language
- Format math with LaTeX ($...$ inline, $$...$$ display)
- Reference sources in your answer

CONTEXT:
${ragContext || 'No context provided.'}`;
}

// Usage
const systemPrompt = getSystemPrompt(hasImage, contextBlocks);
```

---

## Tool Use / Function Calling

The AI SDK supports function calling (tools) for structured interactions.

### When to Use Tools

- **Source citation**: Extract structured source references from RAG responses
- **Structured output**: Force the model to return specific JSON schema
- **Multi-step workflows**: LLM decides which function to call next
- **External API calls**: Model triggers API calls (e.g., calculator, database query)

### Basic Tool Definition

```typescript
import { streamText, tool } from 'ai';
import { z } from 'zod';

const result = streamText({
  model: models.textChat,
  messages,
  tools: {
    citeSources: tool({
      description: 'Cite curriculum sources used in the answer',
      parameters: z.object({
        sources: z.array(z.object({
          chapter: z.string().describe('Chapter identifier (e.g., "Kap 3")'),
          section: z.string().describe('Section name'),
          relevance: z.enum(['high', 'medium', 'low']),
        })),
      }),
      execute: async ({ sources }) => {
        // Save sources to database or return to client
        return { cited: sources.length };
      },
    }),
  },
  toolChoice: 'auto', // 'auto' | 'required' | 'none' | { type: 'tool', toolName: string }
});
```

### Example: Structured Source Citations

```typescript
// app/api/chat/route.ts
import { streamText, tool } from 'ai';
import { z } from 'zod';
import { models } from '@/lib/ai/model-registry';

export async function POST(req: Request) {
  const { messages } = await req.json();

  const result = streamText({
    model: models.textChat,
    messages,
    system: `You are a math tutor. When answering, ALWAYS cite your sources using the citeSources tool.`,
    tools: {
      citeSources: tool({
        description: 'Cite the curriculum sources you used in your answer',
        parameters: z.object({
          sources: z.array(z.object({
            chapter: z.string(),
            section: z.string(),
            contentType: z.enum(['theory', 'rule', 'example', 'exercise']),
          })),
        }),
        execute: async ({ sources }) => {
          // This executes server-side after the model calls the tool
          console.log('Model cited sources:', sources);
          return { success: true, count: sources.length };
        },
      }),
    },
    toolChoice: 'required', // Force the model to call the tool
  });

  return result.toDataStreamResponse();
}
```

### Client-Side Tool Handling

```typescript
const { messages } = useChat({
  api: '/api/chat',
  onToolCall: ({ toolCall }) => {
    console.log('Tool called:', toolCall.toolName, toolCall.args);
  },
});
```

---

## Error Handling

### Server-Side Error Handling

```typescript
// app/api/chat/route.ts
import { streamText } from 'ai';
import { models } from '@/lib/ai/model-registry';

export async function POST(req: Request) {
  try {
    const { messages } = await req.json();

    const result = streamText({
      model: models.textChat,
      messages,
      maxRetries: 2, // Retry on transient failures
      abortSignal: req.signal, // Support request cancellation
    });

    return result.toDataStreamResponse();

  } catch (error) {
    console.error('[Chat API Error]', error);

    // Handle specific error types
    if (error instanceof Error) {
      // Rate limit errors
      if (error.message.includes('rate limit')) {
        return new Response(
          JSON.stringify({ error: 'Rate limit exceeded. Please try again later.' }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        );
      }

      // Invalid API key
      if (error.message.includes('authentication')) {
        console.error('API authentication failed');
        return new Response(
          JSON.stringify({ error: 'Service configuration error' }),
          { status: 500, headers: { 'Content-Type': 'application/json' } }
        );
      }

      // Timeout errors
      if (error.message.includes('timeout')) {
        return new Response(
          JSON.stringify({ error: 'Request timed out. Please try again.' }),
          { status: 504, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }

    // Generic error response
    return new Response(
      JSON.stringify({ error: 'An unexpected error occurred' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
}
```

### Client-Side Error Handling

```typescript
'use client';

import { useChat } from 'ai/react';

export default function ChatWithErrorHandling() {
  const {
    messages,
    error,
    reload,
    isLoading,
  } = useChat({
    api: '/api/chat',
    onError: (error) => {
      // Log to error tracking service
      console.error('Chat error:', error);

      // Show user-friendly message based on error type
      if (error.message.includes('rate limit')) {
        alert('Too many requests. Please wait a moment.');
      }
    },
  });

  return (
    <div>
      {messages.map((m) => (
        <div key={m.id}>{m.content}</div>
      ))}

      {error && (
        <div className="error-banner">
          <p>Something went wrong: {error.message}</p>
          <button onClick={reload}>Retry</button>
        </div>
      )}
    </div>
  );
}
```

### Graceful Degradation

```typescript
// app/api/chat/route.ts
import { streamText, generateText } from 'ai';
import { models } from '@/lib/ai/model-registry';

export async function POST(req: Request) {
  const { messages } = await req.json();

  try {
    // Try streaming first
    const result = streamText({
      model: models.textChat,
      messages,
    });

    return result.toDataStreamResponse();

  } catch (streamError) {
    console.warn('Streaming failed, falling back to non-streaming');

    try {
      // Fallback to non-streaming
      const { text } = await generateText({
        model: models.textChat,
        messages,
      });

      return new Response(JSON.stringify({ text }), {
        headers: { 'Content-Type': 'application/json' },
      });

    } catch (generateError) {
      console.error('Both streaming and generation failed', generateError);
      return new Response('Service unavailable', { status: 503 });
    }
  }
}
```

---

## Cost Optimization

### 1. Token Counting

The AI SDK automatically tracks token usage:

```typescript
const { text, usage } = await generateText({
  model: models.textChat,
  messages,
});

console.log('Tokens used:', usage);
// {
//   promptTokens: 150,
//   completionTokens: 75,
//   totalTokens: 225
// }
```

For streaming:

```typescript
const result = streamText({
  model: models.textChat,
  messages,
});

// Access usage after stream completes
const { usage } = await result.response;
console.log('Tokens used:', usage);
```

### 2. Response Truncation

Limit response length to control costs:

```typescript
const result = streamText({
  model: models.textChat,
  messages,
  maxTokens: 500, // Limit response to 500 tokens
});
```

### 3. Context Window Management

Trim old messages to stay within context limits:

```typescript
function trimMessages(messages: Message[], maxContextTokens: number = 4000) {
  // Keep system message and last N messages
  const systemMessage = messages.find(m => m.role === 'system');
  const recentMessages = messages.slice(-10); // Last 10 messages

  return [
    ...(systemMessage ? [systemMessage] : []),
    ...recentMessages,
  ];
}

const trimmedMessages = trimMessages(messages);

const result = streamText({
  model: models.textChat,
  messages: trimmedMessages,
});
```

### 4. Caching RAG Context

For repeated queries, cache embedded context:

```typescript
import { LRUCache } from 'lru-cache';

const ragCache = new LRUCache<string, string>({
  max: 100,
  ttl: 1000 * 60 * 10, // 10 minutes
});

export async function POST(req: Request) {
  const { messages } = await req.json();
  const userQuery = messages[messages.length - 1].content;

  // Check cache
  let ragContext = ragCache.get(userQuery);

  if (!ragContext) {
    // Perform expensive RAG search
    const chunks = await searchRAG(userQuery);
    ragContext = formatChunks(chunks);
    ragCache.set(userQuery, ragContext);
  }

  const result = streamText({
    model: models.textChat,
    system: `Context: ${ragContext}`,
    messages,
  });

  return result.toDataStreamResponse();
}
```

### 5. Model Selection by Complexity

Use cheaper models for simple queries:

```typescript
function selectModel(query: string) {
  const isSimple = query.length < 50 && !query.includes('?');
  return isSimple ? models.textChatMini : models.textChat;
}

const result = streamText({
  model: selectModel(userQuery),
  messages,
});
```

### 6. Rate Limiting

Prevent abuse with per-user rate limits:

```typescript
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

const ratelimit = new Ratelimit({
  redis: Redis.fromEnv(),
  limiter: Ratelimit.slidingWindow(10, '1 m'), // 10 requests per minute
});

export async function POST(req: Request) {
  const userId = req.headers.get('X-User-ID');
  const { success } = await ratelimit.limit(userId);

  if (!success) {
    return new Response('Rate limit exceeded', { status: 429 });
  }

  // Proceed with chat
  const result = streamText({ ... });
  return result.toDataStreamResponse();
}
```

---

## Message History Management

### `useChat` Persistence

The `useChat` hook supports persistent message history:

```typescript
'use client';

import { useChat } from 'ai/react';
import { useEffect } from 'react';

export default function ChatWithPersistence() {
  const {
    messages,
    setMessages,
    append,
  } = useChat({
    api: '/api/chat',
    id: 'conversation-123', // Unique conversation ID
  });

  // Load messages from database on mount
  useEffect(() => {
    async function loadHistory() {
      const res = await fetch(`/api/conversations/123/messages`);
      const data = await res.json();
      setMessages(data.messages);
    }
    loadHistory();
  }, []);

  // Auto-save messages to database
  useEffect(() => {
    if (messages.length > 0) {
      fetch('/api/conversations/123/messages', {
        method: 'POST',
        body: JSON.stringify({ messages }),
      });
    }
  }, [messages]);

  return <div>{/* Chat UI */}</div>;
}
```

### Server-Side Message Storage

```typescript
// app/api/conversations/[id]/messages/route.ts
import { createClient } from '@/lib/supabase/server';

export async function GET(
  req: Request,
  { params }: { params: { id: string } }
) {
  const supabase = await createClient();

  const { data: messages } = await supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', params.id)
    .order('created_at', { ascending: true });

  return Response.json({ messages });
}

export async function POST(
  req: Request,
  { params }: { params: { id: string } }
) {
  const { message } = await req.json();
  const supabase = await createClient();

  const { data } = await supabase
    .from('messages')
    .insert({
      conversation_id: params.id,
      role: message.role,
      content: message.content,
    })
    .select()
    .single();

  return Response.json({ message: data });
}
```

### Conversation History in LLM Context

Include previous messages for context-aware responses:

```typescript
// app/api/chat/route.ts
export async function POST(req: Request) {
  const { conversationId, message } = await req.json();

  // Fetch conversation history
  const history = await fetchConversationHistory(conversationId);

  // Combine history with new message
  const messages = [
    ...history.map(m => ({
      role: m.role,
      content: m.content,
    })),
    { role: 'user', content: message },
  ];

  const result = streamText({
    model: models.textChat,
    messages,
  });

  return result.toDataStreamResponse();
}
```

### Message Format Conversion

Convert between database and AI SDK formats:

```typescript
// lib/chat/message-converter.ts
import { Message as AIMessage } from 'ai';
import { Message as DBMessage } from '@/types/database';

export function toAIMessage(dbMessage: DBMessage): AIMessage {
  return {
    id: dbMessage.id,
    role: dbMessage.role,
    content: dbMessage.content,
    createdAt: dbMessage.created_at,
  };
}

export function toDBMessage(aiMessage: AIMessage, conversationId: string) {
  return {
    conversation_id: conversationId,
    role: aiMessage.role,
    content: typeof aiMessage.content === 'string'
      ? aiMessage.content
      : JSON.stringify(aiMessage.content),
  };
}
```

---

## Production Patterns

### 1. Structured Logging

```typescript
// lib/logger.ts
export function logChatRequest(params: {
  userId: string;
  conversationId: string;
  messageLength: number;
  model: string;
}) {
  console.log('[Chat Request]', JSON.stringify({
    timestamp: new Date().toISOString(),
    ...params,
  }));
}

export function logChatResponse(params: {
  conversationId: string;
  tokensUsed: number;
  latencyMs: number;
  error?: string;
}) {
  console.log('[Chat Response]', JSON.stringify({
    timestamp: new Date().toISOString(),
    ...params,
  }));
}

// Usage in API route
export async function POST(req: Request) {
  const startTime = Date.now();
  const { conversationId, message } = await req.json();

  logChatRequest({
    userId: 'user-123',
    conversationId,
    messageLength: message.length,
    model: 'gpt-oss-120b',
  });

  try {
    const result = streamText({ ... });
    const { usage } = await result.response;

    logChatResponse({
      conversationId,
      tokensUsed: usage.totalTokens,
      latencyMs: Date.now() - startTime,
    });

    return result.toDataStreamResponse();

  } catch (error) {
    logChatResponse({
      conversationId,
      tokensUsed: 0,
      latencyMs: Date.now() - startTime,
      error: error.message,
    });
    throw error;
  }
}
```

### 2. Streaming with Database Updates

Save messages while streaming:

```typescript
// app/api/chat/route.ts
import { streamText } from 'ai';
import { createStreamableValue } from 'ai/rsc';

export async function POST(req: Request) {
  const { conversationId, message } = await req.json();
  const supabase = await createClient();

  // Save user message immediately
  await supabase.from('messages').insert({
    conversation_id: conversationId,
    role: 'user',
    content: message,
  });

  const result = streamText({
    model: models.textChat,
    messages: [{ role: 'user', content: message }],
  });

  // Save assistant message after stream completes
  result.then(async () => {
    const fullText = await result.text;
    await supabase.from('messages').insert({
      conversation_id: conversationId,
      role: 'assistant',
      content: fullText,
    });
  });

  return result.toDataStreamResponse();
}
```

### 3. Middleware for Authentication

Protect chat routes with authentication middleware:

```typescript
// middleware.ts
import { createClient } from '@/lib/supabase/middleware';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export async function middleware(req: NextRequest) {
  const res = NextResponse.next();
  const supabase = await createClient(req, res);

  const { data: { session } } = await supabase.auth.getSession();

  if (!session && req.nextUrl.pathname.startsWith('/api/chat')) {
    return new NextResponse('Unauthorized', { status: 401 });
  }

  return res;
}

export const config = {
  matcher: ['/api/chat/:path*'],
};
```

### 4. Health Check Endpoint

Monitor model availability:

```typescript
// app/api/health/route.ts
import { generateText } from 'ai';
import { models } from '@/lib/ai/model-registry';

export async function GET() {
  try {
    // Quick test generation
    const { text } = await generateText({
      model: models.textChat,
      messages: [{ role: 'user', content: 'test' }],
      maxTokens: 5,
    });

    return Response.json({
      status: 'healthy',
      models: {
        textChat: 'operational',
        imageAnalysis: 'operational',
      },
    });

  } catch (error) {
    return Response.json({
      status: 'degraded',
      error: error.message,
    }, { status: 503 });
  }
}
```

### 5. Usage Analytics

Track token usage per user:

```typescript
// lib/analytics/track-usage.ts
import { createClient } from '@/lib/supabase/server';

export async function trackTokenUsage(params: {
  userId: string;
  conversationId: string;
  promptTokens: number;
  completionTokens: number;
  model: string;
}) {
  const supabase = await createClient();

  await supabase.from('usage_logs').insert({
    user_id: params.userId,
    conversation_id: params.conversationId,
    prompt_tokens: params.promptTokens,
    completion_tokens: params.completionTokens,
    total_tokens: params.promptTokens + params.completionTokens,
    model: params.model,
    timestamp: new Date().toISOString(),
  });
}

// Usage in API route
const { usage } = await result.response;
await trackTokenUsage({
  userId: session.user.id,
  conversationId,
  promptTokens: usage.promptTokens,
  completionTokens: usage.completionTokens,
  model: 'gpt-oss-120b',
});
```

---

## Summary of Recommended Patterns for Mattelæreren

### For Text Chat (GPT-OSS-120B)

```typescript
// app/api/chat/route.ts
import { streamText } from 'ai';
import { models } from '@/lib/ai/model-registry';
import { searchRAG } from '@/lib/rag/search';
import { createClient } from '@/lib/supabase/server';

export const runtime = 'edge';

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();

  if (!session) {
    return new Response('Unauthorized', { status: 401 });
  }

  const { conversationId, message } = await req.json();

  // RAG search
  const chunks = await searchRAG(message, { topK: 5 });
  const context = chunks.map(c => `[${c.chapter} — ${c.topic}]\n${c.content}`).join('\n\n');

  // Build system prompt
  const systemPrompt = `Du er en mattelærer for norske R1-elever.

VIKTIGE INSTRUKSJONER:
- Svar KUN basert på konteksten nedenfor
- Bruk norsk språk
- Formater matematikk med LaTeX: $...$ for inline, $$...$$ for display
- Referer til kilder i svaret ditt

KONTEKST FRA PENSUM:
${context}`;

  const result = streamText({
    model: models.textChat,
    system: systemPrompt,
    messages: [{ role: 'user', content: message }],
    temperature: 0.7,
    maxTokens: 2000,
  });

  return result.toDataStreamResponse();
}
```

### For Image Analysis (Gemini 3 Flash)

```typescript
// app/api/chat/route.ts (multimodal variant)
import { streamText } from 'ai';
import { models } from '@/lib/ai/model-registry';

export async function POST(req: Request) {
  const { message, imageUrl } = await req.json();

  const messages = [
    {
      role: 'user',
      content: [
        { type: 'text', text: message },
        { type: 'image', image: imageUrl },
      ],
    },
  ];

  const result = streamText({
    model: models.imageAnalysis,
    messages,
    system: `Du analyserer håndskrevne matematikkoppgaver.
Identifiser feil, forklar hva som er galt, og gi korrigeringer.
Vær oppmuntrende og pedagogisk.`,
  });

  return result.toDataStreamResponse();
}
```

### Client-Side Chat Component

```typescript
'use client';

import { useChat } from 'ai/react';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';

export default function Chat() {
  const { messages, input, handleInputChange, handleSubmit, isLoading } = useChat({
    api: '/api/chat',
  });

  return (
    <div>
      {messages.map((m) => (
        <div key={m.id} className={m.role}>
          <ReactMarkdown
            remarkPlugins={[remarkMath]}
            rehypePlugins={[rehypeKatex]}
          >
            {m.content}
          </ReactMarkdown>
        </div>
      ))}

      <form onSubmit={handleSubmit}>
        <input
          value={input}
          onChange={handleInputChange}
          disabled={isLoading}
          placeholder="Still et spørsmål..."
        />
        <button type="submit">Send</button>
      </form>
    </div>
  );
}
```

---

## Additional Resources

- [Vercel AI SDK Documentation](https://sdk.vercel.ai)
- [GitHub: vercel/ai](https://github.com/vercel/ai)
- [Examples: ai/examples](https://github.com/vercel/ai/tree/main/examples)
- [Google Gemini API Docs](https://ai.google.dev/gemini-api/docs)
- [OpenAI API Reference](https://platform.openai.com/docs/api-reference)

---

**Document Status**: Complete | Ready for implementation
