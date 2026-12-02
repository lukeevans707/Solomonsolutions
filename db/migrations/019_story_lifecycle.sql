ALTER TABLE stories ADD COLUMN IF NOT EXISTS published BOOLEAN NOT NULL DEFAULT TRUE;

-- Keep AI draft provenance when an unpublished story is deleted.
ALTER TABLE storydraft DROP CONSTRAINT IF EXISTS storydraft_published_ck;
ALTER TABLE storydraft DROP CONSTRAINT IF EXISTS storydraft_draftstoryid_fkey;
ALTER TABLE storydraft ADD CONSTRAINT storydraft_draftstoryid_fkey
  FOREIGN KEY (draftstoryid) REFERENCES stories(storyid) ON DELETE SET NULL;
