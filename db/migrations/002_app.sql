-- Application schema: content for RAG, conversations, images, AI credentials.
--
-- Authorization is enforced in the application layer: every query on user data
-- filters on the authenticated user's id (see src/lib/repo/*).

CREATE EXTENSION IF NOT EXISTS vector;

-- ============================================================
-- content_chunks: curriculum and exam content for retrieval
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
  -- multilingual-e5-small, computed locally (see src/lib/rag/embedding.ts)
  embedding vector(384) NOT NULL,
  fts tsvector GENERATED ALWAYS AS (to_tsvector('norwegian', topic || ' ' || content)) STORED,
  competency_goals text[] NOT NULL DEFAULT '{}',
  exam_metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX content_chunks_embedding_idx
  ON content_chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX content_chunks_fts_idx ON content_chunks USING gin (fts);
CREATE INDEX content_chunks_subject_idx ON content_chunks (subject);

-- Hybrid search: vector similarity + Norwegian full-text search,
-- merged with Reciprocal Rank Fusion (score = sum of 1 / (k + rank)).
CREATE FUNCTION match_content_chunks(
  query_embedding vector(384),
  query_text text,
  match_count int DEFAULT 5,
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
    LIMIT match_count * 4
  ),
  fts_search AS (
    SELECT
      cc.id,
      ROW_NUMBER() OVER (
        ORDER BY ts_rank_cd(cc.fts, websearch_to_tsquery('norwegian', query_text)) DESC
      ) AS fts_rank
    FROM content_chunks cc
    WHERE cc.fts @@ websearch_to_tsquery('norwegian', query_text)
    ORDER BY ts_rank_cd(cc.fts, websearch_to_tsquery('norwegian', query_text)) DESC
    LIMIT match_count * 4
  ),
  combined AS (
    SELECT
      COALESCE(vs.id, fs.id) AS id,
      COALESCE(vs.similarity, 0) AS similarity,
      COALESCE(1.0 / (rrf_k + vs.vector_rank), 0) +
      COALESCE(1.0 / (rrf_k + fs.fts_rank), 0) AS rrf_score
    FROM vector_search vs
    FULL OUTER JOIN fts_search fs ON vs.id = fs.id
  )
  SELECT
    cc.id, cc.subject, cc.chapter, cc.topic, cc.content_type, cc.content,
    cc.competency_goals, cc.exam_metadata, c.similarity, c.rrf_score
  FROM combined c
  JOIN content_chunks cc ON cc.id = c.id
  ORDER BY c.rrf_score DESC
  LIMIT match_count;
$$;

-- ============================================================
-- conversations and messages
-- ============================================================
CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT 'Ny samtale',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX conversations_user_updated_idx ON conversations (user_id, updated_at DESC);

-- Uploaded images are stored in Postgres: they are small (max 10 MB), and it
-- keeps backups and access control in one place.
CREATE TABLE images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  byte_size int NOT NULL,
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX images_user_id_idx ON images (user_id);

CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL,
  sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  image_id uuid REFERENCES images (id) ON DELETE SET NULL,
  model text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX messages_conversation_created_idx ON messages (conversation_id, created_at);

-- ============================================================
-- AI provider credentials (via pi) and model preferences
-- ============================================================
-- One credential per user and provider: an API key or OAuth tokens,
-- encrypted with AES-256-GCM before they reach the database.
CREATE TABLE ai_credentials (
  user_id text NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  provider_id text NOT NULL,
  credential_type text NOT NULL CHECK (credential_type IN ('api_key', 'oauth')),
  ciphertext text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, provider_id)
);

CREATE TABLE ai_preferences (
  user_id text PRIMARY KEY REFERENCES "user" (id) ON DELETE CASCADE,
  provider_id text NOT NULL,
  model_id text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================
-- Rate limiting (fixed window counters) and app settings
-- ============================================================
CREATE TABLE rate_limits (
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  count int NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);

CREATE TABLE app_settings (
  key text PRIMARY KEY,
  value text NOT NULL
);
