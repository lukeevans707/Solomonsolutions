CREATE TABLE IF NOT EXISTS stories (
  storyid SERIAL PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  pillar VARCHAR(40) NOT NULL CHECK (pillar IN ('Education', 'Basic needs', 'Job creation')),
  summary VARCHAR(500) NOT NULL,
  body TEXT NOT NULL,
  consentname VARCHAR(200) NOT NULL,
  consentdate DATE NOT NULL,
  includeschild BOOLEAN NOT NULL,
  guardianname VARCHAR(200),
  guardiandate DATE,
  consentwithdrawnat TIMESTAMPTZ,
  createdat TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updatedat TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (NOT includeschild OR (guardianname IS NOT NULL AND guardiandate IS NOT NULL))
);
