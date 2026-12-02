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

-- Field data first (children before parents).
DELETE FROM FieldEntryChecklistAnswer
 WHERE FieldEntryID IN (SELECT FieldEntryID FROM FieldEntry WHERE FieldEntryClientID::text LIKE '5a3e0000-0000-4000-8000-%');
DELETE FROM FieldEntryBeneficiary
 WHERE FieldEntryID IN (SELECT FieldEntryID FROM FieldEntry WHERE FieldEntryClientID::text LIKE '5a3e0000-0000-4000-8000-%')
    OR BeneficiaryID IN (SELECT BeneficiaryID FROM Beneficiary WHERE BeneficiaryAddress LIKE '%[sample]');
DELETE FROM Photo
 WHERE FieldEntryID IN (SELECT FieldEntryID FROM FieldEntry WHERE FieldEntryClientID::text LIKE '5a3e0000-0000-4000-8000-%');
DELETE FROM FieldEntry WHERE FieldEntryClientID::text LIKE '5a3e0000-0000-4000-8000-%';
DELETE FROM Beneficiary WHERE BeneficiaryAddress LIKE '%[sample]';

-- Money.
DELETE FROM Donation WHERE DonationNote = 'Sample data'
   OR DonorID IN (SELECT DonorID FROM Donor WHERE DonorEmail LIKE '%@sample.srca.test');
DELETE FROM Donor WHERE DonorEmail LIKE '%@sample.srca.test';
DELETE FROM BudgetCategory
 WHERE BudgetID IN (SELECT BudgetID FROM Budget
                     WHERE (BudgetFiscalYear, BudgetTotalAmount) IN ((2025, 52000.00), (2026, 85000.00)));
DELETE FROM Budget WHERE (BudgetFiscalYear, BudgetTotalAmount) IN ((2025, 52000.00), (2026, 85000.00));

-- Everything else.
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
   AND NOT EXISTS (SELECT 1 FROM AuditLog l WHERE l.ActorStaffID = s.StaffID);
