-- AI triage of website inquiries. Claude suggests a type, pillar, spam
-- likelihood, owner and a short summary; staff confirm or change them.
--
-- The AI's suggestion and the staff decision live in separate columns on
-- purpose: the suggestion is never overwritten, so we can always see what the
-- AI said, what a person decided, and how often they agree (this is the
-- accuracy record for the project's AI documentation).
--
-- Safe to run twice (db/schema.sql already has these columns on a fresh
-- database).
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryAiStatus TEXT;        -- pending, done, failed or skipped; NULL = never tried
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryAiAt TIMESTAMPTZ;     -- when the last attempt started (also drives the daily limit)
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryAiError TEXT;         -- a short reason code when it didn't work, never message content
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryAiType TEXT;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryAiPillar TEXT;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryAiSpam TEXT;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryAiOwner TEXT;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryAiSummary TEXT;
-- What staff decided (NULL until someone confirms).
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryType TEXT;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryPillar TEXT;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryOwner TEXT;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryIsSpam BOOLEAN;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryTriagedBy INTEGER REFERENCES Staff(StaffID);
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryTriagedAt TIMESTAMPTZ;

-- The database refuses any value outside the fixed lists, whoever writes it.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inquiry_triage_ck') THEN
    ALTER TABLE Inquiry ADD CONSTRAINT inquiry_triage_ck CHECK (
      (InquiryAiStatus IS NULL OR InquiryAiStatus IN ('pending', 'done', 'failed', 'skipped'))
      AND (InquiryAiType IS NULL OR InquiryAiType IN ('donate', 'volunteer', 'partner', 'other'))
      AND (InquiryType IS NULL OR InquiryType IN ('donate', 'volunteer', 'partner', 'other'))
      AND (InquiryAiPillar IS NULL OR InquiryAiPillar IN ('education', 'basic_needs', 'job_creation', 'none'))
      AND (InquiryPillar IS NULL OR InquiryPillar IN ('education', 'basic_needs', 'job_creation', 'none'))
      AND (InquiryAiSpam IS NULL OR InquiryAiSpam IN ('low', 'medium', 'high'))
      AND (InquiryAiOwner IS NULL OR InquiryAiOwner IN ('donor_relations', 'volunteer_coordination', 'partnerships', 'programs', 'general'))
      AND (InquiryOwner IS NULL OR InquiryOwner IN ('donor_relations', 'volunteer_coordination', 'partnerships', 'programs', 'general'))
    );
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS inquiry_aiat_idx ON Inquiry (InquiryAiAt);
