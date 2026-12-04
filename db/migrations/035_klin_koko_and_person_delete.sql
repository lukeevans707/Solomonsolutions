-- Klin Koko, and admin-only deletion of people records. Safe to run twice.

-- Klin Koko joins the businesses, hidden until staff are ready to show it
-- (Site Editor > Businesses: drag it to "Shown on the website").
INSERT INTO Business (BusinessName, BusinessDescription, BusinessActive, BusinessSortOrder)
SELECT 'Klin Koko', '', FALSE, COALESCE(MAX(BusinessSortOrder), 0) + 1 FROM Business
ON CONFLICT DO NOTHING;

-- Inquiry replies, CRM notes and extra contacts are never edited or deleted.
-- The one exception is an admin deleting the whole person (lib/people-delete.js),
-- which turns this on for its own transaction only (SET LOCAL) and records the
-- deletion in the audit log. Edits are still always refused.
CREATE OR REPLACE FUNCTION inquiryreply_protect() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF current_setting('srca.person_delete', true) = 'on' THEN RETURN OLD; END IF;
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
    IF TG_OP = 'DELETE' AND current_setting('srca.person_delete', true) = 'on' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Notes and extra contacts are never edited or deleted';
END;
$$ LANGUAGE plpgsql;
