-- How many times the tutor checked its answer with the CAS (Giac). Shown as a small note under
-- the answer, so the student can see that the mathematics was verified.
ALTER TABLE messages ADD COLUMN cas_calls integer NOT NULL DEFAULT 0;
