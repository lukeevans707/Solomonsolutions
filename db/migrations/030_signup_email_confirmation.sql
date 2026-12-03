-- Email confirmation for password sign-ups (lib/email-confirm.js). The link
-- sent to a new sign-up carries a random token; only its SHA-256 hash is
-- stored, so a copy of the database can't be used to confirm accounts.
ALTER TABLE StaffAccount ADD COLUMN IF NOT EXISTS EmailConfirmedAt TIMESTAMPTZ;
ALTER TABLE StaffAccount ADD COLUMN IF NOT EXISTS ConfirmTokenHash TEXT;
ALTER TABLE StaffAccount ADD COLUMN IF NOT EXISTS ConfirmTokenExpiresAt TIMESTAMPTZ;
