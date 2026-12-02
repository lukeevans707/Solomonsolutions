CREATE TABLE IF NOT EXISTS sitetextrevision (
  revisionid bigserial PRIMARY KEY,
  textkey varchar(100) NOT NULL,
  previousvalue text NOT NULL,
  textvalue text NOT NULL,
  actoremail text,
  changedat timestamptz NOT NULL DEFAULT now()
);
