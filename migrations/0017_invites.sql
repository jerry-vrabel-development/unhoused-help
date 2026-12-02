-- One-time invites to set up a new page, made with `npm run invite`. Only a hash of the
-- link's token is stored, and nothing about who it was sent to. Using an invite deletes it;
-- unused ones are deleted by the daily cleanup once they expire.
CREATE TABLE invites (
  token_hash  TEXT PRIMARY KEY,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
