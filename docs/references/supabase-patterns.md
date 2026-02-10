# Supabase Best Practices Reference (2026)

This document covers Supabase best practices for building a chat application with RAG (Retrieval Augmented Generation), focusing on Next.js App Router integration, authentication, vector search, full-text search, and storage.

## Table of Contents

1. [Supabase SSR (@supabase/ssr)](#supabase-ssr-supabasesssr)
2. [Supabase Auth](#supabase-auth)
3. [pgvector](#pgvector)
4. [Full-Text Search](#full-text-search)
5. [Row Level Security (RLS)](#row-level-security-rls)
6. [Supabase Storage](#supabase-storage)
7. [Database Migrations](#database-migrations)
8. [Hybrid Search (Vector + Full-Text)](#hybrid-search-vector--full-text)

---

## Supabase SSR (@supabase/ssr)

### Overview

The `@supabase/ssr` package is the official way to use Supabase with server-side rendering frameworks like Next.js. As of 2026, it provides improved cookie handling and better TypeScript support.

### Installation

```bash
npm install @supabase/supabase-js @supabase/ssr
```

### Environment Variables

Create a `.env.local` file:

```env
NEXT_PUBLIC_SUPABASE_URL=your-project-url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
```

### Client Creation Patterns

#### 1. Server Component Client

For use in Server Components, Server Actions, and Route Handlers:

```typescript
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
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            )
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing
            // user sessions.
          }
        },
      },
    }
  )
}
```

**Usage in Server Components:**

```typescript
// app/dashboard/page.tsx
import { createClient } from '@/lib/supabase/server'

export default async function DashboardPage() {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const { data: chats } = await supabase
    .from('chats')
    .select('*')
    .eq('user_id', user.id)

  return <div>{/* Render chats */}</div>
}
```

**Usage in Server Actions:**

```typescript
// app/actions/chat.ts
'use server'

import { createClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'

export async function createChat(formData: FormData) {
  const supabase = await createClient()
  const title = formData.get('title') as string

  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    throw new Error('Not authenticated')
  }

  const { data, error } = await supabase
    .from('chats')
    .insert({ title, user_id: user.id })
    .select()
    .single()

  if (error) throw error

  revalidatePath('/dashboard')
  return data
}
```

**Usage in Route Handlers:**

```typescript
// app/api/chats/route.ts
import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'

export async function GET(request: Request) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data, error } = await supabase
    .from('chats')
    .select('*')
    .eq('user_id', user.id)

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json(data)
}
```

#### 2. Client Component Client

For use in Client Components:

```typescript
// lib/supabase/client.ts
import { createBrowserClient } from '@supabase/ssr'

export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  )
}
```

**Usage in Client Components:**

```typescript
'use client'

import { createClient } from '@/lib/supabase/client'
import { useEffect, useState } from 'react'

export function ChatList() {
  const [chats, setChats] = useState([])
  const supabase = createClient()

  useEffect(() => {
    async function fetchChats() {
      const { data } = await supabase
        .from('chats')
        .select('*')
        .order('created_at', { ascending: false })

      if (data) setChats(data)
    }

    fetchChats()

    // Subscribe to realtime changes
    const channel = supabase
      .channel('chats')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'chats' },
        (payload) => {
          fetchChats() // Refetch on any change
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [supabase])

  return <div>{/* Render chats */}</div>
}
```

#### 3. Middleware Client

For session management and protected routes:

```typescript
// middleware.ts
import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) =>
            request.cookies.set(name, value)
          )
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  // IMPORTANT: Avoid writing any logic between createServerClient and
  // supabase.auth.getUser(). A simple mistake could make it very hard to debug
  // issues with users being randomly logged out.

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (
    !user &&
    !request.nextUrl.pathname.startsWith('/login') &&
    !request.nextUrl.pathname.startsWith('/signup') &&
    !request.nextUrl.pathname.startsWith('/auth')
  ) {
    // No user, redirect to login
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return NextResponse.redirect(url)
  }

  // IMPORTANT: You *must* return the supabaseResponse object as it is. If you're
  // creating a new response object with NextResponse.next() make sure to:
  // 1. Pass the request in it, like so:
  //    const myNewResponse = NextResponse.next({ request })
  // 2. Copy over the cookies, like so:
  //    myNewResponse.cookies.setAll(supabaseResponse.cookies.getAll())
  // 3. Change the myNewResponse object to fit your needs, but avoid changing
  //    the cookies!
  // 4. Finally:
  //    return myNewResponse
  // If this is not done, you may be causing the browser and server to go out
  // of sync and terminate the user's session prematurely!

  return supabaseResponse
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * Feel free to modify this pattern to include more paths.
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
```

### Key Changes from Earlier Versions

1. **Async cookies()**: In Next.js 15+, the `cookies()` function is async, so you must `await` it.
2. **setAll() try-catch**: The `setAll` method should be wrapped in a try-catch when called from Server Components.
3. **Middleware pattern**: The middleware pattern emphasizes returning the `supabaseResponse` object to preserve cookie state.

---

## Supabase Auth

### Email/Password Authentication

#### Sign Up

```typescript
// app/actions/auth.ts
'use server'

import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'

export async function signUp(formData: FormData) {
  const supabase = await createClient()
  const email = formData.get('email') as string
  const password = formData.get('password') as string

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: `${process.env.NEXT_PUBLIC_APP_URL}/auth/callback`,
    },
  })

  if (error) {
    throw error
  }

  redirect('/check-email')
}
```

#### Sign In

```typescript
export async function signIn(formData: FormData) {
  const supabase = await createClient()
  const email = formData.get('email') as string
  const password = formData.get('password') as string

  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  })

  if (error) {
    throw error
  }

  redirect('/dashboard')
}
```

#### Sign Out

```typescript
export async function signOut() {
  const supabase = await createClient()
  await supabase.auth.signOut()
  redirect('/login')
}
```

#### Auth Callback Route Handler

Handle email confirmation and OAuth callbacks:

```typescript
// app/auth/callback/route.ts
import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get('code')
  const next = searchParams.get('next') ?? '/dashboard'

  if (code) {
    const supabase = await createClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)

    if (!error) {
      const forwardedHost = request.headers.get('x-forwarded-host')
      const isLocalEnv = process.env.NODE_ENV === 'development'

      if (isLocalEnv) {
        return NextResponse.redirect(`${origin}${next}`)
      } else if (forwardedHost) {
        return NextResponse.redirect(`https://${forwardedHost}${next}`)
      } else {
        return NextResponse.redirect(`${origin}${next}`)
      }
    }
  }

  // Return the user to an error page with instructions
  return NextResponse.redirect(`${origin}/auth/auth-code-error`)
}
```

### Session Management

#### Get Current User

```typescript
// Server Component
const supabase = await createClient()
const { data: { user } } = await supabase.auth.getUser()
```

#### Listen to Auth Changes (Client)

```typescript
'use client'

import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import { useEffect } from 'react'

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const supabase = createClient()

  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN') {
        router.refresh()
      }
      if (event === 'SIGNED_OUT') {
        router.push('/login')
      }
    })

    return () => subscription.unsubscribe()
  }, [router, supabase])

  return <>{children}</>
}
```

### Database Trigger for Profile Creation

Automatically create a user profile when a new user signs up:

```sql
-- Migration: create profiles table and trigger
CREATE TABLE public.profiles (
  id UUID REFERENCES auth.users(id) ON DELETE CASCADE PRIMARY KEY,
  email TEXT,
  full_name TEXT,
  avatar_url TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Enable RLS
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- RLS policies
CREATE POLICY "Users can view their own profile"
  ON public.profiles FOR SELECT
  USING (auth.uid() = id);

CREATE POLICY "Users can update their own profile"
  ON public.profiles FOR UPDATE
  USING (auth.uid() = id);

-- Function to create profile on signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name)
  VALUES (
    NEW.id,
    NEW.email,
    NEW.raw_user_meta_data->>'full_name'
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Trigger to call function on new user
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Update updated_at timestamp
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER handle_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
```

### JWT Handling

The JWT is automatically managed by Supabase and stored in cookies. To access custom claims:

```typescript
const supabase = await createClient()
const { data: { session } } = await supabase.auth.getSession()

if (session) {
  const jwt = session.access_token
  // Decode to access custom claims if needed
}
```

### Protected Routes Best Practices

1. **Use Middleware**: Handle auth at the edge for best performance
2. **Check user in Server Components**: Always verify `auth.getUser()` for sensitive pages
3. **Loading states**: Show loading UI while checking auth state
4. **Redirects**: Use Next.js `redirect()` for server-side redirects

---

## pgvector

### Setup and Installation

Enable the pgvector extension:

```sql
-- Migration: enable pgvector
CREATE EXTENSION IF NOT EXISTS vector;
```

### Table Schema for Document Embeddings

```sql
-- Migration: create documents table with vector column
CREATE TABLE public.documents (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  -- Vector column: adjust dimensions based on your embedding model
  -- OpenAI text-embedding-3-small: 1536 dimensions
  -- OpenAI text-embedding-3-large: 3072 dimensions
  embedding vector(1536),
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Enable RLS
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;

-- RLS policies
CREATE POLICY "Users can view their own documents"
  ON public.documents FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own documents"
  ON public.documents FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own documents"
  ON public.documents FOR UPDATE
  USING (auth.uid() = user_id);

CREATE POLICY "Users can delete their own documents"
  ON public.documents FOR DELETE
  USING (auth.uid() = user_id);
```

### Vector Index Types

As of 2026, pgvector supports two main index types:

#### 1. IVFFlat (Inverted File Flat)

- **Best for**: Medium-sized datasets (up to ~1M vectors)
- **Pros**: Faster to build, good recall with proper tuning
- **Cons**: Lower recall than HNSW, requires periodic rebuilding

```sql
-- Create IVFFlat index
-- lists parameter: typically sqrt(row_count) for good balance
-- For 100k rows: lists = 316
-- For 1M rows: lists = 1000
CREATE INDEX documents_embedding_idx ON public.documents
USING ivfflat (embedding vector_cosine_ops)
WITH (lists = 100);
```

#### 2. HNSW (Hierarchical Navigable Small World)

- **Best for**: Large datasets (1M+ vectors), production workloads
- **Pros**: Better recall, faster queries, no need to rebuild
- **Cons**: Slower to build, uses more memory

```sql
-- Create HNSW index (RECOMMENDED for production)
-- m: max connections per layer (higher = better recall, more memory)
--    Default: 16, Range: 2-100
-- ef_construction: size of dynamic candidate list during construction
--    Default: 64, Range: 4-1000
--    Higher values = better recall, slower build
CREATE INDEX documents_embedding_idx ON public.documents
USING hnsw (embedding vector_cosine_ops)
WITH (m = 16, ef_construction = 64);
```

### Distance Functions

Choose the right distance function based on your embeddings:

| Function | Operator | When to Use |
|----------|----------|-------------|
| **Cosine Distance** | `<=>` | Most common. Use for normalized embeddings (OpenAI, Cohere) |
| **Inner Product** | `<#>` | Use for embeddings optimized for dot product |
| **L2 Distance** | `<->` | Use for embeddings that rely on Euclidean distance |

**Examples:**

```sql
-- Cosine distance (most common)
CREATE INDEX ON documents USING hnsw (embedding vector_cosine_ops);

-- Inner product (negative to get similarity)
CREATE INDEX ON documents USING hnsw (embedding vector_ip_ops);

-- L2 distance
CREATE INDEX ON documents USING hnsw (embedding vector_l2_ops);
```

### RPC Function for Vector Similarity Search

Create an efficient RPC function for querying similar documents:

```sql
-- Migration: create similarity search function
CREATE OR REPLACE FUNCTION match_documents(
  query_embedding vector(1536),
  match_threshold float DEFAULT 0.5,
  match_count int DEFAULT 10,
  filter_user_id uuid DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  title text,
  content text,
  metadata jsonb,
  similarity float
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  SELECT
    documents.id,
    documents.title,
    documents.content,
    documents.metadata,
    1 - (documents.embedding <=> query_embedding) AS similarity
  FROM documents
  WHERE
    (filter_user_id IS NULL OR documents.user_id = filter_user_id)
    AND 1 - (documents.embedding <=> query_embedding) > match_threshold
  ORDER BY documents.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;
```

**Usage from Next.js:**

```typescript
const supabase = await createClient()
const { data: { user } } = await supabase.auth.getUser()

// Get embedding from your model (e.g., OpenAI)
const embeddingResponse = await openai.embeddings.create({
  model: 'text-embedding-3-small',
  input: query,
})
const queryEmbedding = embeddingResponse.data[0].embedding

// Search for similar documents
const { data, error } = await supabase.rpc('match_documents', {
  query_embedding: queryEmbedding,
  match_threshold: 0.7,
  match_count: 5,
  filter_user_id: user?.id,
})
```

### Performance Tuning

1. **Index Parameters**:
   - Start with defaults (HNSW: m=16, ef_construction=64)
   - Increase `m` for better recall (at cost of memory)
   - Increase `ef_construction` for better index quality (slower build)

2. **Query Performance**:
   - Use appropriate `match_threshold` to filter low-quality results
   - Limit `match_count` to only what you need
   - Consider caching frequently accessed embeddings

3. **Batch Operations**:
   - Insert embeddings in batches when possible
   - Build indexes after bulk inserts, not during

4. **Monitoring**:
   ```sql
   -- Check index size
   SELECT pg_size_pretty(pg_relation_size('documents_embedding_idx'));

   -- Analyze query performance
   EXPLAIN ANALYZE
   SELECT * FROM documents
   ORDER BY embedding <=> '[0.1, 0.2, ...]'::vector
   LIMIT 10;
   ```

---

## Full-Text Search

### PostgreSQL Text Search with Norwegian Support

PostgreSQL has built-in support for Norwegian text search (both Bokmål and Nynorsk).

#### Basic Setup

```sql
-- Migration: add full-text search to documents
ALTER TABLE public.documents
ADD COLUMN content_tsv tsvector
GENERATED ALWAYS AS (
  to_tsvector('norwegian', coalesce(title, '') || ' ' || coalesce(content, ''))
) STORED;

-- Create GIN index for fast text search
CREATE INDEX documents_content_tsv_idx ON public.documents
USING gin(content_tsv);
```

#### Norwegian Language Configuration

PostgreSQL includes pre-built text search configurations for Norwegian:

- `norwegian`: General Norwegian (Bokmål)
- `simple`: No language-specific processing (useful for mixed-language content)

```sql
-- View available configurations
SELECT cfgname FROM pg_ts_config;

-- View stop words for Norwegian
SELECT * FROM pg_ts_dict WHERE dictname = 'norwegian_stem';
```

#### Custom Norwegian Configuration (Optional)

If you need custom stop words or stemming:

```sql
-- Create custom Norwegian configuration
CREATE TEXT SEARCH CONFIGURATION public.norwegian_custom (COPY = pg_catalog.norwegian);

-- Add custom stop words
CREATE TEXT SEARCH DICTIONARY norwegian_stopwords (
  TEMPLATE = pg_catalog.simple,
  STOPWORDS = norwegian
);

ALTER TEXT SEARCH CONFIGURATION public.norwegian_custom
  ALTER MAPPING FOR asciiword, asciihword, hword_asciipart, word, hword, hword_part
  WITH norwegian_stopwords, norwegian_stem;
```

#### Search Queries

```sql
-- Basic search
SELECT * FROM documents
WHERE content_tsv @@ to_tsquery('norwegian', 'matematikk & likninger');

-- Search with ranking
SELECT
  id,
  title,
  content,
  ts_rank(content_tsv, query) AS rank
FROM documents, to_tsquery('norwegian', 'matematikk & likninger') query
WHERE content_tsv @@ query
ORDER BY rank DESC;

-- Phrase search
SELECT * FROM documents
WHERE content_tsv @@ phraseto_tsquery('norwegian', 'lineær algebra');

-- Websearch-style query (user-friendly)
SELECT * FROM documents
WHERE content_tsv @@ websearch_to_tsquery('norwegian', 'matematikk og fysikk');
```

#### RPC Function for Full-Text Search

```sql
-- Migration: create full-text search function
CREATE OR REPLACE FUNCTION search_documents(
  search_query text,
  filter_user_id uuid DEFAULT NULL,
  result_limit int DEFAULT 10
)
RETURNS TABLE (
  id uuid,
  title text,
  content text,
  metadata jsonb,
  rank real
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  SELECT
    documents.id,
    documents.title,
    documents.content,
    documents.metadata,
    ts_rank(documents.content_tsv, websearch_to_tsquery('norwegian', search_query)) AS rank
  FROM documents
  WHERE
    documents.content_tsv @@ websearch_to_tsquery('norwegian', search_query)
    AND (filter_user_id IS NULL OR documents.user_id = filter_user_id)
  ORDER BY rank DESC
  LIMIT result_limit;
END;
$$;
```

**Usage from Next.js:**

```typescript
const supabase = await createClient()
const { data: { user } } = await supabase.auth.getUser()

const { data, error } = await supabase.rpc('search_documents', {
  search_query: 'matematikk og fysikk',
  filter_user_id: user?.id,
  result_limit: 10,
})
```

### Advanced: Highlighting Search Results

```sql
CREATE OR REPLACE FUNCTION search_documents_with_highlights(
  search_query text,
  filter_user_id uuid DEFAULT NULL,
  result_limit int DEFAULT 10
)
RETURNS TABLE (
  id uuid,
  title text,
  content text,
  highlighted text,
  metadata jsonb,
  rank real
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  SELECT
    documents.id,
    documents.title,
    documents.content,
    ts_headline(
      'norwegian',
      documents.content,
      websearch_to_tsquery('norwegian', search_query),
      'StartSel=<mark>, StopSel=</mark>, MaxWords=50, MinWords=25'
    ) AS highlighted,
    documents.metadata,
    ts_rank(documents.content_tsv, websearch_to_tsquery('norwegian', search_query)) AS rank
  FROM documents
  WHERE
    documents.content_tsv @@ websearch_to_tsquery('norwegian', search_query)
    AND (filter_user_id IS NULL OR documents.user_id = filter_user_id)
  ORDER BY rank DESC
  LIMIT result_limit;
END;
$$;
```

---

## Row Level Security (RLS)

### RLS Best Practices

1. **Always enable RLS**: Never expose tables without RLS in production
2. **Test policies**: Verify policies work as intended before deploying
3. **Use auth.uid()**: This function returns the authenticated user's ID
4. **Security definer functions**: Be careful with `SECURITY DEFINER` - it bypasses RLS
5. **Performance**: Simple policies are fast; complex JOINs can be slow

### Common RLS Patterns

#### 1. User Owns Data

Most common pattern for user-specific data:

```sql
-- Users can only see their own data
CREATE POLICY "Users can view own data"
  ON public.documents FOR SELECT
  USING (auth.uid() = user_id);

-- Users can only insert their own data
CREATE POLICY "Users can insert own data"
  ON public.documents FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- Users can only update their own data
CREATE POLICY "Users can update own data"
  ON public.documents FOR UPDATE
  USING (auth.uid() = user_id);

-- Users can only delete their own data
CREATE POLICY "Users can delete own data"
  ON public.documents FOR DELETE
  USING (auth.uid() = user_id);
```

#### 2. Shared Read Access

Allow users to share documents with others:

```sql
CREATE TABLE public.document_shares (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  document_id UUID REFERENCES public.documents(id) ON DELETE CASCADE NOT NULL,
  shared_with_user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
  UNIQUE(document_id, shared_with_user_id)
);

ALTER TABLE public.document_shares ENABLE ROW LEVEL SECURITY;

-- Owner can always view
CREATE POLICY "Owner can view documents"
  ON public.documents FOR SELECT
  USING (auth.uid() = user_id);

-- Shared users can view
CREATE POLICY "Shared users can view documents"
  ON public.documents FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.document_shares
      WHERE document_shares.document_id = documents.id
        AND document_shares.shared_with_user_id = auth.uid()
    )
  );
```

#### 3. Organization/Team Access

Multi-tenant pattern:

```sql
CREATE TABLE public.organizations (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE TABLE public.organization_members (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
  UNIQUE(organization_id, user_id)
);

-- Add organization_id to documents
ALTER TABLE public.documents
ADD COLUMN organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;

-- Members can view organization documents
CREATE POLICY "Organization members can view documents"
  ON public.documents FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.organization_members
      WHERE organization_members.organization_id = documents.organization_id
        AND organization_members.user_id = auth.uid()
    )
  );

-- Only admins and owners can insert
CREATE POLICY "Organization admins can insert documents"
  ON public.documents FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.organization_members
      WHERE organization_members.organization_id = documents.organization_id
        AND organization_members.user_id = auth.uid()
        AND organization_members.role IN ('owner', 'admin')
    )
  );
```

#### 4. Public Read, Authenticated Write

For public content:

```sql
-- Anyone can read
CREATE POLICY "Public read access"
  ON public.documents FOR SELECT
  USING (true);

-- Only authenticated users can write
CREATE POLICY "Authenticated users can insert"
  ON public.documents FOR INSERT
  WITH CHECK (auth.uid() IS NOT NULL);
```

### Performance Considerations

#### Indexing for RLS

Add indexes on columns used in RLS policies:

```sql
-- If filtering by user_id in RLS
CREATE INDEX documents_user_id_idx ON public.documents(user_id);

-- If filtering by organization_id
CREATE INDEX documents_organization_id_idx ON public.documents(organization_id);
```

#### Avoiding N+1 Queries

Use JOINs carefully in policies. Consider materialized views or caching for complex policies:

```sql
-- Instead of multiple subqueries, use a single JOIN
CREATE POLICY "Efficient shared access"
  ON public.documents FOR SELECT
  USING (
    auth.uid() = user_id
    OR
    auth.uid() IN (
      SELECT shared_with_user_id
      FROM public.document_shares
      WHERE document_id = documents.id
    )
  );
```

#### Testing RLS Policies

```sql
-- Test as a specific user
BEGIN;
SET LOCAL role TO authenticated;
SET LOCAL request.jwt.claims.sub TO 'user-uuid-here';

-- Run your query
SELECT * FROM documents;

ROLLBACK;
```

---

## Supabase Storage

### Bucket Creation

```sql
-- Create a bucket via SQL
INSERT INTO storage.buckets (id, name, public)
VALUES ('avatars', 'avatars', true);

INSERT INTO storage.buckets (id, name, public)
VALUES ('documents', 'documents', false);
```

Or via Supabase Dashboard or client:

```typescript
const { data, error } = await supabase.storage.createBucket('documents', {
  public: false,
  fileSizeLimit: 52428800, // 50MB
  allowedMimeTypes: ['application/pdf', 'image/*'],
})
```

### Storage Policies

#### Public Bucket (e.g., Avatars)

```sql
-- Anyone can read from public bucket
CREATE POLICY "Public avatar access"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'avatars');

-- Authenticated users can upload
CREATE POLICY "Authenticated users can upload avatars"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'avatars'
    AND auth.uid() IS NOT NULL
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- Users can update their own avatars
CREATE POLICY "Users can update own avatars"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'avatars'
    AND auth.uid() = (storage.foldername(name))[1]::uuid
  );

-- Users can delete their own avatars
CREATE POLICY "Users can delete own avatars"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'avatars'
    AND auth.uid() = (storage.foldername(name))[1]::uuid
  );
```

#### Private Bucket (e.g., Documents)

```sql
-- Users can read their own files
CREATE POLICY "Users can read own documents"
  ON storage.objects FOR SELECT
  USING (
    bucket_id = 'documents'
    AND auth.uid() = (storage.foldername(name))[1]::uuid
  );

-- Users can upload to their own folder
CREATE POLICY "Users can upload own documents"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'documents'
    AND auth.uid() = (storage.foldername(name))[1]::uuid
  );

-- Users can update their own files
CREATE POLICY "Users can update own documents"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'documents'
    AND auth.uid() = (storage.foldername(name))[1]::uuid
  );

-- Users can delete their own files
CREATE POLICY "Users can delete own documents"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'documents'
    AND auth.uid() = (storage.foldername(name))[1]::uuid
  );
```

### Per-User File Paths

Organize files by user ID:

```
/avatars/{user_id}/avatar.png
/documents/{user_id}/{filename}
/documents/{user_id}/chat-{chat_id}/{filename}
```

### File Upload Pattern

```typescript
// app/actions/upload.ts
'use server'

import { createClient } from '@/lib/supabase/server'

export async function uploadFile(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    throw new Error('Not authenticated')
  }

  const file = formData.get('file') as File
  const chatId = formData.get('chatId') as string

  // Create unique filename
  const fileExt = file.name.split('.').pop()
  const fileName = `${Date.now()}.${fileExt}`
  const filePath = `${user.id}/chat-${chatId}/${fileName}`

  // Upload file
  const { data, error } = await supabase.storage
    .from('documents')
    .upload(filePath, file, {
      cacheControl: '3600',
      upsert: false,
    })

  if (error) {
    throw error
  }

  // Get public URL (for public buckets) or signed URL (for private buckets)
  const { data: { signedUrl } } = await supabase.storage
    .from('documents')
    .createSignedUrl(filePath, 3600) // 1 hour expiry

  return {
    path: data.path,
    url: signedUrl,
  }
}
```

### Client-Side Upload (with Progress)

```typescript
'use client'

import { createClient } from '@/lib/supabase/client'
import { useState } from 'react'

export function FileUpload({ chatId }: { chatId: string }) {
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState(0)
  const supabase = createClient()

  async function uploadFile(event: React.ChangeEvent<HTMLInputElement>) {
    try {
      setUploading(true)
      setProgress(0)

      if (!event.target.files || event.target.files.length === 0) {
        return
      }

      const file = event.target.files[0]
      const fileExt = file.name.split('.').pop()
      const fileName = `${Date.now()}.${fileExt}`

      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error('Not authenticated')

      const filePath = `${user.id}/chat-${chatId}/${fileName}`

      const { error } = await supabase.storage
        .from('documents')
        .upload(filePath, file, {
          cacheControl: '3600',
          upsert: false,
        })

      if (error) throw error

      alert('File uploaded!')
    } catch (error) {
      alert('Error uploading file!')
      console.error(error)
    } finally {
      setUploading(false)
      setProgress(0)
    }
  }

  return (
    <div>
      <input
        type="file"
        onChange={uploadFile}
        disabled={uploading}
      />
      {uploading && <div>Uploading... {progress}%</div>}
    </div>
  )
}
```

### Image Upload with Optimization

```typescript
import sharp from 'sharp'

export async function uploadOptimizedImage(file: File, userId: string) {
  const supabase = await createClient()

  // Convert to buffer
  const arrayBuffer = await file.arrayBuffer()
  const buffer = Buffer.from(arrayBuffer)

  // Optimize image
  const optimizedBuffer = await sharp(buffer)
    .resize(800, 800, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 80 })
    .toBuffer()

  const fileName = `${Date.now()}.jpg`
  const filePath = `${userId}/${fileName}`

  const { data, error } = await supabase.storage
    .from('avatars')
    .upload(filePath, optimizedBuffer, {
      contentType: 'image/jpeg',
      cacheControl: '3600',
      upsert: true,
    })

  if (error) throw error

  const { data: { publicUrl } } = supabase.storage
    .from('avatars')
    .getPublicUrl(filePath)

  return publicUrl
}
```

### Deleting Files

```typescript
export async function deleteFile(filePath: string) {
  const supabase = await createClient()

  const { error } = await supabase.storage
    .from('documents')
    .remove([filePath])

  if (error) throw error
}
```

---

## Database Migrations

### Supabase CLI Setup

```bash
# Install Supabase CLI
npm install -g supabase

# Login
supabase login

# Link to your project
supabase link --project-ref your-project-ref

# Initialize (if not already done)
supabase init
```

### Migration Workflow

#### 1. Create a New Migration

```bash
supabase migration new create_documents_table
```

This creates a file in `supabase/migrations/` with a timestamp.

#### 2. Write Migration SQL

```sql
-- supabase/migrations/20260210120000_create_documents_table.sql

-- Enable extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "vector";

-- Create documents table
CREATE TABLE public.documents (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  embedding vector(1536),
  content_tsv tsvector GENERATED ALWAYS AS (
    to_tsvector('norwegian', coalesce(title, '') || ' ' || coalesce(content, ''))
  ) STORED,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Indexes
CREATE INDEX documents_user_id_idx ON public.documents(user_id);
CREATE INDEX documents_embedding_idx ON public.documents
  USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64);
CREATE INDEX documents_content_tsv_idx ON public.documents USING gin(content_tsv);

-- Enable RLS
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;

-- RLS Policies
CREATE POLICY "Users can view own documents"
  ON public.documents FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own documents"
  ON public.documents FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own documents"
  ON public.documents FOR UPDATE
  USING (auth.uid() = user_id);

CREATE POLICY "Users can delete own documents"
  ON public.documents FOR DELETE
  USING (auth.uid() = user_id);

-- Trigger for updated_at
CREATE TRIGGER handle_documents_updated_at
  BEFORE UPDATE ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
```

#### 3. Test Migration Locally

```bash
# Start local Supabase
supabase start

# Apply migrations
supabase db reset

# Or apply specific migration
supabase migration up
```

#### 4. Deploy to Production

```bash
# Push migrations to remote
supabase db push

# Or use the dashboard to review and apply
```

### Seed Data

Create a seed file:

```sql
-- supabase/seed.sql

-- Insert test users (only works locally)
INSERT INTO auth.users (id, email)
VALUES
  ('00000000-0000-0000-0000-000000000001', 'test@example.com'),
  ('00000000-0000-0000-0000-000000000002', 'admin@example.com')
ON CONFLICT (id) DO NOTHING;

-- Insert test data
INSERT INTO public.documents (user_id, title, content)
VALUES
  ('00000000-0000-0000-0000-000000000001', 'Pythagorean Theorem', 'In a right triangle, a² + b² = c²'),
  ('00000000-0000-0000-0000-000000000001', 'Quadratic Formula', 'x = (-b ± √(b² - 4ac)) / 2a')
ON CONFLICT DO NOTHING;
```

Apply seed:

```bash
supabase db reset --seed
```

### Migration Best Practices

1. **One migration per feature**: Keep migrations focused and atomic
2. **Never edit existing migrations**: Create new migrations to modify tables
3. **Test locally first**: Always test with `supabase db reset` before pushing
4. **Idempotent migrations**: Use `IF NOT EXISTS`, `ON CONFLICT`, etc.
5. **Rollback plan**: Some migrations can't be easily rolled back (e.g., dropping columns)
6. **Version control**: Commit migrations to git
7. **Document complex migrations**: Add comments explaining the why

### Common Migration Patterns

#### Add Column

```sql
ALTER TABLE public.documents
ADD COLUMN IF NOT EXISTS views INTEGER DEFAULT 0;
```

#### Modify Column

```sql
-- Change column type
ALTER TABLE public.documents
ALTER COLUMN title TYPE VARCHAR(500);

-- Add constraint
ALTER TABLE public.documents
ADD CONSTRAINT title_not_empty CHECK (length(title) > 0);
```

#### Create Function

```sql
CREATE OR REPLACE FUNCTION increment_views(document_id UUID)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE public.documents
  SET views = views + 1
  WHERE id = document_id;
END;
$$;
```

#### Backfill Data

```sql
-- Update existing rows
UPDATE public.documents
SET views = 0
WHERE views IS NULL;
```

---

## Hybrid Search (Vector + Full-Text)

Combine vector similarity search with full-text search for best results.

### Approach 1: Reciprocal Rank Fusion (RRF)

RRF is a simple and effective way to combine results from multiple ranking systems.

```sql
CREATE OR REPLACE FUNCTION hybrid_search(
  query_text text,
  query_embedding vector(1536),
  match_count int DEFAULT 10,
  filter_user_id uuid DEFAULT NULL,
  full_text_weight float DEFAULT 0.5,
  semantic_weight float DEFAULT 0.5
)
RETURNS TABLE (
  id uuid,
  title text,
  content text,
  metadata jsonb,
  score float
)
LANGUAGE plpgsql
AS $$
DECLARE
  rrf_k CONSTANT int := 60; -- RRF constant, typically 60
BEGIN
  RETURN QUERY
  WITH full_text_results AS (
    SELECT
      documents.id,
      documents.title,
      documents.content,
      documents.metadata,
      ROW_NUMBER() OVER (ORDER BY ts_rank(documents.content_tsv, websearch_to_tsquery('norwegian', query_text)) DESC) AS rank_ix
    FROM documents
    WHERE
      documents.content_tsv @@ websearch_to_tsquery('norwegian', query_text)
      AND (filter_user_id IS NULL OR documents.user_id = filter_user_id)
    ORDER BY ts_rank(documents.content_tsv, websearch_to_tsquery('norwegian', query_text)) DESC
    LIMIT match_count * 2
  ),
  semantic_results AS (
    SELECT
      documents.id,
      documents.title,
      documents.content,
      documents.metadata,
      ROW_NUMBER() OVER (ORDER BY documents.embedding <=> query_embedding) AS rank_ix
    FROM documents
    WHERE filter_user_id IS NULL OR documents.user_id = filter_user_id
    ORDER BY documents.embedding <=> query_embedding
    LIMIT match_count * 2
  )
  SELECT
    COALESCE(full_text_results.id, semantic_results.id) AS id,
    COALESCE(full_text_results.title, semantic_results.title) AS title,
    COALESCE(full_text_results.content, semantic_results.content) AS content,
    COALESCE(full_text_results.metadata, semantic_results.metadata) AS metadata,
    (
      COALESCE(1.0 / (rrf_k + full_text_results.rank_ix), 0.0) * full_text_weight +
      COALESCE(1.0 / (rrf_k + semantic_results.rank_ix), 0.0) * semantic_weight
    ) AS score
  FROM full_text_results
  FULL OUTER JOIN semantic_results ON full_text_results.id = semantic_results.id
  ORDER BY score DESC
  LIMIT match_count;
END;
$$;
```

### Approach 2: Weighted Scoring

Combine normalized scores from both search methods:

```sql
CREATE OR REPLACE FUNCTION hybrid_search_weighted(
  query_text text,
  query_embedding vector(1536),
  match_count int DEFAULT 10,
  filter_user_id uuid DEFAULT NULL,
  full_text_weight float DEFAULT 0.3,
  semantic_weight float DEFAULT 0.7
)
RETURNS TABLE (
  id uuid,
  title text,
  content text,
  metadata jsonb,
  fts_score float,
  semantic_score float,
  combined_score float
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  SELECT
    documents.id,
    documents.title,
    documents.content,
    documents.metadata,
    ts_rank(documents.content_tsv, websearch_to_tsquery('norwegian', query_text)) AS fts_score,
    1 - (documents.embedding <=> query_embedding) AS semantic_score,
    (
      ts_rank(documents.content_tsv, websearch_to_tsquery('norwegian', query_text)) * full_text_weight +
      (1 - (documents.embedding <=> query_embedding)) * semantic_weight
    ) AS combined_score
  FROM documents
  WHERE
    (
      documents.content_tsv @@ websearch_to_tsquery('norwegian', query_text)
      OR
      1 - (documents.embedding <=> query_embedding) > 0.5
    )
    AND (filter_user_id IS NULL OR documents.user_id = filter_user_id)
  ORDER BY combined_score DESC
  LIMIT match_count;
END;
$$;
```

### Usage in Next.js

```typescript
// lib/search.ts
import { createClient } from '@/lib/supabase/server'
import OpenAI from 'openai'

const openai = new OpenAI()

export async function hybridSearch(query: string, userId?: string) {
  const supabase = await createClient()

  // Get embedding for query
  const embeddingResponse = await openai.embeddings.create({
    model: 'text-embedding-3-small',
    input: query,
  })
  const queryEmbedding = embeddingResponse.data[0].embedding

  // Perform hybrid search
  const { data, error } = await supabase.rpc('hybrid_search', {
    query_text: query,
    query_embedding: queryEmbedding,
    match_count: 10,
    filter_user_id: userId,
    full_text_weight: 0.3,
    semantic_weight: 0.7,
  })

  if (error) {
    console.error('Hybrid search error:', error)
    return []
  }

  return data
}
```

### When to Use Which Approach

1. **Pure Vector Search**:
   - Semantic similarity is most important
   - Queries are conceptual ("explain calculus concepts")
   - Cross-language search

2. **Pure Full-Text Search**:
   - Exact term matching is important
   - Queries contain specific keywords or phrases
   - Fast performance is critical

3. **Hybrid Search (RRF)**:
   - Best overall accuracy
   - Combine keyword and semantic matching
   - Recommended for most RAG applications

4. **Hybrid Search (Weighted)**:
   - When you want to tune the balance between FTS and vector
   - When you need to see individual scores

### Performance Tips

1. **Limit result sets**: Fetch 2x `match_count` from each method before combining
2. **Index both**: Ensure both GIN (FTS) and HNSW (vector) indexes exist
3. **Cache embeddings**: Cache query embeddings for frequently searched terms
4. **Monitor query times**: Use `EXPLAIN ANALYZE` to optimize slow queries
5. **Adjust weights**: Tune `full_text_weight` and `semantic_weight` based on your use case

---

## Additional Resources

- **Official Docs**: https://supabase.com/docs
- **GitHub Discussions**: https://github.com/supabase/supabase/discussions
- **pgvector**: https://github.com/pgvector/pgvector
- **PostgreSQL Full-Text Search**: https://www.postgresql.org/docs/current/textsearch.html
- **Next.js App Router**: https://nextjs.org/docs/app

---

## Summary Checklist

When building a chat app with RAG using Supabase:

- [ ] Set up `@supabase/ssr` with proper server/client/middleware patterns
- [ ] Implement auth with email/password, session management, and profile triggers
- [ ] Create `vector(1536)` columns with HNSW indexes for embeddings
- [ ] Set up Norwegian full-text search with GIN indexes
- [ ] Enable RLS on all tables with user-owns-data policies
- [ ] Configure Storage buckets with per-user paths and policies
- [ ] Use Supabase CLI for migrations and seed data
- [ ] Implement hybrid search (RRF) for best RAG results
- [ ] Test locally with `supabase start` before deploying
- [ ] Monitor performance and tune index parameters

---

**Document Version**: 1.0
**Last Updated**: February 2026
**Author**: Research based on Supabase documentation and PostgreSQL best practices
