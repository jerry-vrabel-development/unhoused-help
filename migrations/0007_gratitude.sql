-- Gratitude. done_on marks a need as met ("Done, thank you!"). thanks holds
-- thank-you cards; the id is the unguessable link, and the helper's email is
-- used once to send it and never stored.
ALTER TABLE needs ADD COLUMN done_on TEXT;

CREATE TABLE thanks (
  id           TEXT PRIMARY KEY,
  profile_id   TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  need_kind    TEXT NOT NULL,
  need_label   TEXT NOT NULL,
  helper_name  TEXT NOT NULL,
  note         TEXT,
  card_key     TEXT NOT NULL,
  rarity       TEXT NOT NULL CHECK (rarity IN ('common', 'rare', 'legendary')),
  created_at   INTEGER NOT NULL
);

CREATE INDEX thanks_profile ON thanks (profile_id, created_at);
