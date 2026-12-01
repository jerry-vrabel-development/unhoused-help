-- Profile template. Copy it, fill it in, check it, then apply it to production:
--
--   cp seeds/profile.template.sql seeds/<name>.local.sql      (git ignores *.local.sql)
--   npm run check:profile -- seeds/<name>.local.sql
--   npx wrangler d1 execute DB --remote --file seeds/<name>.local.sql
--
-- Re-running the file replaces the whole profile (its needs and links too), so
-- edit this file and re-apply to update the page until the editor exists.
-- Never put a street address, phone number, or times you'll be somewhere.
-- In SQL text, write an apostrophe as two: 'I''m'.

-- Replacing the profile row deletes its old needs and links (ON DELETE CASCADE).
INSERT OR REPLACE INTO profiles
  (id, slug, display_name, intro, area, contact_email, work_email, cant_use, owner_email, status, created_at, updated_at)
VALUES (
  'p-NAME',                              -- any stable id, never shown
  'NAME',                                -- the URL: unhoused-help.app/NAME (lowercase)
  'NAME & PET',                          -- page heading
  'TWO OR THREE SENTENCES ABOUT YOU.',   -- intro, up to 500 characters
  'NEIGHBORHOOD, CITY',                  -- neighborhood only
  'HELP@EXAMPLE.ORG',                    -- shown on the page for help and offers
  NULL,                                  -- optional job-only email, or NULL
  NULL,                                  -- optional "What I can't take right now", or NULL
  'YOU@EXAMPLE.ORG',                     -- who may edit later (not shown)
  'active',
  datetime('now'),
  datetime('now')
);

-- Needs, most needed first. kind is one of:
--   housing, work, mail, food, showers, power_wifi, workspace, other
-- note, action_label and action_url are optional (NULL). A button needs both label and url.
INSERT INTO needs (id, profile_id, kind, label, note, position, active, updated_on, action_label, action_url) VALUES
  ('p-NAME-n1', 'p-NAME', 'housing', 'LABEL', 'OPTIONAL NOTE', 1, 1, date('now'), NULL, NULL),
  ('p-NAME-n2', 'p-NAME', 'work',    'LABEL', NULL,            2, 1, date('now'), NULL, NULL);

-- Links. kind is one of: venmo, stripe, gofundme, cashapp, resume, portfolio, other
-- Payment links must be on the real site (venmo.com, buy.stripe.com, gofundme.com, cash.app).
INSERT INTO links (id, profile_id, kind, label, url, position) VALUES
  ('p-NAME-l1', 'p-NAME', 'venmo', 'Venmo', 'https://venmo.com/u/NAME', 1);
