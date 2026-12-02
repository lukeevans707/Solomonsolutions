-- Existing accounts have no recorded creation time; keep it unknown.
ALTER TABLE StaffAccount ADD COLUMN IF NOT EXISTS CreatedAt TIMESTAMPTZ;
ALTER TABLE StaffAccount ALTER COLUMN CreatedAt SET DEFAULT now();
