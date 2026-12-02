-- Private one-to-one messages between a profile's owner and one support team
-- member. Only those two can read a conversation. When the member leaves or is
-- removed, the whole conversation is deleted (unlike the team thread, where posts
-- stay as "Former member"): private words go with the person.
CREATE TABLE direct_messages (
  id          TEXT PRIMARY KEY,
  profile_id  TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  member_id   TEXT NOT NULL,
  from_owner  INTEGER NOT NULL CHECK (from_owner IN (0, 1)),
  body        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  -- When the other person first saw it. NULL means unread.
  read_at     INTEGER
);

CREATE INDEX direct_messages_conversation ON direct_messages (profile_id, member_id, created_at);
