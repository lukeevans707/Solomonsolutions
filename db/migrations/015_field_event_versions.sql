-- Versioned field events. Existing entries keep their review status.
CREATE TABLE IF NOT EXISTS field_event (
    event_id UUID PRIMARY KEY,
    revision INTEGER NOT NULL CHECK (revision > 0),
    head_entry_id INTEGER REFERENCES fieldentry(fieldentryid),
    conflicted BOOLEAN NOT NULL DEFAULT FALSE
);
ALTER TABLE fieldentry
    ADD COLUMN IF NOT EXISTS event_id UUID REFERENCES field_event(event_id),
    ADD COLUMN IF NOT EXISTS base_revision INTEGER,
    ADD COLUMN IF NOT EXISTS base_entry_id INTEGER REFERENCES fieldentry(fieldentryid),
    ADD COLUMN IF NOT EXISTS submitted_conflict BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS fieldentry_event_idx ON fieldentry (event_id);
CREATE INDEX IF NOT EXISTS fieldentry_base_entry_idx ON fieldentry (base_entry_id);
CREATE TABLE IF NOT EXISTS field_event_revision (
    event_id UUID NOT NULL REFERENCES field_event(event_id),
    revision INTEGER NOT NULL CHECK (revision > 0),
    fieldentryid INTEGER NOT NULL REFERENCES fieldentry(fieldentryid),
    PRIMARY KEY (event_id, revision)
);
INSERT INTO field_event (event_id, revision, head_entry_id)
SELECT fieldentryclientid, 1, fieldentryid FROM fieldentry
WHERE fieldentryclientid IS NOT NULL AND event_id IS NULL
ON CONFLICT (event_id) DO NOTHING;
UPDATE fieldentry SET event_id = fieldentryclientid
WHERE fieldentryclientid IS NOT NULL AND event_id IS NULL;
INSERT INTO field_event_revision (event_id, revision, fieldentryid)
SELECT event_id, revision, head_entry_id FROM field_event WHERE head_entry_id IS NOT NULL
ON CONFLICT (event_id, revision) DO NOTHING;
