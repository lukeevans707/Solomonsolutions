-- Audit log of sensitive actions: sign-ins, staff access changes, permission
-- denials and field data arriving from phones. One row per event.
--
-- Why a table and not only the server log: the server log (CloudWatch) is
-- kept by AWS and only developers can read it. Admins need to answer "who
-- turned off this account?" or "who uploaded this visit?" from the admin
-- portal (/admin/audit), and a table can be filtered and joined to Staff.
-- Each event is still printed to the server log as well, so there is a
-- second copy outside the database.
--
-- Columns, and why they are typed instead of one JSON blob: every event has
-- the same shape (who, what, to which record, did it work, from where), so
-- plain columns keep the table in 3NF and let the database enforce the
-- allowed outcomes. Message is a short human-readable sentence for the page.
--
-- Never stored here: passwords or tokens (Google handles those), session
-- IDs, or beneficiary details from field visits (names, notes, GPS). Field
-- events record only the FieldEntry ID, which staff can look up with the
-- right permissions.
--
-- Safe to run more than once: a fresh database gets this from schema.sql and
-- then db/migrate.js runs this file again.
-- Run as one transaction: psql -v ON_ERROR_STOP=1 -1 -f db/migrations/004_audit_log.sql

CREATE TABLE IF NOT EXISTS AuditLog (
    AuditLogID BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    AuditAt TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Who did it. ActorStaffID is NULL for the command line, a sign-in by
    -- someone without an account, or local development without a database.
    -- ActorEmail keeps the email as it was at the time, even if it changes.
    ActorStaffID INTEGER REFERENCES Staff(StaffID),
    ActorEmail TEXT,
    -- What happened, as a dotted code (for example 'staff.role_changed').
    AuditAction TEXT NOT NULL,
    AuditOutcome TEXT NOT NULL CHECK (AuditOutcome IN ('success', 'denied', 'failed')),
    -- The record it happened to, if any (for example 'staffaccount' / '12').
    TargetType TEXT,
    TargetID TEXT,
    AuditMessage TEXT,
    -- Where it came from. The app trusts one proxy hop (the load balancer),
    -- so this is the visitor's address, not the load balancer's.
    IPAddress TEXT,
    UserAgent TEXT
);

CREATE INDEX IF NOT EXISTS auditlog_auditat_idx ON AuditLog (AuditAt DESC);
CREATE INDEX IF NOT EXISTS auditlog_actorstaffid_idx ON AuditLog (ActorStaffID);
CREATE INDEX IF NOT EXISTS auditlog_action_idx ON AuditLog (AuditAction);

-- Append-only. An audit log someone can quietly edit proves nothing, so the
-- database itself refuses UPDATE, DELETE and TRUNCATE on this table, whoever
-- asks (including the app's own database user). Rows can only be added.
CREATE OR REPLACE FUNCTION auditlog_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'AuditLog is append-only: % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS auditlog_no_change ON AuditLog;
CREATE TRIGGER auditlog_no_change
    BEFORE UPDATE OR DELETE ON AuditLog
    FOR EACH ROW EXECUTE FUNCTION auditlog_append_only();

DROP TRIGGER IF EXISTS auditlog_no_truncate ON AuditLog;
CREATE TRIGGER auditlog_no_truncate
    BEFORE TRUNCATE ON AuditLog
    FOR EACH STATEMENT EXECUTE FUNCTION auditlog_append_only();
