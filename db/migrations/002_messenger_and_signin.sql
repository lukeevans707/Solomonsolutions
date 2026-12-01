-- Brings a database created from the first version of db/schema.sql up to
-- date: fixes the Messenger spelling and adds the sign-in tables.
-- Fresh databases don't need this; db/schema.sql already includes it.
-- Run as one transaction: psql -v ON_ERROR_STOP=1 -1 -f db/migrations/002_messenger_and_signin.sql

ALTER TABLE Beneficiary RENAME COLUMN BeneficiaryMessanger TO BeneficiaryMessenger;
ALTER TABLE Staff RENAME COLUMN StaffMessanger TO StaffMessenger;

CREATE TABLE StaffAccount (
    StaffID INTEGER PRIMARY KEY REFERENCES Staff(StaffID),
    LoginEmail TEXT NOT NULL,
    GoogleSub TEXT UNIQUE,
    AccessRole TEXT NOT NULL CHECK (AccessRole IN ('admin', 'editor', 'viewer', 'field')),
    IsActive BOOLEAN NOT NULL DEFAULT TRUE,
    LastLoginAt TIMESTAMPTZ
);
CREATE UNIQUE INDEX staffaccount_loginemail_uq ON StaffAccount (lower(LoginEmail));

CREATE TABLE session (
    sid VARCHAR NOT NULL PRIMARY KEY,
    sess JSON NOT NULL,
    expire TIMESTAMP(6) NOT NULL
);
CREATE INDEX session_expire_idx ON session (expire);
