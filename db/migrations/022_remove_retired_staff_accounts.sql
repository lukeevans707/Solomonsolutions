-- Removed sign-in rows no longer reserve email addresses or Google identities.
-- Staff and every record attributed to them remain unchanged.
SELECT pg_advisory_xact_lock(hashtext('srca.staff-access'));

CREATE TABLE IF NOT EXISTS staff_access_revocation (
    email TEXT PRIMARY KEY
);

INSERT INTO staff_access_revocation (email)
SELECT lower(LoginEmail) FROM StaffAccount WHERE RemovedAt IS NOT NULL
ON CONFLICT (email) DO NOTHING;

DELETE FROM session
WHERE (sess::jsonb -> 'user' ->> 'staffId') IN (
    SELECT StaffID::text FROM StaffAccount WHERE RemovedAt IS NOT NULL
);

DELETE FROM StaffAccount WHERE RemovedAt IS NOT NULL;
