-- Pending "Sign in with ChatGPT" logins. Each row holds the PKCE verifier and
-- OAuth state (encrypted) until the user pastes the redirect URL back. Storing
-- them here instead of in process memory lets any number of users sign in at
-- once, on any number of server instances.
CREATE TABLE ai_oauth_logins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  provider_id text NOT NULL,
  ciphertext text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

-- One pending login per user; a new attempt replaces the old one.
CREATE UNIQUE INDEX ai_oauth_logins_user_idx ON ai_oauth_logins (user_id);
CREATE INDEX ai_oauth_logins_expires_idx ON ai_oauth_logins (expires_at);
