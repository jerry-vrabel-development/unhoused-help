-- Optional direct action per need, e.g. "View my resume" or "Chip in for a hotspot".
-- Both set or both empty. URL rules live in src/core/links.ts (validateActionUrl).
ALTER TABLE needs ADD COLUMN action_label TEXT;
ALTER TABLE needs ADD COLUMN action_url TEXT;
