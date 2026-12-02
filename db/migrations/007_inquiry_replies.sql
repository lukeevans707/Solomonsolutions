-- Reply drafts for website inquiries. Claude drafts, staff edit and approve,
-- and the approved text is kept ready to copy into an email. Nothing is sent
-- by the site (email sending isn't set up yet).
--
-- Why these columns:
--   * ReplyAiBody / ReplyAiSubject keep exactly what the AI wrote, never
--     changed, next to the text staff finally approved, so we can show how
--     much people edit AI drafts.
--   * An approved reply can never be changed or deleted (trigger below): it is
--     the record of what was approved. To say something different, draft a new
--     reply.
--   * At most one open draft per inquiry (partial unique index); drafting again
--     replaces it.
--
-- Safe to run twice (db/schema.sql already has all of this on a fresh database).
CREATE TABLE IF NOT EXISTS InquiryReply (
    InquiryReplyID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    InquiryID INTEGER NOT NULL REFERENCES Inquiry(InquiryID),
    ReplyStatus TEXT NOT NULL CHECK (ReplyStatus IN ('draft', 'approved')),
    ReplySource TEXT NOT NULL CHECK (ReplySource IN ('ai', 'manual')),
    ReplySubject TEXT NOT NULL,
    ReplyBody TEXT NOT NULL,
    ReplyAiSubject TEXT,
    ReplyAiBody TEXT,
    ReplyAiAt TIMESTAMPTZ,
    ReplyNeedsStaff TEXT,  -- what the AI could not answer from the approved facts, one item per line
    ReplyCreatedBy INTEGER REFERENCES Staff(StaffID),
    ReplyCreatedAt TIMESTAMPTZ NOT NULL DEFAULT now(),
    ReplyUpdatedAt TIMESTAMPTZ NOT NULL DEFAULT now(),
    ReplyApprovedBy INTEGER REFERENCES Staff(StaffID),
    ReplyApprovedAt TIMESTAMPTZ,
    CONSTRAINT inquiryreply_approved_ck CHECK (ReplyStatus <> 'approved' OR ReplyApprovedAt IS NOT NULL),
    CONSTRAINT inquiryreply_ai_ck CHECK (ReplySource <> 'ai' OR ReplyAiBody IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS inquiryreply_inquiry_idx ON InquiryReply (InquiryID, ReplyCreatedAt DESC);
CREATE UNIQUE INDEX IF NOT EXISTS inquiryreply_one_draft_uq ON InquiryReply (InquiryID) WHERE ReplyStatus = 'draft';
CREATE INDEX IF NOT EXISTS inquiryreply_aiat_idx ON InquiryReply (ReplyAiAt);

CREATE OR REPLACE FUNCTION inquiryreply_protect() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Replies are never deleted';
    END IF;
    IF OLD.ReplyStatus = 'approved' THEN
        RAISE EXCEPTION 'An approved reply cannot be changed. Draft a new one instead.';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS inquiryreply_protect_trg ON InquiryReply;
CREATE TRIGGER inquiryreply_protect_trg
    BEFORE UPDATE OR DELETE ON InquiryReply
    FOR EACH ROW EXECUTE FUNCTION inquiryreply_protect();
