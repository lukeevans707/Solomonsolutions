ALTER TABLE fieldentry
    ADD COLUMN IF NOT EXISTS fieldentryconsentdate DATE,
    ADD COLUMN IF NOT EXISTS fieldentryincludeschild BOOLEAN;

ALTER TABLE field_event
    ADD COLUMN IF NOT EXISTS duplicate_review BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS duplicate_of UUID REFERENCES field_event(event_id);

CREATE TABLE IF NOT EXISTS field_event_duplicate (
    duplicate_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_a UUID NOT NULL REFERENCES field_event(event_id),
    event_b UUID NOT NULL REFERENCES field_event(event_id),
    decision TEXT CHECK (decision IN ('duplicate', 'distinct')),
    CHECK (event_a < event_b),
    UNIQUE (event_a, event_b)
);
CREATE INDEX IF NOT EXISTS field_event_duplicate_pending_a_idx ON field_event_duplicate (event_a) WHERE decision IS NULL;
CREATE INDEX IF NOT EXISTS field_event_duplicate_pending_b_idx ON field_event_duplicate (event_b) WHERE decision IS NULL;
CREATE INDEX IF NOT EXISTS fieldentry_duplicate_match_idx ON fieldentry (fieldentrydate, fieldentrytype, lower(trim(fieldentrylocation)));
