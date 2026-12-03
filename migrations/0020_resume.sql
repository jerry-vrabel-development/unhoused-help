-- An optional résumé PDF per page, uploaded by its owner and stored in R2 (binding PHOTOS)
-- under resume_key. Shown under "Help me find work" and served at /<slug>/resume.pdf.
ALTER TABLE profiles ADD COLUMN resume_key TEXT;
