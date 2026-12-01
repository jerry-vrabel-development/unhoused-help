-- Claims: a support team member says "I've got this" for an open need, so
-- nobody doubles up. One claimer per need. When the owner marks the need met,
-- the claimer gets a thank-you card automatically and the claim is removed.
CREATE TABLE claims (
  need_id     TEXT PRIMARY KEY REFERENCES needs(id) ON DELETE CASCADE,
  profile_id  TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  member_id   TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);

CREATE INDEX claims_member ON claims (member_id);

-- Cards sent to a support team member, so they can see them on the team page.
-- NULL for cards sent by email to anyone else, and cleared when a member leaves.
ALTER TABLE thanks ADD COLUMN member_id TEXT;
