-- Keep both versions of each requested gift correction for review and audit.
CREATE TABLE IF NOT EXISTS donation_correction (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    donationid INTEGER NOT NULL REFERENCES donation(donationid),
    donorid INTEGER NOT NULL REFERENCES donor(donorid),
    original_date DATE,
    original_amount NUMERIC(12,2),
    original_note TEXT,
    proposed_date DATE NOT NULL,
    original_revision INTEGER NOT NULL DEFAULT 0,
    proposed_amount NUMERIC(12,2) NOT NULL,
    proposed_note TEXT,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    requested_by INTEGER REFERENCES staff(staffid),
    requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    reviewed_by INTEGER REFERENCES staff(staffid),
    reviewed_at TIMESTAMPTZ,
    CHECK ((status = 'pending' AND reviewed_at IS NULL) OR (status <> 'pending' AND reviewed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS donation_correction_pending_idx ON donation_correction (requested_at) WHERE status = 'pending';

CREATE OR REPLACE FUNCTION donation_correction_protect() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' OR OLD.status <> 'pending' THEN
        RAISE EXCEPTION 'Gift correction history cannot be changed or deleted';
    END IF;
    IF (NEW.donationid, NEW.donorid, NEW.original_date, NEW.original_revision, NEW.original_amount, NEW.original_note,
        NEW.proposed_date, NEW.proposed_amount, NEW.proposed_note, NEW.reason, NEW.requested_by, NEW.requested_at)
        IS DISTINCT FROM
       (OLD.donationid, OLD.donorid, OLD.original_date, OLD.original_revision, OLD.original_amount, OLD.original_note,
        OLD.proposed_date, OLD.proposed_amount, OLD.proposed_note, OLD.reason, OLD.requested_by, OLD.requested_at) THEN
        RAISE EXCEPTION 'Gift correction details cannot be changed';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS donation_correction_protect_trg ON donation_correction;
CREATE TRIGGER donation_correction_protect_trg BEFORE UPDATE OR DELETE ON donation_correction
    FOR EACH ROW EXECUTE FUNCTION donation_correction_protect();
