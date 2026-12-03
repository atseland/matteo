-- The board v2 (behind TAVLE_V2=1): the board of each conversation as code keeps it, and every step code accepted.
--
-- board_states holds the current board: `state` is what is drawn from (definitions, CAS results), `secrets` what is
-- never sent (a gap's fasit). `version` goes up by one per step; a step is written only on top of the version it was
-- built from, so two writers can't interleave.
--
-- board_steps holds each step as code built it and sent it, for replaying an answer and for a pointer that refers to
-- an older version, with the board as it stood after the step (`state`, `secrets`). `answer_id` is the answer's
-- request id; `message_id` is set in the same transaction as the answer's message. Steps of an answer that ended
-- without its message are dropped when the board is next loaded, and the board goes back to the last step kept.
--
-- No RLS: every query filters on the session user (src/lib/board/server/store.ts).
CREATE TABLE board_states (
  conversation_id uuid PRIMARY KEY REFERENCES conversations (id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  version int NOT NULL CHECK (version >= 0),
  state jsonb NOT NULL,
  secrets jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX board_states_user_idx ON board_states (user_id);

CREATE TABLE board_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  message_id uuid REFERENCES messages (id) ON DELETE SET NULL,
  answer_id uuid NOT NULL,
  n int NOT NULL CHECK (n > 0),
  version int NOT NULL CHECK (version > 0),
  step jsonb NOT NULL,
  state jsonb NOT NULL,
  secrets jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conversation_id, version)
);

CREATE INDEX board_steps_message_idx ON board_steps (message_id);
CREATE INDEX board_steps_answer_idx ON board_steps (conversation_id, answer_id);
