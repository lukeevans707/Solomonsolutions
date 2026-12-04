-- Two clean-ups may delete otherwise protected history, each only inside its
-- own transaction (SET LOCAL) and never for edits:
--   srca.person_delete   an admin permanently deleting a person (lib/people-delete.js)
--   srca.sample_cleanup  removing the tagged sample data (db/seed/remove-sample-data.sql)
-- Gift corrections were missing from the first, so deleting a donor with a
-- correction failed; and the sample reload failed once someone had made a
-- correction or note on a sample gift, donor or inquiry. Safe to run twice.

CREATE OR REPLACE FUNCTION srca_cleanup_delete() RETURNS boolean AS $$
    SELECT current_setting('srca.person_delete', true) = 'on'
        OR current_setting('srca.sample_cleanup', true) = 'on';
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION donation_correction_protect() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' AND srca_cleanup_delete() THEN RETURN OLD; END IF;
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

CREATE OR REPLACE FUNCTION inquiryreply_protect() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF srca_cleanup_delete() THEN RETURN OLD; END IF;
        RAISE EXCEPTION 'Replies are never deleted';
    END IF;
    IF OLD.ReplyStatus = 'approved' THEN
        RAISE EXCEPTION 'An approved reply cannot be changed. Draft a new one instead.';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION crm_extras_append_only() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' AND srca_cleanup_delete() THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Notes and extra contacts are never edited or deleted';
END;
$$ LANGUAGE plpgsql;
