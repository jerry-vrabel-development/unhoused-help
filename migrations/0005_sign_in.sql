-- Sign-in by email link. Tokens and session ids are stored only as SHA-256
-- hashes; times are epoch milliseconds.

CREATE TABLE login_tokens (
  token_hash  TEXT PRIMARY KEY,
  profile_id  TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  email       TEXT NOT NULL,
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER
);

-- member_id stays NULL for the profile owner (members arrive with the support team).
CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,
  profile_id  TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  member_id   TEXT,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);

-- Fixed-window rate limits. key is a purpose plus a hash (never a raw email or IP).
CREATE TABLE rate_limits (
  key           TEXT PRIMARY KEY,
  window_start  INTEGER NOT NULL,
  count         INTEGER NOT NULL
);
