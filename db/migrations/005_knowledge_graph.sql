-- Knowledge graph and content units for retrieval. Replaces content_chunks, which the old pipeline filled and which
-- has been empty since that pipeline was removed.
--
-- The source of truth is ontology/<subject>/*.yaml and the local content (data/); `npm run kg:load` rebuilds these
-- tables from them. Nothing here is user data.

DROP FUNCTION IF EXISTS match_content_chunks(vector, text, int, int);
DROP TABLE IF EXISTS content_chunks;

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- unaccent() is only STABLE (its dictionary can change), so it can't be used in an index directly. The dictionary is
-- fixed here, which makes the wrapper safe to mark IMMUTABLE. "kjærneregelen" and "lopital" then still match.
CREATE FUNCTION fold_text(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT lower(public.unaccent('public.unaccent'::regdictionary, $1)) $$;

-- ============================================================
-- The concept graph
-- ============================================================
CREATE TABLE kg_goals (
  code text PRIMARY KEY,
  subject text NOT NULL,
  title text NOT NULL,
  goal_set text NOT NULL
);

CREATE TABLE kg_nodes (
  id text PRIMARY KEY,
  subject text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('topic', 'concept', 'rule', 'method', 'misconception')),
  label text NOT NULL,
  aliases text[] NOT NULL DEFAULT '{}',
  summary text,
  course text NOT NULL CHECK (course IN ('10', '1T', 'R1')),
  goals text[] NOT NULL DEFAULT '{}',
  -- From the teacher's framework: the meaning everything is traced back to, the distinction to guard, and its worth.
  anchor text,
  key_distinction text,
  status text CHECK (status IN ('must', 'nice', 'lookup', 'aware')),
  -- Label and aliases, folded, for typo-tolerant lookup of what a student calls the concept.
  names text NOT NULL
);

CREATE INDEX kg_nodes_names_trgm_idx ON kg_nodes USING gin (names gin_trgm_ops);

CREATE TABLE kg_edges (
  source text NOT NULL REFERENCES kg_nodes (id) ON DELETE CASCADE,
  relation text NOT NULL CHECK (relation IN ('requires', 'broader', 'related', 'about')),
  target text NOT NULL REFERENCES kg_nodes (id) ON DELETE CASCADE,
  PRIMARY KEY (source, relation, target)
);

CREATE INDEX kg_edges_target_idx ON kg_edges (target, relation);

-- ============================================================
-- Content units: sections, tasks and subtasks of NDLA pages and exams
-- ============================================================
CREATE TABLE content_units (
  id text PRIMARY KEY,
  subject text NOT NULL,
  doc_id text NOT NULL,
  doc_title text NOT NULL,
  doc_type text NOT NULL,
  source_url text,
  license text,
  authors text[] NOT NULL DEFAULT '{}',
  kind text NOT NULL CHECK (kind IN ('section', 'task', 'subtask')),
  headings text[] NOT NULL,
  role text CHECK (role IN ('explains', 'example', 'exercise', 'exam')),
  parent_id text,
  section_id text,
  -- The unit's own text, and what the student sees with it (premises, earlier subtasks, what it refers to).
  focus text NOT NULL,
  context text NOT NULL,
  hints text[] NOT NULL DEFAULT '{}',
  -- Worked answers. Never put in front of the student as content; for checking the student's work.
  solutions text[] NOT NULL DEFAULT '{}',
  videos jsonb NOT NULL DEFAULT '[]',
  -- For exam units: the sitting ("r1-v24") and whether aids were allowed (del 1: no, del 2: yes).
  exam jsonb,
  -- Whether the unit is offered by search: teaching material, from the best source, nothing missing.
  searchable boolean NOT NULL,
  not_searchable_reason text,
  -- Page title, headings and context, as the loader joins them; full-text search runs on this.
  search_text text NOT NULL,
  fts tsvector GENERATED ALWAYS AS (to_tsvector('norwegian', search_text)) STORED
);

CREATE INDEX content_units_fts_idx ON content_units USING gin (fts);
CREATE INDEX content_units_doc_idx ON content_units (doc_id);
CREATE INDEX content_units_parent_idx ON content_units (parent_id);

-- What a unit is about: its targets, what it uses on the way, and the typical errors it provokes.
CREATE TABLE unit_nodes (
  unit_id text NOT NULL REFERENCES content_units (id) ON DELETE CASCADE,
  node_id text NOT NULL REFERENCES kg_nodes (id) ON DELETE CASCADE,
  relation text NOT NULL CHECK (relation IN ('target', 'uses', 'misconception')),
  -- The teacher approved this annotation and nothing it covers has changed since.
  approved boolean NOT NULL DEFAULT false,
  PRIMARY KEY (unit_id, relation, node_id)
);

CREATE INDEX unit_nodes_node_idx ON unit_nodes (node_id, relation);

-- "Use the program in 2 g)": the units a unit points at.
CREATE TABLE unit_refs (
  unit_id text NOT NULL REFERENCES content_units (id) ON DELETE CASCADE,
  ref_id text NOT NULL REFERENCES content_units (id) ON DELETE CASCADE,
  PRIMARY KEY (unit_id, ref_id)
);

-- ============================================================
-- Embeddings, one row per item and model, so models can be compared and swapped without a migration. The corpus is
-- small (a few thousand rows), so exact search needs no vector index, and the dimension can vary by model.
-- ============================================================
CREATE TABLE unit_embeddings (
  unit_id text NOT NULL REFERENCES content_units (id) ON DELETE CASCADE,
  model text NOT NULL,
  embedding vector NOT NULL,
  PRIMARY KEY (model, unit_id)
);

CREATE TABLE node_embeddings (
  node_id text NOT NULL REFERENCES kg_nodes (id) ON DELETE CASCADE,
  model text NOT NULL,
  embedding vector NOT NULL,
  PRIMARY KEY (model, node_id)
);
