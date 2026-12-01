-- A fictional demo profile for local development, screenshots and tests.
-- Never put a real person's details in this repo. Real profiles live only in
-- the production database (see seeds/README.md).

INSERT INTO profiles (id, slug, display_name, intro, area, contact_email, owner_email, status, created_at, updated_at)
VALUES ('demo-profile', 'demo', 'Sam & Pepper',
  'I''m Sam. Pepper is my dog. We''re unhoused and looking for a way back in. Here''s what actually helps right now.',
  'Sample Park, Example City', 'sam@example.org', 'sam@example.org', 'active',
  '2026-11-20T15:00:00Z', '2026-11-28T15:00:00Z');

INSERT INTO needs (id, profile_id, kind, label, note, position, active, updated_on) VALUES
  ('demo-n1', 'demo-profile', 'housing', 'Housing that takes dogs', 'Pepper is calm and house-trained.', 1, 1, '2026-11-28'),
  ('demo-n2', 'demo-profile', 'work', 'Work', 'Warehouse, kitchen or delivery. Resume below.', 2, 1, '2026-11-25'),
  ('demo-n3', 'demo-profile', 'mail', 'A mailing address', 'For job offers, ID and benefits mail.', 3, 1, '2026-11-25'),
  ('demo-n4', 'demo-profile', 'food', 'Food', NULL, 4, 1, '2026-11-20'),
  ('demo-n5', 'demo-profile', 'showers', 'Showers', NULL, 5, 1, '2026-11-20'),
  ('demo-n6', 'demo-profile', 'power_wifi', 'Power and wifi', NULL, 6, 1, '2026-11-20'),
  ('demo-n7', 'demo-profile', 'workspace', 'A place to work', NULL, 7, 0, '2026-11-20');

INSERT INTO links (id, profile_id, kind, label, url, position) VALUES
  ('demo-l1', 'demo-profile', 'stripe', 'Give by card', 'https://buy.stripe.com/test_demo', 1),
  ('demo-l2', 'demo-profile', 'venmo', 'Venmo', 'https://venmo.com/u/example', 2),
  ('demo-l3', 'demo-profile', 'resume', 'Resume', 'https://example.org/resume.pdf', 3),
  ('demo-l4', 'demo-profile', 'portfolio', 'Portfolio', 'https://example.org/work', 4);

UPDATE needs SET action_label = 'View my resume', action_url = 'https://example.org/resume.pdf' WHERE id = 'demo-n2';
UPDATE needs SET action_label = 'Chip in for a phone hotspot', action_url = 'https://buy.stripe.com/test_hotspot' WHERE id = 'demo-n6';

UPDATE profiles SET cant_use = 'Large items or furniture. I have no place to store them.' WHERE id = 'demo-profile';

UPDATE profiles SET work_email = 'sam.jobs@example.org' WHERE id = 'demo-profile';
