-- The support team thread. member_id is NULL for posts by the profile owner;
-- when a member leaves or is removed, their posts stay and show as
-- "Former member" (the members row, with their name and email, is deleted).
-- kind 'update' is an owner post that is pinned and emailed to the team.
CREATE TABLE messages (
  id          TEXT PRIMARY KEY,
  profile_id  TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  member_id   TEXT,
  kind        TEXT NOT NULL DEFAULT 'message' CHECK (kind IN ('message', 'update')),
  body        TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);

CREATE INDEX messages_profile_time ON messages (profile_id, created_at);

-- Members can turn off update emails from the team page.
ALTER TABLE members ADD COLUMN email_updates INTEGER NOT NULL DEFAULT 1;
