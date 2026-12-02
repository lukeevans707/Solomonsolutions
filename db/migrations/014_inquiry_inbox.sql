-- Existing inquiries lack full form snapshots; keep their values unchanged.
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryInterest TEXT;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryOrgType TEXT;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryOrganization TEXT;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryNewsletterOptIn BOOLEAN;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryContactConsent BOOLEAN;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryReceivedAt TIMESTAMPTZ;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquirySourcePage TEXT;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryForm JSONB;
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryFingerprint TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS inquiry_fingerprint_unique ON Inquiry (InquiryFingerprint);
