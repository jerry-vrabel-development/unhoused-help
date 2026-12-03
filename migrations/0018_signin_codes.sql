-- A 6-digit code in each sign-in email, next to the link, for when opening the link
-- would land in the wrong app (an installed iPhone web app opens links in Safari).
-- Only a hash of the code, the page and the email together is stored, so a code works
-- only with the email it was sent to.
ALTER TABLE login_tokens ADD COLUMN code_hash TEXT;

CREATE INDEX login_tokens_code ON login_tokens (code_hash);
