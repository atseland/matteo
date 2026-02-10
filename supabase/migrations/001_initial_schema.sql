-- 001_initial_schema.sql
-- Mattelæreren MVP — initial database schema

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "pgvector";

-- ============================================================
-- profiles
-- ============================================================
CREATE TABLE profiles (
  id uuid PRIMARY KEY REFERENCES auth.users ON DELETE CASCADE,
  display_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own profile"
  ON profiles FOR SELECT
  USING (auth.uid() = id);

CREATE POLICY "Users can update own profile"
  ON profiles FOR UPDATE
  USING (auth.uid() = id);

CREATE POLICY "Users can insert own profile"
  ON profiles FOR INSERT
  WITH CHECK (auth.uid() = id);

-- Auto-create profile on signup via trigger
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name)
  VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data ->> 'display_name', NEW.email));
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ============================================================
-- conversations
-- ============================================================
CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT 'Ny samtale',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX conversations_user_id_idx ON conversations(user_id);

ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own conversations"
  ON conversations FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own conversations"
  ON conversations FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own conversations"
  ON conversations FOR UPDATE
  USING (auth.uid() = user_id);

CREATE POLICY "Users can delete own conversations"
  ON conversations FOR DELETE
  USING (auth.uid() = user_id);

-- ============================================================
-- messages
-- ============================================================
CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL,
  sources jsonb DEFAULT '[]'::jsonb,
  image_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX messages_conversation_id_idx ON messages(conversation_id);

ALTER TABLE messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own messages"
  ON messages FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = messages.conversation_id
      AND c.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can insert own messages"
  ON messages FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = messages.conversation_id
      AND c.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can delete own messages"
  ON messages FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = messages.conversation_id
      AND c.user_id = auth.uid()
    )
  );

-- ============================================================
-- content_chunks
-- ============================================================
CREATE TABLE content_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject text NOT NULL DEFAULT 'R1',
  chapter text NOT NULL,
  topic text NOT NULL,
  content_type text NOT NULL CHECK (
    content_type IN ('theory', 'rule', 'example', 'exercise', 'exam_question', 'solution')
  ),
  content text NOT NULL,
  embedding vector(1536) NOT NULL,
  fts tsvector GENERATED ALWAYS AS (to_tsvector('norwegian', content)) STORED,
  competency_goals text[] DEFAULT '{}',
  exam_metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Vector similarity search index (HNSW for fast approximate nearest neighbor)
CREATE INDEX content_chunks_embedding_idx
  ON content_chunks USING hnsw (embedding vector_cosine_ops);

-- Full-text search index
CREATE INDEX content_chunks_fts_idx
  ON content_chunks USING GIN (fts);

-- Index for filtering by content_type and chapter
CREATE INDEX content_chunks_type_chapter_idx
  ON content_chunks(content_type, chapter);

ALTER TABLE content_chunks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can read content chunks"
  ON content_chunks FOR SELECT
  TO authenticated
  USING (true);

-- ============================================================
-- Helper function: hybrid search (vector + FTS with RRF)
-- ============================================================
CREATE OR REPLACE FUNCTION match_content_chunks(
  query_embedding vector(1536),
  query_text text,
  match_count int DEFAULT 10,
  rrf_k int DEFAULT 60
)
RETURNS TABLE (
  id uuid,
  subject text,
  chapter text,
  topic text,
  content_type text,
  content text,
  competency_goals text[],
  exam_metadata jsonb,
  similarity float,
  rrf_score float
)
LANGUAGE sql STABLE AS $$
  WITH vector_search AS (
    SELECT
      cc.id,
      1 - (cc.embedding <=> query_embedding) AS similarity,
      ROW_NUMBER() OVER (ORDER BY cc.embedding <=> query_embedding) AS vector_rank
    FROM content_chunks cc
    ORDER BY cc.embedding <=> query_embedding
    LIMIT match_count * 2
  ),
  fts_search AS (
    SELECT
      cc.id,
      ts_rank(cc.fts, websearch_to_tsquery('norwegian', query_text)) AS fts_rank_score,
      ROW_NUMBER() OVER (
        ORDER BY ts_rank(cc.fts, websearch_to_tsquery('norwegian', query_text)) DESC
      ) AS fts_rank
    FROM content_chunks cc
    WHERE cc.fts @@ websearch_to_tsquery('norwegian', query_text)
    LIMIT match_count * 2
  ),
  combined AS (
    SELECT
      COALESCE(vs.id, fs.id) AS id,
      COALESCE(vs.similarity, 0) AS similarity,
      (1.0 / (rrf_k + COALESCE(vs.vector_rank, 1000))) +
      (1.0 / (rrf_k + COALESCE(fs.fts_rank, 1000))) AS rrf_score
    FROM vector_search vs
    FULL OUTER JOIN fts_search fs ON vs.id = fs.id
  )
  SELECT
    cc.id,
    cc.subject,
    cc.chapter,
    cc.topic,
    cc.content_type,
    cc.content,
    cc.competency_goals,
    cc.exam_metadata,
    c.similarity,
    c.rrf_score
  FROM combined c
  JOIN content_chunks cc ON cc.id = c.id
  ORDER BY c.rrf_score DESC
  LIMIT match_count;
$$;
