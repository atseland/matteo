-- A stop that arrives before the answer has started (the reservation is taken, but the turn isn't registered on the
-- server yet) can't reach a running turn. It is written to the reservation instead, and the request checks it
-- (startAnswer in src/lib/repo/conversations.ts) before it starts the turn.
ALTER TABLE conversations ADD COLUMN answer_stopped boolean NOT NULL DEFAULT false;
