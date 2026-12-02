-- Cards for support team members live in the app: they show sealed on the
-- member's team page until opened. NULL means not opened yet.
ALTER TABLE thanks ADD COLUMN opened_at INTEGER;
