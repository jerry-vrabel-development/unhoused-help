-- Optional "What I can't take right now" note, so offers that can't be used are
-- headed off before someone shows up with them.
ALTER TABLE profiles ADD COLUMN cant_use TEXT;
