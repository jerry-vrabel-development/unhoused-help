-- An optional photo for the public page, shown instead of the avatar. photo_key and
-- photo_alt were reserved in 0001; this adds what's needed to serve and lay it out.
-- The file lives in R2 (binding PHOTOS) under photo_key, already stripped of location
-- and other metadata (see src/core/photo.ts). Width and height are the upright size.
ALTER TABLE profiles ADD COLUMN photo_type TEXT;
ALTER TABLE profiles ADD COLUMN photo_width INTEGER;
ALTER TABLE profiles ADD COLUMN photo_height INTEGER;
