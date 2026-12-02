CREATE TABLE IF NOT EXISTS photo_library (
    id UUID PRIMARY KEY,
    object_key TEXT NOT NULL,
    field_entry_id INTEGER REFERENCES fieldentry(fieldentryid),
    alt_text TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'withdrawn')),
    consent_name TEXT,
    consent_date DATE,
    includes_child BOOLEAN,
    guardian_name TEXT,
    guardian_consent_date DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (field_entry_id, object_key),
    CHECK (status <> 'approved' OR (length(trim(alt_text)) > 0 AND coalesce(length(trim(consent_name)), 0) > 0 AND consent_date IS NOT NULL AND includes_child IS NOT NULL AND (NOT includes_child OR (coalesce(length(trim(guardian_name)), 0) > 0 AND guardian_consent_date IS NOT NULL))))
);
