-- Optional separate email for job-related contact. When set, the Work need's
-- "I can help with this" and the "For job offers" line use it; everything else
-- uses contact_email.
ALTER TABLE profiles ADD COLUMN work_email TEXT;
