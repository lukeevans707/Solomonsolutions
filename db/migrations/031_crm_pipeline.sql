-- CRM page (inquiries board, newsletter, donors). Safe to run twice.
--
-- 1. Inquiry stages, as on the board:
--      Uncontacted (new) -> Contacted -> Call scheduled -> Nurture
--      -> Contract signed | Not interested
--    In conversation becomes Nurture, Partner/Donor becomes Contract signed,
--    Closed becomes Not interested. Inquiries are never deleted.
ALTER TABLE Inquiry DROP CONSTRAINT IF EXISTS inquiry_status_ck;
UPDATE Inquiry SET InquiryStatus = 'nurture' WHERE InquiryStatus = 'in_conversation';
UPDATE Inquiry SET InquiryStatus = 'contract_signed' WHERE InquiryStatus = 'partner_donor';
UPDATE Inquiry SET InquiryStatus = 'not_interested' WHERE InquiryStatus = 'closed';
ALTER TABLE Inquiry ADD CONSTRAINT inquiry_status_ck
  CHECK (InquiryStatus IN ('new', 'contacted', 'call_scheduled', 'nurture', 'contract_signed', 'not_interested'));

-- 2. When an admin converts a signed inquiry into a donor record.
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryDonorID INTEGER REFERENCES Donor(DonorID);
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryConvertedAt TIMESTAMPTZ;

-- 3. Contact log: each call or email a rep makes to an inquiry. Add-only.
CREATE TABLE IF NOT EXISTS InquiryContactLog (
    ContactLogID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    InquiryID INTEGER NOT NULL REFERENCES Inquiry(InquiryID),
    ContactMethod TEXT NOT NULL CHECK (ContactMethod IN ('call', 'email', 'other')),
    ContactNote TEXT NOT NULL CHECK (length(ContactNote) BETWEEN 1 AND 2000),
    ContactStaffEmail TEXT,
    ContactAt TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS inquirycontactlog_inquiry_idx ON InquiryContactLog (InquiryID, ContactAt DESC);

-- 4. Removing a donor hides them from the CRM. The row, gifts and history
--    stay, so totals on the public site and the audit trail still add up.
ALTER TABLE Donor ADD COLUMN IF NOT EXISTS DonorRemovedAt TIMESTAMPTZ;
