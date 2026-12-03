-- One answer at a time per conversation, and limits on how many run at once.
--
-- An answer is reserved with one conditional UPDATE before the student's message is saved (see
-- reserveAnswer in src/lib/repo/conversations.ts). The reservation carries the id of the request that holds it and
-- an expiry, so one that was never released (the server died) can be taken over once it has run out.
ALTER TABLE conversations
  ADD COLUMN answer_request_id uuid,
  ADD COLUMN answer_expires_at timestamptz,
  ADD CONSTRAINT conversations_answer_reservation_check
    CHECK ((answer_request_id IS NULL) = (answer_expires_at IS NULL));

-- The limits count live reservations across all conversations.
CREATE INDEX conversations_answering_idx ON conversations (answer_expires_at)
  WHERE answer_request_id IS NOT NULL;
