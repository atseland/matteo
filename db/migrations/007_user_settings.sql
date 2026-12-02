-- A student's own settings that aren't about AI accounts. tutor_name: what the tutor is called (src/lib/tutor-name.ts).
CREATE TABLE user_settings (
  user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  tutor_name text NOT NULL DEFAULT 'Matteo' CHECK (tutor_name IN ('Matteo', 'Mattea')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
