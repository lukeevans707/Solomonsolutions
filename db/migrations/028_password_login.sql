-- Username/password sign-in for reviewer accounts (for example the TAs who grade
-- the site). Google stays the normal way in. An account can use a password only
-- if an admin sets one from the server (npm run staff:password), so by default
-- nobody can. Only a salted scrypt hash is stored, never the password.
ALTER TABLE StaffAccount ADD COLUMN IF NOT EXISTS PasswordHash TEXT;
ALTER TABLE StaffAccount ADD COLUMN IF NOT EXISTS PasswordSetAt TIMESTAMPTZ;
-- Lockout after repeated wrong passwords, so guessing is slow.
ALTER TABLE StaffAccount ADD COLUMN IF NOT EXISTS FailedLogins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE StaffAccount ADD COLUMN IF NOT EXISTS LockedUntil TIMESTAMPTZ;
