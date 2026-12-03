-- Self-service sign-up with a username and password (see lib/password-accounts.js).
-- A new sign-up is stored with access off (IsActive = false) and
-- PendingApproval = true, so it can't sign in or see anything until an admin
-- approves it on the Staff access page and picks a role. Safe to run twice.
ALTER TABLE StaffAccount ADD COLUMN IF NOT EXISTS PendingApproval BOOLEAN NOT NULL DEFAULT FALSE;
