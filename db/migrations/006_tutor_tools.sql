-- What the tutor's tools put on the page, kept with the message so it is there when the conversation is opened again:
-- graphs and videos in an answer (placed by [[figur:id]] / [[video:id]] markers in the text), and what the student
-- pointed at when asking. Shape: src/lib/chat-types.ts (MessageUi).
ALTER TABLE messages ADD COLUMN ui jsonb NOT NULL DEFAULT '[]'::jsonb;

-- The CAS check of a unit's worked solution: verdict (ok, error, partial, not-checkable), the correct final answer,
-- and a note. From data/exams/<subject>-lk20/checks/*.yaml, loaded by `npm run kg:load`.
ALTER TABLE content_units ADD COLUMN solution_check jsonb;
