CREATE TABLE IF NOT EXISTS sitetext (
  textkey varchar(100) PRIMARY KEY,
  textvalue text NOT NULL,
  updatedat timestamptz NOT NULL DEFAULT now()
);
