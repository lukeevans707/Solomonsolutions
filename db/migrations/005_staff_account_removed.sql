-- Keep staff history while hiding removed accounts from the access list.
ALTER TABLE StaffAccount ADD COLUMN IF NOT EXISTS RemovedAt TIMESTAMPTZ;
