-- Removes every row added by db/seed/sample-data.sql, and nothing else.
-- Run this before SRCA starts entering real data.
--   npm run sample:remove   (or on AWS, see README "Sample data")
--
-- How sample rows are recognised (see the header of sample-data.sql):
--   * Staff, Donor, Inquiry emails end in @sample.srca.test
--   * FieldEntry client IDs start with 5a3e0000-0000-4000-8000-
--   * Project descriptions and Beneficiary addresses end with [sample]
--     (neither is shown on the public site)
--   * BlogPost picture paths end with #sample (invisible in the image URL)
--   * Donation notes are exactly 'Sample data'
--   * Budgets are the exact (year, total) pairs 2025/52000 and 2026/85000

-- Lets this transaction (only) delete protected history attached to sample
-- rows: gift corrections, CRM notes, extra contacts and replies (migration 036).
SET LOCAL srca.sample_cleanup = 'on';

-- Protect the whole version graph whenever it contains real data. The locks
-- prevent an upload or resolution from attaching a real version during cleanup.
LOCK TABLE field_event, fieldentry, field_event_revision, field_event_duplicate, photo, fieldentrybeneficiary, beneficiary
  IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE sample_field_nodes_to_remove AS
WITH RECURSIVE links(a, b) AS (
  SELECT 'g:' || event_id::text, 'e:' || fieldentryid::text FROM fieldentry WHERE event_id IS NOT NULL
  UNION
  SELECT 'g:' || event_id::text, 'e:' || head_entry_id::text FROM field_event WHERE head_entry_id IS NOT NULL
  UNION
  SELECT 'g:' || event_id::text, 'e:' || fieldentryid::text FROM field_event_revision
  UNION
  SELECT 'e:' || base_entry_id::text, 'e:' || fieldentryid::text FROM fieldentry WHERE base_entry_id IS NOT NULL
  UNION
  SELECT 'g:' || event_a::text, 'g:' || event_b::text FROM field_event_duplicate
  UNION
  SELECT 'g:' || event_id::text, 'g:' || duplicate_of::text FROM field_event WHERE duplicate_of IS NOT NULL
), edges(a, b) AS (
  SELECT a, b FROM links UNION ALL SELECT b, a FROM links
), protected(node) AS (
  SELECT 'e:' || fieldentryid::text FROM fieldentry
    WHERE fieldentryclientid IS NULL OR fieldentryclientid::text NOT LIKE '5a3e0000-0000-4000-8000-%'
  UNION
  SELECT 'g:' || event_id::text FROM field_event
    WHERE event_id::text NOT LIKE '5a3e0000-0000-4000-8000-%'
  UNION
  SELECT 'e:' || p.fieldentryid::text FROM photo p
  UNION
  SELECT 'e:' || pl.field_entry_id::text FROM photo_library pl WHERE pl.field_entry_id IS NOT NULL
  UNION
  SELECT 'e:' || eb.fieldentryid::text FROM fieldentrybeneficiary eb
    JOIN beneficiary b ON b.beneficiaryid = eb.beneficiaryid
    WHERE b.beneficiaryaddress IS NULL OR b.beneficiaryaddress NOT LIKE '%[sample]'
  UNION
  SELECT edges.b FROM protected JOIN edges ON edges.a = protected.node
)
SELECT 'e:' || fieldentryid::text AS node FROM fieldentry
  WHERE fieldentryclientid::text LIKE '5a3e0000-0000-4000-8000-%'
    AND NOT EXISTS (SELECT 1 FROM protected WHERE node = 'e:' || fieldentryid::text)
UNION ALL
SELECT 'g:' || event_id::text FROM field_event
  WHERE event_id::text LIKE '5a3e0000-0000-4000-8000-%'
    AND NOT EXISTS (SELECT 1 FROM protected WHERE node = 'g:' || event_id::text);

DELETE FROM FieldEntryChecklistAnswer WHERE 'e:' || FieldEntryID::text IN (SELECT node FROM sample_field_nodes_to_remove);
DELETE FROM FieldEntryBeneficiary WHERE 'e:' || FieldEntryID::text IN (SELECT node FROM sample_field_nodes_to_remove);
DELETE FROM Photo WHERE 'e:' || FieldEntryID::text IN (SELECT node FROM sample_field_nodes_to_remove);
DELETE FROM field_event_duplicate
 WHERE 'g:' || event_a::text IN (SELECT node FROM sample_field_nodes_to_remove)
   AND 'g:' || event_b::text IN (SELECT node FROM sample_field_nodes_to_remove);
DELETE FROM field_event_revision WHERE 'g:' || event_id::text IN (SELECT node FROM sample_field_nodes_to_remove);
UPDATE field_event SET head_entry_id = NULL, duplicate_of = NULL WHERE 'g:' || event_id::text IN (SELECT node FROM sample_field_nodes_to_remove);
DELETE FROM FieldEntry WHERE 'e:' || FieldEntryID::text IN (SELECT node FROM sample_field_nodes_to_remove);
DELETE FROM field_event WHERE 'g:' || event_id::text IN (SELECT node FROM sample_field_nodes_to_remove);
DROP TABLE sample_field_nodes_to_remove;
DELETE FROM Beneficiary b WHERE BeneficiaryAddress LIKE '%[sample]'
  AND NOT EXISTS (SELECT 1 FROM FieldEntryBeneficiary eb WHERE eb.BeneficiaryID = b.BeneficiaryID);

-- Money. Corrections staff made on sample gifts or donors go with them.
DELETE FROM donation_correction
 WHERE donationid IN (SELECT DonationID FROM Donation WHERE DonationNote = 'Sample data')
    OR donorid IN (SELECT DonorID FROM Donor WHERE DonorEmail LIKE '%@sample.srca.test');
DELETE FROM Donation WHERE DonationNote = 'Sample data';
-- An inquiry converted into a sample donor (CRM board) keeps its history but loses the link.
UPDATE Inquiry SET InquiryDonorID = NULL
 WHERE InquiryDonorID IN (SELECT DonorID FROM Donor WHERE DonorEmail LIKE '%@sample.srca.test');
DELETE FROM CrmNote WHERE DonorID IN (SELECT DonorID FROM Donor WHERE DonorEmail LIKE '%@sample.srca.test'
  AND NOT EXISTS (SELECT 1 FROM Donation donation WHERE donation.DonorID = Donor.DonorID));
DELETE FROM CrmContact WHERE DonorID IN (SELECT DonorID FROM Donor WHERE DonorEmail LIKE '%@sample.srca.test'
  AND NOT EXISTS (SELECT 1 FROM Donation donation WHERE donation.DonorID = Donor.DonorID));
DELETE FROM Donor d WHERE DonorEmail LIKE '%@sample.srca.test'
  AND NOT EXISTS (SELECT 1 FROM Donation donation WHERE donation.DonorID = d.DonorID);
DELETE FROM BudgetCategory
 WHERE BudgetID IN (SELECT BudgetID FROM Budget
                     WHERE (BudgetFiscalYear, BudgetTotalAmount) IN ((2025, 52000.00), (2026, 85000.00)));
DELETE FROM Budget WHERE (BudgetFiscalYear, BudgetTotalAmount) IN ((2025, 52000.00), (2026, 85000.00));

-- Business labor days (the businesses themselves are real, migration 032).
DELETE FROM BusinessExpense WHERE LaborDayID IN
  (SELECT LaborDayID FROM BusinessLaborDay WHERE ClientID::text LIKE '5a3e0000-0000-4000-8000-2%');
DELETE FROM BusinessLaborDay WHERE ClientID::text LIKE '5a3e0000-0000-4000-8000-2%';

-- Everything else.
DELETE FROM InquiryContactLog WHERE InquiryID IN (SELECT InquiryID FROM Inquiry WHERE InquiryEmail LIKE '%@sample.srca.test');
DELETE FROM InquiryReply WHERE InquiryID IN (SELECT InquiryID FROM Inquiry WHERE InquiryEmail LIKE '%@sample.srca.test');
DELETE FROM CrmNote WHERE InquiryID IN (SELECT InquiryID FROM Inquiry WHERE InquiryEmail LIKE '%@sample.srca.test');
DELETE FROM CrmContact WHERE InquiryID IN (SELECT InquiryID FROM Inquiry WHERE InquiryEmail LIKE '%@sample.srca.test');
DELETE FROM Inquiry WHERE InquiryEmail LIKE '%@sample.srca.test';
DELETE FROM BlogPost WHERE BlogPostPicturePath LIKE '%#sample';
DELETE FROM Project p
 WHERE p.ProjectDescription LIKE '%[sample]'
   AND NOT EXISTS (SELECT 1 FROM FieldEntry f WHERE f.ProjectID = p.ProjectID);
-- Sample field agents never get a StaffAccount, so they can't sign in; keep
-- any that real data now points at (AuditLog, FieldEntry).
DELETE FROM Staff s
 WHERE s.StaffEmail LIKE '%@sample.srca.test'
   AND NOT EXISTS (SELECT 1 FROM StaffAccount a WHERE a.StaffID = s.StaffID)
   AND NOT EXISTS (SELECT 1 FROM FieldEntry f WHERE f.StaffID = s.StaffID)
   AND NOT EXISTS (SELECT 1 FROM BusinessLaborDay l WHERE l.StaffID = s.StaffID OR l.ReviewedBy = s.StaffID)
   AND NOT EXISTS (SELECT 1 FROM AuditLog l WHERE l.ActorStaffID = s.StaffID)
   AND NOT EXISTS (SELECT 1 FROM Inquiry i WHERE i.InquiryTriagedBy = s.StaffID)
   AND NOT EXISTS (SELECT 1 FROM donation_correction c WHERE c.requested_by = s.StaffID OR c.reviewed_by = s.StaffID);
