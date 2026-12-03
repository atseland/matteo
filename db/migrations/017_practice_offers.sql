-- «Prøv en lignende» (board v2): the practice tasks code made and checked when it offered them, one per choice, kept
-- on the server until the student takes one. A press commits exactly that task (its board, its secrets with the fasit,
-- its step), so nothing is drawn again and a CAS hiccup can't change the task. Never sent to the page.
--
-- `offer_id` is the offer's id in the answer's ui; `board_version` the board the task was made for (a press is taken
-- only while the board is still that version). A new offer in the conversation replaces the ones before it.
--
-- No RLS: every query filters on the session user (src/lib/board/server/practice/store.ts).
CREATE TABLE practice_offers (
  offer_id uuid NOT NULL,
  choice text NOT NULL CHECK (choice IN ('lignende', 'vanskeligere')),
  conversation_id uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  board_version int NOT NULL CHECK (board_version >= 0),
  task jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (offer_id, choice)
);

CREATE INDEX practice_offers_conversation_idx ON practice_offers (conversation_id);
CREATE INDEX practice_offers_user_idx ON practice_offers (user_id);
