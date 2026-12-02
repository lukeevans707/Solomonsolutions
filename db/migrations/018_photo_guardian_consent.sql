ALTER TABLE photo_library ADD COLUMN IF NOT EXISTS guardian_consent_date DATE;

-- Existing approvals without this date remain stored but cannot be served.
ALTER TABLE photo_library ADD CONSTRAINT photo_guardian_consent_date_check
    CHECK (status <> 'approved' OR NOT includes_child OR guardian_consent_date IS NOT NULL) NOT VALID;
