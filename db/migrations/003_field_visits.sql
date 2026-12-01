-- Offline field visit form (WASH + schooling checklists).
-- Adds what the existing FieldEntry and Photo tables can't hold yet:
--   * a client-generated ID, so an entry uploaded twice from a phone on a
--     patchy connection is stored once (the UNIQUE index does the dedupe);
--   * GPS as two numbers instead of free text, so the impact map can plot it;
--   * story and guardian consent next to the existing photo consent;
--   * the checklist questions and each visit's answers, in their own tables.
--
-- Why two checklist tables instead of a JSON column: one row per answer keeps
-- the schema in 3NF (no repeating groups inside a column), lets the database
-- reject an unknown question or answer, and makes reports a plain GROUP BY
-- ("how many WASH stations had no soap this month?").
--
-- Safe to run more than once (IF NOT EXISTS / ON CONFLICT), so it doesn't
-- matter whether a database was built from an older or newer schema.sql.
-- Run as one transaction: psql -v ON_ERROR_STOP=1 -1 -f db/migrations/003_field_visits.sql

ALTER TABLE FieldEntry
    ADD COLUMN IF NOT EXISTS FieldEntryClientID UUID,
    ADD COLUMN IF NOT EXISTS FieldEntryLatitude NUMERIC(8, 5),
    ADD COLUMN IF NOT EXISTS FieldEntryLongitude NUMERIC(8, 5),
    ADD COLUMN IF NOT EXISTS FieldEntryStoryConsent BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS FieldEntryGuardianConsent BOOLEAN NOT NULL DEFAULT FALSE,
    -- When the agent pressed Save on the phone (may be days before upload)...
    ADD COLUMN IF NOT EXISTS FieldEntryRecordedAt TIMESTAMPTZ,
    -- ...and when the server received it.
    ADD COLUMN IF NOT EXISTS FieldEntryReceivedAt TIMESTAMPTZ NOT NULL DEFAULT now();

-- Older rows have no client ID; PostgreSQL allows many NULLs in a UNIQUE index.
CREATE UNIQUE INDEX IF NOT EXISTS fieldentry_clientid_uq ON FieldEntry (FieldEntryClientID);

CREATE TABLE IF NOT EXISTS ChecklistItem (
    ChecklistItemCode TEXT PRIMARY KEY,
    ChecklistName TEXT NOT NULL CHECK (ChecklistName IN ('WASH', 'Schooling')),
    ChecklistItemPrompt TEXT NOT NULL,
    ChecklistItemSortOrder INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS FieldEntryChecklistAnswer (
    FieldEntryID INTEGER NOT NULL REFERENCES FieldEntry(FieldEntryID),
    ChecklistItemCode TEXT NOT NULL REFERENCES ChecklistItem(ChecklistItemCode),
    ChecklistAnswer TEXT NOT NULL CHECK (ChecklistAnswer IN ('yes', 'no', 'na')),
    PRIMARY KEY (FieldEntryID, ChecklistItemCode)
);
CREATE INDEX IF NOT EXISTS fieldentrychecklistanswer_code_idx ON FieldEntryChecklistAnswer (ChecklistItemCode);

-- The standard questions. Keep in step with CHECKLISTS in field/visits.js,
-- which builds the form; the foreign key above rejects any code missing here.
INSERT INTO ChecklistItem (ChecklistItemCode, ChecklistName, ChecklistItemPrompt, ChecklistItemSortOrder) VALUES
    ('wash_water_flows',    'WASH', 'Water comes out of the tap or tank', 1),
    ('wash_water_clear',    'WASH', 'Water looks clear and has no smell', 2),
    ('wash_tank_covered',   'WASH', 'Tank is covered; gutters and first-flush are clean', 3),
    ('wash_soap',           'WASH', 'Soap is at the handwashing station', 4),
    ('wash_handwash_water', 'WASH', 'Handwashing station has water', 5),
    ('wash_toilet_usable',  'WASH', 'Toilet or latrine is usable', 6),
    ('wash_toilet_private', 'WASH', 'Toilet is clean and private (door that closes)', 7),
    ('wash_drainage',       'WASH', 'No standing water around the station', 8),
    ('wash_repair_contact', 'WASH', 'Family knows who to call for repairs', 9),
    ('school_enrolled',     'Schooling', 'Student is enrolled this term', 1),
    ('school_fees_paid',    'Schooling', 'School fees for this term are paid', 2),
    ('school_attending',    'Schooling', 'Student attended most days in the last two weeks', 3),
    ('school_supplies',     'Schooling', 'Student has a uniform, books and supplies', 4),
    ('school_safe_travel',  'Schooling', 'Student can get to school safely', 5),
    ('school_teacher_ok',   'Schooling', 'Teacher or school reports no concerns', 6),
    ('school_no_barriers',  'Schooling', 'Family reports no new barriers (money, transport, health)', 7)
ON CONFLICT (ChecklistItemCode) DO UPDATE
    SET ChecklistName = EXCLUDED.ChecklistName,
        ChecklistItemPrompt = EXCLUDED.ChecklistItemPrompt,
        ChecklistItemSortOrder = EXCLUDED.ChecklistItemSortOrder;
