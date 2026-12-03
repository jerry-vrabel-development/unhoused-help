-- Badges the page owner gives a helper by hand, from a fixed list (see src/core/badges.ts).
-- Earned badges aren't stored: they're worked out from thank-you cards and join dates.
-- A helper's badges go when they leave the team (ON DELETE CASCADE, and deleted explicitly).
CREATE TABLE member_badges (
  id          TEXT PRIMARY KEY,
  profile_id  TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  member_id   TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  badge_key   TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  UNIQUE (member_id, badge_key)
);

CREATE INDEX member_badges_profile ON member_badges (profile_id, member_id);
