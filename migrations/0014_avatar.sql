-- A build-your-own avatar for the public page: "shape|color|symbol" from a fixed
-- set of choices (see src/core/avatar.ts). NULL means no avatar is shown.
ALTER TABLE profiles ADD COLUMN avatar TEXT;
