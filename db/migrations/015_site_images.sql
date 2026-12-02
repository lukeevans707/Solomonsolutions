-- Public image selections keep the publication consent with the selected file.
CREATE TABLE IF NOT EXISTS siteimageasset (
  objectkey text PRIMARY KEY,
  objectetag text NOT NULL,
  alttext text NOT NULL,
  consentby text NOT NULL,
  consentdate date NOT NULL,
  includeschild boolean NOT NULL,
  guardianby text,
  guardiandate date,
  withdrawn boolean NOT NULL DEFAULT false,
  updatedat timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS siteimage (
  imagekey text PRIMARY KEY,
  objectkey text NOT NULL REFERENCES siteimageasset(objectkey),
  updatedat timestamptz NOT NULL DEFAULT now()
);
