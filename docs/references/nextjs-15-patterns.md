# Next.js 15 App Router Patterns & Best Practices

**Version:** Next.js 15+ (as of early 2026)
**Focus:** Chat application with streaming LLM responses

---

## Table of Contents

1. [App Router Architecture](#app-router-architecture)
2. [Server vs Client Components](#server-vs-client-components)
3. [Data Fetching Patterns](#data-fetching-patterns)
4. [Streaming Patterns](#streaming-patterns)
5. [Route Handlers & API Routes](#route-handlers--api-routes)
6. [Middleware & Authentication](#middleware--authentication)
7. [Performance Optimization](#performance-optimization)
8. [Security Best Practices](#security-best-practices)
9. [TypeScript Patterns](#typescript-patterns)

---

## App Router Architecture

### File-Based Routing Structure

```
app/
├── layout.tsx          # Root layout (required)
├── page.tsx            # Home page
├── loading.tsx         # Loading UI (automatic Suspense)
├── error.tsx           # Error boundary
├── not-found.tsx       # 404 page
├── global.css          # Global styles
│
├── (auth)/             # Route group (doesn't affect URL)
│   ├── login/
│   │   └── page.tsx
│   └── register/
│       └── page.tsx
│
├── chat/
│   ├── layout.tsx      # Nested layout
│   ├── page.tsx        # /chat
│   ├── [id]/           # Dynamic route
│   │   └── page.tsx    # /chat/123
│   └── loading.tsx     # Chat-specific loading
│
└── api/
    └── chat/
        └── route.ts    # API route handler
```

### Key Conventions

| File | Purpose | Special Features |
|------|---------|-----------------|
| `layout.tsx` | Shared UI wrapper | Persists across navigation, can be nested |
| `page.tsx` | Route UI | Makes route publicly accessible |
| `loading.tsx` | Streaming fallback | Auto-wraps page in `<Suspense>` |
| `error.tsx` | Error boundary | Catches errors in segment + children |
| `route.ts` | API endpoint | Cannot coexist with `page.tsx` in same segment |

### Route Groups

Use parentheses to organize routes without affecting URL structure:

```tsx
// app/(marketing)/about/page.tsx → /about
// app/(marketing)/pricing/page.tsx → /pricing
// app/(dashboard)/settings/page.tsx → /settings

// Different layouts for different groups
app/(marketing)/layout.tsx
app/(dashboard)/layout.tsx
```

---

## Server vs Client Components

### Decision Matrix

| Use Case | Component Type | Reason |
|----------|----------------|---------|
| Fetch data from DB/API | Server | Security, performance, close to data source |
| Use state/effects | Client | Requires React hooks |
| Event handlers | Client | Browser interactivity |
| Access browser APIs | Client | Window, localStorage, etc. |
| Use Context/Providers | Client | State management |
| Static content | Server | Reduce JS bundle |
| SEO-critical content | Server | SSR for crawlers |

### The `'use client'` Directive

**Key Principles:**
- Server Components are the **default** (no directive needed)
- `'use client'` marks the **boundary** between server and client
- All imports and children of a Client Component are also client-side
- Place the directive at the **top of the file**, before imports

```tsx
// ❌ WRONG: Marking too high in the tree
'use client'

export default function Layout({ children }) {
  return (
    <div>
      <Sidebar />  {/* Now client-side unnecessarily */}
      {children}
    </div>
  )
}

// ✅ CORRECT: Granular client boundaries
export default function Layout({ children }) {
  return (
    <div>
      <Sidebar />      {/* Server Component */}
      <ClientSearch /> {/* Only interactive parts are client */}
      {children}
    </div>
  )
}

// app/ui/client-search.tsx
'use client'
import { useState } from 'react'

export default function ClientSearch() {
  const [query, setQuery] = useState('')
  return <input value={query} onChange={(e) => setQuery(e.target.value)} />
}
```

### Composition Pattern: Server as Children

Pass Server Components as **children** or **props** to Client Components:

```tsx
// ✅ CORRECT: Composition pattern
// app/page.tsx (Server Component)
import ClientModal from './ui/client-modal'
import ServerContent from './ui/server-content'

export default function Page() {
  return (
    <ClientModal>
      <ServerContent /> {/* Server Component as children */}
    </ClientModal>
  )
}

// app/ui/client-modal.tsx (Client Component)
'use client'

export default function ClientModal({ children }: { children: React.ReactNode }) {
  return <div className="modal">{children}</div>
}

// ❌ WRONG: Importing Server Component into Client
'use client'
import ServerContent from './server-content' // ⚠️ This becomes client-side!

export default function ClientModal() {
  return <div><ServerContent /></div>
}
```

### Context Providers Pattern

Providers must be Client Components but should be pushed down the tree:

```tsx
// app/providers.tsx
'use client'
import { createContext, useContext, useState } from 'react'

const ThemeContext = createContext<{ theme: string }>({ theme: 'dark' })

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState('dark')
  return (
    <ThemeContext.Provider value={{ theme }}>
      {children}
    </ThemeContext.Provider>
  )
}

export const useTheme = () => useContext(ThemeContext)

// app/layout.tsx (Server Component)
import { ThemeProvider } from './providers'

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html>
      <body>
        <ThemeProvider>
          {children} {/* Server Components can still be children */}
        </ThemeProvider>
      </body>
    </html>
  )
}
```

---

## Data Fetching Patterns

### Server Component Fetching (Recommended)

```tsx
// app/chat/[id]/page.tsx
import { db } from '@/lib/db'
import ChatUI from '@/components/chat-ui'

export default async function ChatPage({
  params
}: {
  params: Promise<{ id: string }>
}) {
  // Always await params in Next.js 15+
  const { id } = await params

  // Fetch data directly in Server Component
  const chat = await db.chat.findUnique({
    where: { id },
    include: { messages: true }
  })

  if (!chat) {
    notFound() // Renders not-found.tsx
  }

  // Pass data as props to Client Component
  return <ChatUI initialMessages={chat.messages} />
}
```

### Request Deduplication with `cache()`

Use React's `cache()` to deduplicate identical requests within a single render:

```tsx
// lib/data.ts
import { cache } from 'react'
import { db } from './db'

// Multiple calls with same ID return cached result
export const getUser = cache(async (id: string) => {
  console.log('Fetching user:', id) // Only logs once per request
  return db.user.findUnique({ where: { id } })
})

// app/profile/[id]/page.tsx
import { getUser } from '@/lib/data'

export default async function ProfilePage({
  params
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const user = await getUser(id)

  return (
    <div>
      <Avatar user={user} />
      <Bio user={user} />  {/* Same getUser() call deduplicated */}
    </div>
  )
}
```

### Client Component Fetching

#### Option 1: Use React `use()` Hook (Streaming)

```tsx
// app/blog/page.tsx (Server Component)
import { Suspense } from 'react'
import BlogList from './blog-list'

async function getPosts() {
  const res = await fetch('https://api.example.com/posts')
  return res.json()
}

export default function BlogPage() {
  // Don't await - pass Promise to client
  const postsPromise = getPosts()

  return (
    <Suspense fallback={<div>Loading...</div>}>
      <BlogList postsPromise={postsPromise} />
    </Suspense>
  )
}

// app/blog/blog-list.tsx (Client Component)
'use client'
import { use } from 'react'

export default function BlogList({
  postsPromise
}: {
  postsPromise: Promise<Post[]>
}) {
  // Unwrap Promise in client
  const posts = use(postsPromise)

  return (
    <ul>
      {posts.map(post => <li key={post.id}>{post.title}</li>)}
    </ul>
  )
}
```

#### Option 2: SWR for Client-Side Fetching

```tsx
'use client'
import useSWR from 'swr'

const fetcher = (url: string) => fetch(url).then(r => r.json())

export default function ChatList() {
  const { data, error, isLoading, mutate } = useSWR(
    '/api/chats',
    fetcher,
    {
      revalidateOnFocus: false,
      refreshInterval: 30000, // Poll every 30s
    }
  )

  if (isLoading) return <LoadingSkeleton />
  if (error) return <ErrorMessage error={error} />

  return (
    <div>
      <button onClick={() => mutate()}>Refresh</button>
      {data.map(chat => <ChatItem key={chat.id} chat={chat} />)}
    </div>
  )
}
```

### Parallel vs Sequential Fetching

```tsx
// ❌ SLOW: Sequential (waterfall)
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const user = await getUser(id)       // Wait
  const posts = await getPosts(id)     // Then wait again

  return <Profile user={user} posts={posts} />
}

// ✅ FAST: Parallel
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  // Initiate both requests simultaneously
  const userPromise = getUser(id)
  const postsPromise = getPosts(id)

  // Wait for both
  const [user, posts] = await Promise.all([userPromise, postsPromise])

  return <Profile user={user} posts={posts} />
}
```

### Preloading Pattern

Eagerly start data fetching before component renders:

```tsx
// lib/data.ts
import { cache } from 'react'

export const getChat = cache(async (id: string) => {
  return db.chat.findUnique({ where: { id } })
})

// Preload function (doesn't await)
export const preloadChat = (id: string) => {
  void getChat(id) // Start fetching immediately
}

// app/chat/[id]/page.tsx
import { preloadChat, getChat } from '@/lib/data'

export default async function ChatPage({
  params
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params

  // Start loading early
  preloadChat(id)

  // Do other work
  const isAuthenticated = await checkAuth()

  // Data likely already loaded when we await
  const chat = await getChat(id)

  return <ChatUI chat={chat} />
}
```

---

## Streaming Patterns

Streaming progressively sends HTML to the client as it's generated, improving perceived performance.

### Method 1: `loading.tsx` (Page-Level)

Automatic Suspense boundary for entire route segment:

```tsx
// app/chat/loading.tsx
export default function ChatLoading() {
  return (
    <div className="flex h-screen items-center justify-center">
      <div className="spinner" />
    </div>
  )
}

// app/chat/page.tsx (slow data fetch)
export default async function ChatPage() {
  // This delay triggers loading.tsx
  const chats = await fetchChatsSlowly()

  return <ChatList chats={chats} />
}
```

### Method 2: `<Suspense>` (Component-Level)

Granular control for streaming specific components:

```tsx
// app/dashboard/page.tsx
import { Suspense } from 'react'
import RecentChats from './recent-chats'
import Analytics from './analytics'

export default function DashboardPage() {
  return (
    <div>
      {/* Sent immediately */}
      <h1>Dashboard</h1>

      {/* Streamed when ready */}
      <Suspense fallback={<ChatsSkeleton />}>
        <RecentChats />
      </Suspense>

      {/* Streamed independently */}
      <Suspense fallback={<AnalyticsSkeleton />}>
        <Analytics />
      </Suspense>
    </div>
  )
}

// app/dashboard/recent-chats.tsx (Server Component)
export default async function RecentChats() {
  const chats = await db.chat.findMany({
    take: 5,
    orderBy: { updatedAt: 'desc' }
  })

  return <ChatList chats={chats} />
}
```

### Streaming Chat Messages (LLM Use Case)

For streaming LLM responses, use Route Handlers with ReadableStream:

```tsx
// app/api/chat/route.ts
import { OpenAIStream, StreamingTextResponse } from 'ai'
import { Configuration, OpenAIApi } from 'openai-edge'

const config = new Configuration({
  apiKey: process.env.OPENAI_API_KEY,
})
const openai = new OpenAIApi(config)

export const runtime = 'edge' // Enable Edge Runtime

export async function POST(req: Request) {
  const { messages } = await req.json()

  const response = await openai.createChatCompletion({
    model: 'gpt-4',
    stream: true,
    messages,
  })

  // Convert to ReadableStream
  const stream = OpenAIStream(response)

  // Return streaming response
  return new StreamingTextResponse(stream)
}
```

Client-side consumption:

```tsx
'use client'
import { useChat } from 'ai/react'

export default function ChatUI() {
  const { messages, input, handleInputChange, handleSubmit, isLoading } = useChat({
    api: '/api/chat',
  })

  return (
    <div>
      <div className="messages">
        {messages.map(m => (
          <div key={m.id} className={m.role}>
            {m.content}
          </div>
        ))}
      </div>

      <form onSubmit={handleSubmit}>
        <input
          value={input}
          onChange={handleInputChange}
          disabled={isLoading}
        />
        <button type="submit" disabled={isLoading}>Send</button>
      </form>
    </div>
  )
}
```

---

## Route Handlers & API Routes

Route Handlers use Web `Request`/`Response` APIs and support all HTTP methods.

### Basic Pattern

```tsx
// app/api/chats/route.ts
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'

export async function GET(request: NextRequest) {
  try {
    const chats = await db.chat.findMany()

    return NextResponse.json({ chats })
  } catch (error) {
    return NextResponse.json(
      { error: 'Failed to fetch chats' },
      { status: 500 }
    )
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()

    const chat = await db.chat.create({
      data: {
        title: body.title,
        userId: body.userId,
      }
    })

    return NextResponse.json({ chat }, { status: 201 })
  } catch (error) {
    return NextResponse.json(
      { error: 'Failed to create chat' },
      { status: 500 }
    )
  }
}
```

### Dynamic Routes with Context

```tsx
// app/api/chats/[id]/route.ts
import { NextRequest, NextResponse } from 'next/server'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // Always await params
  const { id } = await params

  const chat = await db.chat.findUnique({
    where: { id },
    include: { messages: true }
  })

  if (!chat) {
    return NextResponse.json(
      { error: 'Chat not found' },
      { status: 404 }
    )
  }

  return NextResponse.json({ chat })
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params

  await db.chat.delete({ where: { id } })

  return new NextResponse(null, { status: 204 })
}
```

### Streaming Responses (SSE Pattern)

Server-Sent Events for real-time updates:

```tsx
// app/api/stream/route.ts
export const runtime = 'edge'

export async function GET(request: Request) {
  const encoder = new TextEncoder()

  const stream = new ReadableStream({
    async start(controller) {
      try {
        // Send initial event
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ type: 'start' })}\n\n`)
        )

        // Simulate streaming data
        for (let i = 0; i < 10; i++) {
          await new Promise(resolve => setTimeout(resolve, 500))

          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ type: 'message', content: `Chunk ${i}` })}\n\n`)
          )
        }

        // Send completion
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ type: 'done' })}\n\n`)
        )

        controller.close()
      } catch (error) {
        controller.error(error)
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    },
  })
}
```

Client consumption:

```tsx
'use client'
import { useEffect, useState } from 'react'

export default function StreamConsumer() {
  const [messages, setMessages] = useState<string[]>([])

  useEffect(() => {
    const eventSource = new EventSource('/api/stream')

    eventSource.onmessage = (event) => {
      const data = JSON.parse(event.data)

      if (data.type === 'message') {
        setMessages(prev => [...prev, data.content])
      } else if (data.type === 'done') {
        eventSource.close()
      }
    }

    eventSource.onerror = () => {
      eventSource.close()
    }

    return () => eventSource.close()
  }, [])

  return (
    <div>
      {messages.map((msg, i) => <p key={i}>{msg}</p>)}
    </div>
  )
}
```

### CORS Configuration

```tsx
// app/api/public/route.ts
export async function GET(request: Request) {
  const data = { message: 'Public API' }

  return new Response(JSON.stringify(data), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    },
  })
}

export async function OPTIONS(request: Request) {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    },
  })
}
```

---

## Middleware & Authentication

Middleware runs **before** requests are processed, ideal for auth checks, redirects, and header manipulation.

### Basic Middleware Setup

```tsx
// middleware.ts (root of project)
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

export function middleware(request: NextRequest) {
  // Check authentication
  const token = request.cookies.get('auth-token')

  if (!token && request.nextUrl.pathname.startsWith('/chat')) {
    // Redirect to login
    return NextResponse.redirect(new URL('/login', request.url))
  }

  return NextResponse.next()
}

// Configure which routes run middleware
export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico (favicon file)
     * - public folder
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
```

### Supabase SSR Middleware Pattern

```tsx
// middleware.ts
import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        get(name: string) {
          return request.cookies.get(name)?.value
        },
        set(name: string, value: string, options: CookieOptions) {
          request.cookies.set({
            name,
            value,
            ...options,
          })
          response = NextResponse.next({
            request: {
              headers: request.headers,
            },
          })
          response.cookies.set({
            name,
            value,
            ...options,
          })
        },
        remove(name: string, options: CookieOptions) {
          request.cookies.set({
            name,
            value: '',
            ...options,
          })
          response = NextResponse.next({
            request: {
              headers: request.headers,
            },
          })
          response.cookies.set({
            name,
            value: '',
            ...options,
          })
        },
      },
    }
  )

  // Refresh session
  const { data: { user } } = await supabase.auth.getUser()

  // Protect routes
  if (!user && request.nextUrl.pathname.startsWith('/chat')) {
    return NextResponse.redirect(new URL('/login', request.url))
  }

  // Redirect authenticated users away from auth pages
  if (user && (request.nextUrl.pathname === '/login' || request.nextUrl.pathname === '/register')) {
    return NextResponse.redirect(new URL('/chat', request.url))
  }

  return response
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
```

### Creating Supabase Client in Server Components

```tsx
// lib/supabase/server.ts
import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { cookies } from 'next/headers'

export async function createClient() {
  const cookieStore = await cookies()

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        get(name: string) {
          return cookieStore.get(name)?.value
        },
        set(name: string, value: string, options: CookieOptions) {
          try {
            cookieStore.set({ name, value, ...options })
          } catch (error) {
            // Server Component - can't set cookies
          }
        },
        remove(name: string, options: CookieOptions) {
          try {
            cookieStore.set({ name, value: '', ...options })
          } catch (error) {
            // Server Component - can't remove cookies
          }
        },
      },
    }
  )
}

// Usage in Server Component
// app/chat/page.tsx
import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'

export default async function ChatPage() {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const { data: chats } = await supabase
    .from('chats')
    .select('*')
    .eq('user_id', user.id)

  return <ChatList chats={chats} />
}
```

### Client-Side Supabase Client

```tsx
// lib/supabase/client.ts
import { createBrowserClient } from '@supabase/ssr'

export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  )
}

// Usage in Client Component
'use client'
import { createClient } from '@/lib/supabase/client'
import { useEffect, useState } from 'react'

export default function ChatUI() {
  const [user, setUser] = useState(null)
  const supabase = createClient()

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        setUser(session?.user ?? null)
      }
    )

    return () => subscription.unsubscribe()
  }, [])

  return <div>User: {user?.email}</div>
}
```

---

## Performance Optimization

### Bundle Size Optimization

#### Dynamic Imports (Code Splitting)

```tsx
// ❌ Regular import (always loaded)
import HeavyMarkdownEditor from '@/components/markdown-editor'

// ✅ Dynamic import (loaded on demand)
import dynamic from 'next/dynamic'

const MarkdownEditor = dynamic(() => import('@/components/markdown-editor'), {
  loading: () => <p>Loading editor...</p>,
  ssr: false, // Disable SSR for client-only components
})

export default function EditPage() {
  return <MarkdownEditor />
}
```

#### Tree Shaking with Named Imports

```tsx
// ❌ Imports entire library
import _ from 'lodash'
_.debounce(fn, 300)

// ✅ Only imports what you need
import { debounce } from 'lodash-es'
debounce(fn, 300)

// ✅ Even better: use native or smaller alternatives
import debounce from 'just-debounce-it' // 200 bytes vs 70KB
```

### Image Optimization

Always use Next.js `<Image>` component:

```tsx
import Image from 'next/image'

export default function Avatar({ src }: { src: string }) {
  return (
    <Image
      src={src}
      alt="User avatar"
      width={40}
      height={40}
      className="rounded-full"
      priority={false}      // Set true for above-fold images
      quality={85}          // Default: 75
      placeholder="blur"    // Shows blur while loading
      blurDataURL="data:..." // Base64 encoded blur
    />
  )
}
```

For remote images, configure domains:

```tsx
// next.config.js
module.exports = {
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'example.com',
        port: '',
        pathname: '/uploads/**',
      },
    ],
  },
}
```

### Font Optimization

Use `next/font` for automatic font optimization:

```tsx
// app/layout.tsx
import { Inter, Roboto_Mono } from 'next/font/google'

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
})

const robotoMono = Roboto_Mono({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-roboto-mono',
})

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${robotoMono.variable}`}>
      <body className="font-sans">{children}</body>
    </html>
  )
}

// tailwind.config.ts
module.exports = {
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-inter)'],
        mono: ['var(--font-roboto-mono)'],
      },
    },
  },
}
```

### Route Segment Configuration

Control caching and rendering per route:

```tsx
// app/chat/[id]/page.tsx

// Force dynamic rendering (no caching)
export const dynamic = 'force-dynamic'

// Or specify revalidation time
export const revalidate = 60 // Revalidate every 60 seconds

// Use Edge Runtime for faster cold starts
export const runtime = 'edge'

// Fetch cache control
export const fetchCache = 'force-no-store'

export default async function ChatPage() {
  // ...
}
```

| Option | Values | Use Case |
|--------|--------|----------|
| `dynamic` | `'auto'` \| `'force-dynamic'` \| `'force-static'` | Control rendering strategy |
| `revalidate` | `false` \| `number` | ISR revalidation interval (seconds) |
| `runtime` | `'nodejs'` \| `'edge'` | Execution environment |
| `fetchCache` | `'auto'` \| `'force-cache'` \| `'force-no-store'` | Default fetch cache behavior |

### Metadata Optimization

```tsx
// app/layout.tsx
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: {
    template: '%s | Math RAG Chat',
    default: 'Math RAG Chat',
  },
  description: 'AI-powered math tutoring with RAG',
  openGraph: {
    title: 'Math RAG Chat',
    description: 'AI-powered math tutoring',
    images: ['/og-image.png'],
  },
}

// app/chat/[id]/page.tsx
export async function generateMetadata({
  params
}: {
  params: Promise<{ id: string }>
}): Promise<Metadata> {
  const { id } = await params
  const chat = await getChat(id)

  return {
    title: chat.title,
    description: `Chat: ${chat.title}`,
  }
}
```

---

## Security Best Practices

### Environment Variables

```bash
# .env.local (never commit!)
DATABASE_URL="postgresql://..."
OPENAI_API_KEY="sk-..."
SUPABASE_SERVICE_ROLE_KEY="eyJ..."

# Public variables (exposed to browser)
NEXT_PUBLIC_SUPABASE_URL="https://..."
NEXT_PUBLIC_SUPABASE_ANON_KEY="eyJ..."
```

**Rules:**
- Only `NEXT_PUBLIC_*` variables are exposed to the browser
- Access server-only vars in Server Components, Route Handlers, or Middleware
- Never hardcode secrets in code

### Enforcing Server-Only Code

Use `server-only` package to prevent accidental client imports:

```tsx
// lib/db.ts
import 'server-only' // ⚠️ Build error if imported in Client Component

export const db = new PrismaClient({
  datasourceUrl: process.env.DATABASE_URL,
})
```

Install: `npm install server-only`

### Content Security Policy (CSP)

```tsx
// middleware.ts or next.config.js
const cspHeader = `
  default-src 'self';
  script-src 'self' 'unsafe-eval' 'unsafe-inline';
  style-src 'self' 'unsafe-inline';
  img-src 'self' blob: data: https:;
  font-src 'self';
  object-src 'none';
  base-uri 'self';
  form-action 'self';
  frame-ancestors 'none';
  upgrade-insecure-requests;
`

export function middleware(request: NextRequest) {
  const headers = new Headers(request.headers)
  headers.set('Content-Security-Policy', cspHeader.replace(/\s{2,}/g, ' ').trim())

  return NextResponse.next({ headers })
}
```

### API Route Protection

```tsx
// app/api/admin/route.ts
import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'

export async function GET(request: Request) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json(
      { error: 'Unauthorized' },
      { status: 401 }
    )
  }

  // Check admin role
  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'admin') {
    return NextResponse.json(
      { error: 'Forbidden' },
      { status: 403 }
    )
  }

  // Protected logic
  return NextResponse.json({ data: 'Admin data' })
}
```

### Rate Limiting

```tsx
// lib/rate-limit.ts
import { LRUCache } from 'lru-cache'

type Options = {
  uniqueTokenPerInterval?: number
  interval?: number
}

export default function rateLimit(options?: Options) {
  const tokenCache = new LRUCache({
    max: options?.uniqueTokenPerInterval || 500,
    ttl: options?.interval || 60000,
  })

  return {
    check: (limit: number, token: string) =>
      new Promise<void>((resolve, reject) => {
        const tokenCount = (tokenCache.get(token) as number[]) || [0]
        if (tokenCount[0] === 0) {
          tokenCache.set(token, tokenCount)
        }
        tokenCount[0] += 1

        const currentUsage = tokenCount[0]
        const isRateLimited = currentUsage >= limit

        return isRateLimited ? reject() : resolve()
      }),
  }
}

// Usage in API route
const limiter = rateLimit({
  interval: 60 * 1000, // 60 seconds
  uniqueTokenPerInterval: 500,
})

export async function POST(request: Request) {
  try {
    await limiter.check(10, request.headers.get('x-forwarded-for') || 'anonymous')

    // Process request
  } catch {
    return NextResponse.json(
      { error: 'Rate limit exceeded' },
      { status: 429 }
    )
  }
}
```

---

## TypeScript Patterns

### Type-Safe Route Params

```tsx
import { notFound } from 'next/navigation'

type Props = {
  params: Promise<{ id: string }>
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}

export default async function ChatPage({ params, searchParams }: Props) {
  const { id } = await params
  const { filter } = await searchParams

  // Type-safe access
  const chat = await db.chat.findUnique({ where: { id } })

  if (!chat) {
    notFound()
  }

  return <ChatUI chat={chat} />
}
```

### Type-Safe Route Handlers

```tsx
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

const ChatSchema = z.object({
  title: z.string().min(1).max(100),
  userId: z.string().uuid(),
})

type ChatCreateInput = z.infer<typeof ChatSchema>

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()

    // Validate with Zod
    const validatedData = ChatSchema.parse(body)

    const chat = await db.chat.create({
      data: validatedData,
    })

    return NextResponse.json<{ chat: Chat }>({ chat })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Validation failed', details: error.errors },
        { status: 400 }
      )
    }

    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
```

### Type-Safe Metadata

```tsx
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Chat',
  description: 'AI-powered chat',
  openGraph: {
    title: 'Chat',
    description: 'AI-powered chat',
    type: 'website',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Chat',
    description: 'AI-powered chat',
  },
}
```

### Type-Safe Server Actions

```tsx
'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

const MessageSchema = z.object({
  chatId: z.string(),
  content: z.string().min(1).max(5000),
})

export async function createMessage(formData: FormData) {
  const validatedFields = MessageSchema.safeParse({
    chatId: formData.get('chatId'),
    content: formData.get('content'),
  })

  if (!validatedFields.success) {
    return {
      errors: validatedFields.error.flatten().fieldErrors,
    }
  }

  const { chatId, content } = validatedFields.data

  await db.message.create({
    data: {
      chatId,
      content,
    },
  })

  revalidatePath(`/chat/${chatId}`)

  return { success: true }
}

// Usage in Client Component
'use client'

export default function ChatInput({ chatId }: { chatId: string }) {
  const formAction = async (formData: FormData) => {
    const result = await createMessage(formData)

    if (result.errors) {
      console.error(result.errors)
    }
  }

  return (
    <form action={formAction}>
      <input type="hidden" name="chatId" value={chatId} />
      <textarea name="content" />
      <button type="submit">Send</button>
    </form>
  )
}
```

---

## Quick Reference: Chat App Checklist

### Setup
- [ ] Server Components for data fetching (chat history, user data)
- [ ] Client Components for interactivity (input, real-time updates)
- [ ] Supabase SSR middleware for auth
- [ ] Route handlers for streaming LLM responses

### Streaming
- [ ] Use `loading.tsx` for page-level loading states
- [ ] Use `<Suspense>` for component-level streaming
- [ ] Implement SSE or `StreamingTextResponse` for LLM chat
- [ ] Handle errors with `error.tsx` boundaries

### Security
- [ ] Server-only imports for sensitive code
- [ ] Environment variables properly scoped
- [ ] API route authentication checks
- [ ] Rate limiting on chat endpoints

### Performance
- [ ] Dynamic imports for heavy components
- [ ] Image optimization with `next/image`
- [ ] Font optimization with `next/font`
- [ ] Parallel data fetching where possible

### TypeScript
- [ ] Zod schemas for API validation
- [ ] Type-safe route params and search params
- [ ] Proper error handling with discriminated unions

---

## Additional Resources

- [Next.js Documentation](https://nextjs.org/docs)
- [React Server Components RFC](https://github.com/reactjs/rfcs/blob/main/text/0188-server-components.md)
- [Vercel AI SDK](https://sdk.vercel.ai/docs)
- [Supabase SSR Guide](https://supabase.com/docs/guides/auth/server-side/nextjs)

---

**Last Updated:** February 2026
**Next.js Version:** 15.x
