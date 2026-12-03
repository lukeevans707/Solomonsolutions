-- Inquiry pipeline statuses, as the brief asks for the CRM:
--   New -> Contacted -> In conversation -> Partner/Donor -> Closed
-- "Replied" (the old middle status) becomes "Contacted". Safe to run twice.
-- Inquiries are never deleted, so existing rows are renamed, not removed.
ALTER TABLE Inquiry DROP CONSTRAINT IF EXISTS inquiry_status_ck;
UPDATE Inquiry SET InquiryStatus = 'contacted' WHERE InquiryStatus = 'replied';
ALTER TABLE Inquiry ADD CONSTRAINT inquiry_status_ck
  CHECK (InquiryStatus IN ('new', 'contacted', 'in_conversation', 'partner_donor', 'closed'));
