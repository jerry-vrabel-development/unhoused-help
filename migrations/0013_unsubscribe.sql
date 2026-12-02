-- A per-member token for the "stop these emails" link in update emails. It can only
-- turn off that member's update emails (nothing else), so it works without sign-in.
-- Created the first time an update email is sent to the member.
ALTER TABLE members ADD COLUMN unsub_token TEXT;
CREATE UNIQUE INDEX members_unsub_token ON members (unsub_token) WHERE unsub_token IS NOT NULL;
