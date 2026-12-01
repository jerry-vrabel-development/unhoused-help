-- Support team members. A row starts 'pending' when someone asks to join; the
-- owner approves ('active') or declines (the row is deleted). The email is
-- only ever shown to the profile owner.
CREATE TABLE members (
  id            TEXT PRIMARY KEY,
  profile_id    TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  email         TEXT NOT NULL,
  display_name  TEXT NOT NULL,
  help_note     TEXT,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active')),
  created_at    INTEGER NOT NULL,
  decided_at    INTEGER,
  UNIQUE (profile_id, email)
);

CREATE INDEX members_profile_status ON members (profile_id, status);
