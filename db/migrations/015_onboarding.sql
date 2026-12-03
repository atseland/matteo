-- When the student chose how to start on «Kom i gang» (/welcome), the page after the first sign-in. NULL: not yet, so
-- /chat sends them there. Students who had an account before this page existed have already got going, so they count as
-- welcomed.
ALTER TABLE user_settings ADD COLUMN welcomed_at timestamptz;

INSERT INTO user_settings (user_id, welcomed_at)
SELECT id, now() FROM "user"
ON CONFLICT (user_id) DO UPDATE SET welcomed_at = now();
