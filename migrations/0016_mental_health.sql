-- Mental health and crisis help in the shared Local help directory. The category list
-- is a CHECK constraint, which SQLite can't change in place, so the table is rebuilt
-- with 'mental_health' added and every existing row copied across unchanged.
CREATE TABLE resources_new (
  id           TEXT PRIMARY KEY,
  category     TEXT NOT NULL CHECK (category IN ('mental_health', 'shelter', 'food', 'pets', 'mail_id', 'work', 'veterans')),
  name         TEXT NOT NULL,
  description  TEXT NOT NULL,
  address      TEXT,
  phone        TEXT,
  url          TEXT NOT NULL,
  source_url   TEXT NOT NULL,
  checked_on   TEXT NOT NULL,
  position     INTEGER NOT NULL,
  active       INTEGER NOT NULL DEFAULT 1
);

INSERT INTO resources_new (id, category, name, description, address, phone, url, source_url, checked_on, position, active)
  SELECT id, category, name, description, address, phone, url, source_url, checked_on, position, active FROM resources;

DROP TABLE resources;

ALTER TABLE resources_new RENAME TO resources;

CREATE INDEX resources_order ON resources (category, position);

-- Every number below is the organization's own published public line, checked on its
-- own site (source_url) on the date given.
INSERT INTO resources (id, category, name, description, address, phone, url, source_url, checked_on, position) VALUES
  ('r-988', 'mental_health', '988 Suicide & Crisis Lifeline',
   'Call or text 988, any time, day or night. Free and confidential, for anyone who is struggling or in emotional distress. You don''t have to be suicidal to reach out. For Spanish, press 2 or text AYUDA to 988.',
   NULL, '988', 'https://988lifeline.org/',
   'https://988lifeline.org/get-help/', '2026-12-02', 1),
  ('r-vcl', 'mental_health', 'Veterans Crisis Line',
   'For veterans, service members and the people who care about them: dial 988 then press 1, or text 838255. Free, confidential and 24/7. Many responders are veterans themselves. You don''t need to be enrolled in VA benefits or health care.',
   NULL, '988', 'https://www.veteranscrisisline.net/',
   'https://www.veteranscrisisline.net/get-help/hotline', '2026-12-02', 2),
  ('r-nami', 'mental_health', 'NAMI Chicago Helpline',
   'Call or text 833-626-4244 to talk with a local specialist who will listen without judgment and help you find mental health care, including free options. Monday to Friday 9 a.m. to 8 p.m., weekends 9 a.m. to 5 p.m. Hablamos español.',
   NULL, '833-626-4244', 'https://namichicago.org/helpline',
   'https://namichicago.org/helpline', '2026-12-02', 3),
  ('r-warmline', 'mental_health', 'Illinois Peer Support Warm Line',
   'When you need someone to talk to but it isn''t an emergency. Peer support specialists who have lived through their own recovery. Free and confidential. Monday to Saturday, 8 a.m. to 8 p.m.',
   NULL, '866-359-7953', 'https://namichicago.org/?p=4601',
   'https://namichicago.org/?p=4601', '2026-12-02', 4),
  ('r-cdph-north', 'mental_health', 'City Mental Health Center, North River',
   'The nearest of the City''s free mental health centers: counseling, groups and psychiatry for adults who live in Chicago, whether or not you have insurance. Weekdays 8:30 a.m. to 4:30 p.m., Wednesdays and Thursdays until 7:30 p.m. Call ahead.',
   '5801 N. Pulaski Rd.', '312-744-1906',
   'https://www.chicago.gov/city/en/depts/cdph/supp_info/behavioral-health/mental_health_centers.html',
   'https://www.chicago.gov/city/en/depts/cdph/supp_info/behavioral-health/mental_health_centers.html', '2026-12-02', 5),
  ('r-trilogy', 'mental_health', 'Trilogy Behavioral Healthcare',
   'A Rogers Park nonprofit for mental health and substance use care, including peer support. Takes Medicaid and Medicare. Call to ask what they can offer if you don''t have insurance.',
   '1400 W. Greenleaf Ave.', '773-508-6100', 'https://www.trilogyinc.org/',
   'https://carf.org/?p=379465', '2026-12-02', 6);
