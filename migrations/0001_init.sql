-- unhoused-help: initial schema.
-- There is deliberately no column for a phone number, street address, schedule
-- or precise location. `area` is a neighborhood, e.g. 'Rogers Park, Chicago'.

CREATE TABLE profiles (
  id            TEXT PRIMARY KEY,
  slug          TEXT NOT NULL UNIQUE,
  display_name  TEXT NOT NULL,
  intro         TEXT NOT NULL,
  area          TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  photo_key     TEXT,
  photo_alt     TEXT,
  owner_email   TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden')),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  CHECK (photo_key IS NULL OR photo_alt IS NOT NULL)
);

CREATE TABLE needs (
  id          TEXT PRIMARY KEY,
  profile_id  TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('housing', 'work', 'mail', 'food', 'showers', 'power_wifi', 'workspace', 'other')),
  label       TEXT NOT NULL,
  note        TEXT,
  position    INTEGER NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  updated_on  TEXT NOT NULL -- a date (YYYY-MM-DD), never a time
);

CREATE INDEX needs_profile_position ON needs (profile_id, position);

-- Link kinds and allowed hosts are validated in src/core/links.ts, so adding a
-- payment service needs no migration.
CREATE TABLE links (
  id          TEXT PRIMARY KEY,
  profile_id  TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  label       TEXT NOT NULL,
  url         TEXT NOT NULL,
  position    INTEGER NOT NULL
);

CREATE INDEX links_profile_position ON links (profile_id, position);
