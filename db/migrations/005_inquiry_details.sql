-- Get involved form: keep everything the visitor sends, and let staff track
-- which inquiries have had a reply. Safe to run twice (db/schema.sql already
-- has these columns on a fresh database).
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryInterest TEXT;            -- volunteer, donate or partner
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryOrgType TEXT;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryOrganization TEXT;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryNewsletterOptIn BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryContactConsent BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryReceivedAt TIMESTAMPTZ DEFAULT now();
-- Inquiries are never deleted: staff move them from new to replied or closed.
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryStatus TEXT NOT NULL DEFAULT 'new';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inquiry_status_ck') THEN
    ALTER TABLE Inquiry ADD CONSTRAINT inquiry_status_ck CHECK (InquiryStatus IN ('new', 'replied', 'closed'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS inquiry_status_idx ON Inquiry (InquiryStatus, InquiryDate DESC);
