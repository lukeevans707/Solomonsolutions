-- CRM notes and extra contacts for donors and inquiries.
--   CrmNote    : a dated note from staff on one donor or one inquiry.
--   CrmContact : an additional person to reach for a donor or inquiry
--                (for example a second person at a partner organisation).
-- Each row belongs to exactly one donor OR one inquiry. Two real foreign keys
-- (not a "type + id" pair) so the database enforces that the parent exists.
-- Rows are append-only, like gifts and replies: CRM records are never deleted
-- and a note is a record of what was said, so it is not edited either.
CREATE TABLE IF NOT EXISTS CrmNote (
    NoteID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    DonorID INTEGER REFERENCES Donor(DonorID),
    InquiryID INTEGER REFERENCES Inquiry(InquiryID),
    NoteBody TEXT NOT NULL,
    NoteAuthorEmail TEXT,
    NoteCreatedAt TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT crmnote_one_parent_ck CHECK ((DonorID IS NOT NULL)::int + (InquiryID IS NOT NULL)::int = 1),
    CONSTRAINT crmnote_body_ck CHECK (length(btrim(NoteBody)) > 0)
);
CREATE INDEX IF NOT EXISTS crmnote_donor_idx ON CrmNote (DonorID, NoteCreatedAt DESC);
CREATE INDEX IF NOT EXISTS crmnote_inquiry_idx ON CrmNote (InquiryID, NoteCreatedAt DESC);

CREATE TABLE IF NOT EXISTS CrmContact (
    CrmContactID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    DonorID INTEGER REFERENCES Donor(DonorID),
    InquiryID INTEGER REFERENCES Inquiry(InquiryID),
    CrmContactName TEXT NOT NULL,
    CrmContactRole TEXT,
    CrmContactEmail TEXT,
    CrmContactPhone TEXT,
    CrmContactCreatedAt TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT crmcontact_one_parent_ck CHECK ((DonorID IS NOT NULL)::int + (InquiryID IS NOT NULL)::int = 1),
    CONSTRAINT crmcontact_name_ck CHECK (length(btrim(CrmContactName)) > 0)
);
CREATE INDEX IF NOT EXISTS crmcontact_donor_idx ON CrmContact (DonorID);
CREATE INDEX IF NOT EXISTS crmcontact_inquiry_idx ON CrmContact (InquiryID);

CREATE OR REPLACE FUNCTION crm_extras_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'Notes and extra contacts are never edited or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS crmnote_append_only_trg ON CrmNote;
CREATE TRIGGER crmnote_append_only_trg BEFORE UPDATE OR DELETE ON CrmNote
    FOR EACH ROW EXECUTE FUNCTION crm_extras_append_only();
DROP TRIGGER IF EXISTS crmcontact_append_only_trg ON CrmContact;
CREATE TRIGGER crmcontact_append_only_trg BEFORE UPDATE OR DELETE ON CrmContact
    FOR EACH ROW EXECUTE FUNCTION crm_extras_append_only();
