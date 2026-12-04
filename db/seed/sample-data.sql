-- SAMPLE DATA for demos, testing and the IS 402 "populate the database" script.
-- None of this is real SRCA data. People, donors, amounts and visits are made
-- up; places are real Solomon Islands locations.
--
-- Run with scripts/sample-data.js, which runs remove-sample-data.sql first and
-- then this file, in one transaction (so re-running replaces it, never doubles it):
--   Local:  npm run sample:load      (and npm run sample:remove)
--   AWS:    see README "Sample data" (runs on the app server through CloudShell)
--   psql:   psql -1 -f db/seed/remove-sample-data.sql -f db/seed/sample-data.sql
--
-- Every sample row carries a hidden tag so the removal script deletes exactly
-- these rows and nothing real:
--   * Staff, Donor, Inquiry emails end in @sample.srca.test
--   * FieldEntry client IDs start with 5a3e0000-0000-4000-8000-
--   * Project descriptions and Beneficiary addresses end with [sample]
--   * BlogPost picture paths end with #sample
--   * Donation notes are exactly 'Sample data'
--   * Budgets are the exact (year, total) pairs 2025/52000 and 2026/85000
-- Sample field agents get no StaffAccount, so they can never sign in.

-- ---------------------------------------------------------------------------
-- Projects (the three pillars, plus the job-creation pilots from SRCA's deck)
-- ---------------------------------------------------------------------------
INSERT INTO Project (FieldEntryProject, ProjectName, ProjectStartDate, ProjectEndDate, ProjectDescription) VALUES
  ('Basic needs',  'WASH stations - Honiara',              '2025-03-01', NULL,         'Water tank, toilet, shower and sink at members'' homes around Honiara. [sample]'),
  ('Basic needs',  'WASH stations - Malaita',              '2025-09-01', NULL,         'WASH stations for families near Auki and the north Malaita coast. [sample]'),
  ('Education',    'School fees - Guadalcanal',            '2025-01-15', NULL,         'School fees, uniforms and books, Nursery to Form 7. [sample]'),
  ('Education',    'School fees - Malaita',                '2025-06-01', NULL,         'School fees and mentoring for students around Auki. [sample]'),
  ('Basic needs',  'Home repairs - widows and elderly',    '2025-05-01', NULL,         'Repairing and cyclone-proofing homes for widows, the elderly and single parents. [sample]'),
  ('Basic needs',  'Food support - widows and single mothers', '2025-02-01', NULL,     'Monthly food support for women with no way to earn a living. [sample]'),
  ('Job creation', 'Cafe and shave ice pilot',             '2026-06-01', '2026-12-31', 'Six-month SRCA-owned cafe pilot led by the women''s team. [sample]'),
  ('Job creation', 'Farming and gardens pilot',            '2026-07-01', '2026-12-31', 'Six-month pilot raising poultry and vegetables for local markets. [sample]'),
  ('Job creation', 'HER Project - Makira',                 '2026-10-01', NULL,         'Possible pilot with World Vision: reusable pads and menstrual health education. [sample]');
-- A reload keeps sample rows that real records now point at (see
-- remove-sample-data.sql); drop the fresh copy so nothing is joined twice.
DELETE FROM Project n WHERE n.ProjectDescription LIKE '%[sample]'
  AND EXISTS (SELECT 1 FROM Project o WHERE o.ProjectName = n.ProjectName AND o.ProjectDescription LIKE '%[sample]' AND o.ProjectID < n.ProjectID)
  AND NOT EXISTS (SELECT 1 FROM FieldEntry f WHERE f.ProjectID = n.ProjectID);

-- ---------------------------------------------------------------------------
-- Field agents (Staff with no StaffAccount, so they can't sign in)
-- ---------------------------------------------------------------------------
INSERT INTO Staff (StaffEmail, StaffFirstName, StaffLastName, StaffMessenger, StaffPhone, StaffAddress, StaffRole) VALUES
  ('mary.kokoe@sample.srca.test',   'Mary',   'Kokoe',   NULL, NULL, 'Honiara', 'field'),
  ('peter.ramo@sample.srca.test',   'Peter',  'Ramo',    NULL, NULL, 'Auki',    'field'),
  ('ruth.manele@sample.srca.test',  'Ruth',   'Manele',  NULL, NULL, 'Honiara', 'field'),
  ('john.toata@sample.srca.test',   'John',   'Toata',   NULL, NULL, 'Kirakira','field');
-- A reload keeps sample rows that real records now point at (see
-- remove-sample-data.sql); drop the fresh copy so nothing is joined twice.
DELETE FROM Staff n WHERE n.StaffEmail LIKE '%@sample.srca.test'
  AND EXISTS (SELECT 1 FROM Staff o WHERE o.StaffEmail = n.StaffEmail AND o.StaffID < n.StaffID)
  AND NOT EXISTS (SELECT 1 FROM FieldEntry f WHERE f.StaffID = n.StaffID)
  AND NOT EXISTS (SELECT 1 FROM BusinessLaborDay l WHERE l.StaffID = n.StaffID OR l.ReviewedBy = n.StaffID);

-- ---------------------------------------------------------------------------
-- Beneficiaries (made-up families; address carries the tag, never shown publicly)
-- ---------------------------------------------------------------------------
INSERT INTO Beneficiary (BeneficiaryFirstName, BeneficiaryLastName, BeneficiaryBirthdate, BeneficiaryPhone, BeneficiaryMessenger, BeneficiaryAddress) VALUES
  ('Esther',  'Maeke',    '1979-04-12', NULL, NULL, 'Kola''a Ridge, Honiara [sample]'),
  ('Joseph',  'Haununu',  '1968-09-03', NULL, NULL, 'White River, Honiara [sample]'),
  ('Grace',   'Tafoa',    '1985-01-22', NULL, NULL, 'Burns Creek, Honiara [sample]'),
  ('Samuel',  'Lilo',     '1990-07-30', NULL, NULL, 'Kukum, Honiara [sample]'),
  ('Martha',  'Ofasia',   '1958-11-18', NULL, NULL, 'Tuvaruhu, Honiara [sample]'),
  ('Daniel',  'Kwaiga',   '1982-05-09', NULL, NULL, 'Auki, Malaita [sample]'),
  ('Lydia',   'Fa''arodo', '1977-02-14', NULL, NULL, 'Malu''u, Malaita [sample]'),
  ('Paul',    'Taloikwai','1988-12-01', NULL, NULL, 'Gwaunaru''u, Malaita [sample]'),
  ('Rebecca', 'Sasae',    '1994-03-27', NULL, NULL, 'Tetere, Guadalcanal [sample]'),
  ('Timothy', 'Bosamata', '1971-08-15', NULL, NULL, 'Ruavatu, Guadalcanal [sample]'),
  ('Naomi',   'Hiriasia', '1965-06-06', NULL, NULL, 'Kirakira, Makira [sample]'),
  ('Ruth',    'Kenilorea','1999-10-10', NULL, NULL, 'Henderson, Guadalcanal [sample]');
-- A reload keeps sample rows that real records now point at (see
-- remove-sample-data.sql); drop the fresh copy so nothing is joined twice.
DELETE FROM Beneficiary n WHERE n.BeneficiaryAddress LIKE '%[sample]'
  AND EXISTS (SELECT 1 FROM Beneficiary o WHERE o.BeneficiaryAddress = n.BeneficiaryAddress AND o.BeneficiaryID < n.BeneficiaryID)
  AND NOT EXISTS (SELECT 1 FROM FieldEntryBeneficiary eb WHERE eb.BeneficiaryID = n.BeneficiaryID);

-- ---------------------------------------------------------------------------
-- Field entries: approved visits feed the impact results; a few are pending.
-- ---------------------------------------------------------------------------
INSERT INTO FieldEntry (ProjectID, StaffID, FieldEntryDate, FieldEntryLocation, FieldEntryType, FieldEntryNotes,
                        FieldEntryPhotoConsent, FieldEntryPhotoConsentSignature, FieldEntryReviewStatus, FieldEntryReceiptPath,
                        FieldEntrySpendAmount, FieldEntryClientID, FieldEntryLatitude, FieldEntryLongitude,
                        FieldEntryStoryConsent, FieldEntryGuardianConsent, FieldEntryRecordedAt, FieldEntryReceivedAt)
SELECT p.ProjectID, s.StaffID, v.d::date, v.loc, 'visit', v.note,
       v.photo, CASE WHEN v.photo THEN 'Head of household (verbal, recorded by agent)' END, v.status, NULL,
       v.spend, v.cid::uuid, v.lat, v.lng,
       v.story, false, (v.d || ' 10:30+11')::timestamptz, (v.d || ' 17:45+11')::timestamptz + interval '1 day'
FROM (VALUES
  -- project,                                  agent,                          date,         place,                       note,                                                                        photo, status,     spend,   client id,                                  lat,       lng,       story
  ('WASH stations - Honiara',                  'mary.kokoe@sample.srca.test',  '2026-09-04', 'Kola''a Ridge, Honiara',    'Tank installed and connected. Family of 7 now has water at home.',           true,  'approved', 1850.00, '5a3e0000-0000-4000-8000-000000000001', -9.44120, 159.96210, true),
  ('WASH stations - Honiara',                  'mary.kokoe@sample.srca.test',  '2026-09-18', 'White River, Honiara',      'Toilet and shower block finished. Soap and handwashing station in place.',  true,  'approved', 1620.00, '5a3e0000-0000-4000-8000-000000000002', -9.43180, 159.91240, false),
  ('WASH stations - Honiara',                  'ruth.manele@sample.srca.test', '2026-10-02', 'Burns Creek, Honiara',      'Follow-up visit: water clear, gutters clean, family knows who to call.',     false, 'approved', NULL,    '5a3e0000-0000-4000-8000-000000000003', -9.44310, 160.02790, false),
  ('WASH stations - Honiara',                  'ruth.manele@sample.srca.test', '2026-10-16', 'Kukum, Honiara',            'New sink installed; first-flush diverter needed adjusting.',                 true,  'approved', 640.00,  '5a3e0000-0000-4000-8000-000000000004', -9.43020, 159.97250, false),
  ('WASH stations - Honiara',                  'mary.kokoe@sample.srca.test',  '2026-11-06', 'Tuvaruhu, Honiara',         'Tank and sink done. Family asked for a second tap near the garden.',        true,  'approved', 1910.00, '5a3e0000-0000-4000-8000-000000000005', -9.44680, 159.94810, true),
  ('WASH stations - Honiara',                  'ruth.manele@sample.srca.test', '2026-11-27', 'Henderson, Guadalcanal',    'Site visit before install. Ground levelled for the tank stand.',             false, 'pending',  NULL,    '5a3e0000-0000-4000-8000-000000000006', -9.42790, 160.05510, false),
  ('WASH stations - Malaita',                  'peter.ramo@sample.srca.test',  '2026-09-25', 'Auki, Malaita',             'First Malaita WASH station complete. Crew of 3 local men employed.',          true,  'approved', 2100.00, '5a3e0000-0000-4000-8000-000000000007', -8.76920, 160.70310, true),
  ('WASH stations - Malaita',                  'peter.ramo@sample.srca.test',  '2026-10-23', 'Malu''u, Malaita',          'Tank delivered by boat; installation done the same week.',                    true,  'approved', 2340.00, '5a3e0000-0000-4000-8000-000000000008', -8.35880, 160.63740, false),
  ('WASH stations - Malaita',                  'peter.ramo@sample.srca.test',  '2026-11-20', 'Gwaunaru''u, Malaita',      'Toilet usable but door needs replacing. Repair booked.',                     false, 'pending',  180.00,  '5a3e0000-0000-4000-8000-000000000009', -8.70510, 160.67950, false),
  ('School fees - Guadalcanal',                'ruth.manele@sample.srca.test', '2026-09-08', 'Burns Creek, Honiara',      'Term 3 fees paid for 14 students. Uniforms delivered.',                       true,  'approved', 2380.00, '5a3e0000-0000-4000-8000-00000000000a', -9.44450, 160.03120, true),
  ('School fees - Guadalcanal',                'mary.kokoe@sample.srca.test',  '2026-09-29', 'Tetere, Guadalcanal',       'Visited 6 families; all children attending most days.',                       false, 'approved', NULL,    '5a3e0000-0000-4000-8000-00000000000b', -9.45210, 160.22340, false),
  ('School fees - Guadalcanal',                'ruth.manele@sample.srca.test', '2026-10-20', 'Ruavatu, Guadalcanal',      'Books and supplies for 9 students. One family reports transport barrier.',   true,  'approved', 610.00,  '5a3e0000-0000-4000-8000-00000000000c', -9.42070, 160.32150, false),
  ('School fees - Guadalcanal',                'mary.kokoe@sample.srca.test',  '2026-11-24', 'Henderson, Guadalcanal',    'Term 4 enrolment checks for 11 students.',                                    false, 'pending',  NULL,    '5a3e0000-0000-4000-8000-00000000000d', -9.43240, 160.04790, false),
  ('School fees - Malaita',                    'peter.ramo@sample.srca.test',  '2026-09-15', 'Auki, Malaita',             'Fees paid for 21 students at Auki schools.',                                  false, 'approved', 3150.00, '5a3e0000-0000-4000-8000-00000000000e', -8.77310, 160.69880, false),
  ('School fees - Malaita',                    'peter.ramo@sample.srca.test',  '2026-10-27', 'Malu''u, Malaita',          'Mentoring session with 8 Form 5-7 students about trades and Pathway.',        true,  'approved', NULL,    '5a3e0000-0000-4000-8000-00000000000f', -8.36210, 160.63120, true),
  ('Home repairs - widows and elderly',        'ruth.manele@sample.srca.test', '2026-09-11', 'White River, Honiara',      'Roof replaced for a widow''s home before cyclone season.',                     true,  'approved', 1450.00, '5a3e0000-0000-4000-8000-000000000010', -9.42980, 159.90870, true),
  ('Home repairs - widows and elderly',        'mary.kokoe@sample.srca.test',  '2026-10-09', 'Kola''a Ridge, Honiara',    'Floor and steps rebuilt; local crew of 4.',                                   true,  'approved', 980.00,  '5a3e0000-0000-4000-8000-000000000011', -9.43870, 159.96530, false),
  ('Home repairs - widows and elderly',        'john.toata@sample.srca.test',  '2026-11-13', 'Kirakira, Makira',          'Home frame raised. Walls next week.',                                         true,  'approved', 1320.00, '5a3e0000-0000-4000-8000-000000000012', -10.45410, 161.92030, false),
  ('Food support - widows and single mothers', 'ruth.manele@sample.srca.test', '2026-10-01', 'Kukum, Honiara',            'Monthly food packs delivered to 22 women.',                                   false, 'approved', 1540.00, '5a3e0000-0000-4000-8000-000000000013', -9.43110, 159.97560, false),
  ('Food support - widows and single mothers', 'ruth.manele@sample.srca.test', '2026-11-02', 'Kukum, Honiara',            'Monthly food packs delivered to 24 women.',                                   false, 'approved', 1610.00, '5a3e0000-0000-4000-8000-000000000014', -9.43140, 159.97610, false),
  ('Cafe and shave ice pilot',                 'mary.kokoe@sample.srca.test',  '2026-10-14', 'Point Cruz, Honiara',       'Cafe opened at Point Cruz. 6 women employed, first-week sales SBD 4,200.',    true,  'approved', 3900.00, '5a3e0000-0000-4000-8000-000000000015', -9.42850, 159.95180, true),
  ('Cafe and shave ice pilot',                 'mary.kokoe@sample.srca.test',  '2026-11-18', 'Point Cruz, Honiara',       'Month 2: 6 staff, 212 hours, monthly revenue SBD 16,800.',                    false, 'approved', NULL,    '5a3e0000-0000-4000-8000-000000000016', -9.42860, 159.95210, false),
  ('Farming and gardens pilot',                'john.toata@sample.srca.test',  '2026-10-06', 'Tetere, Guadalcanal',       '400 day-old chicks received; poultry shed complete. 4 people employed.',      true,  'approved', 2750.00, '5a3e0000-0000-4000-8000-000000000017', -9.44980, 160.21650, false),
  ('Farming and gardens pilot',                'john.toata@sample.srca.test',  '2026-11-24', 'Tetere, Guadalcanal',       'First market sales: eggs and cabbage, SBD 3,100.',                            false, 'pending',  NULL,    '5a3e0000-0000-4000-8000-000000000018', -9.45020, 160.21710, false),
  ('HER Project - Makira',                     'john.toata@sample.srca.test',  '2026-11-04', 'Kirakira, Makira',          'Planning visit with World Vision and the women''s group.',                    false, 'approved', 260.00,  '5a3e0000-0000-4000-8000-000000000019', -10.45230, 161.91870, false)
) AS v(proj, agent, d, loc, note, photo, status, spend, cid, lat, lng, story)
JOIN Project p ON p.ProjectName = v.proj AND p.ProjectDescription LIKE '%[sample]'
JOIN Staff s ON s.StaffEmail = v.agent
ON CONFLICT (FieldEntryClientID) DO NOTHING;

-- First visits: the assessment each family had before SRCA's work started,
-- so the Impact page can compare first and latest checks. Client IDs end in
-- 1xx so the answers below can be set by hand.
INSERT INTO FieldEntry (ProjectID, StaffID, FieldEntryDate, FieldEntryLocation, FieldEntryType, FieldEntryNotes,
                        FieldEntryReviewStatus, FieldEntryClientID, FieldEntryLatitude, FieldEntryLongitude,
                        FieldEntryRecordedAt, FieldEntryReceivedAt)
SELECT p.ProjectID, s.StaffID, v.d::date, v.loc, 'visit', v.note, 'approved', v.cid::uuid, v.lat, v.lng,
       (v.d || ' 10:30+11')::timestamptz, (v.d || ' 17:45+11')::timestamptz + interval '1 day'
FROM (VALUES
  ('WASH stations - Honiara',   'mary.kokoe@sample.srca.test',  '2026-06-10', 'Kola''a Ridge, Honiara', 'Assessment: family carries water from the river twice a day.', '5a3e0000-0000-4000-8000-000000000101', -9.44120, 159.96210),
  ('WASH stations - Honiara',   'mary.kokoe@sample.srca.test',  '2026-06-17', 'White River, Honiara',   'Assessment: shared tap down the road, no toilet at home.',     '5a3e0000-0000-4000-8000-000000000102', -9.43180, 159.91240),
  ('WASH stations - Honiara',   'ruth.manele@sample.srca.test', '2026-06-24', 'Burns Creek, Honiara',   'Assessment: old tank cracked, latrine unusable.',              '5a3e0000-0000-4000-8000-000000000103', -9.44310, 160.02790),
  ('WASH stations - Honiara',   'ruth.manele@sample.srca.test', '2026-07-08', 'Kukum, Honiara',         'Assessment: tank works but no handwashing station.',           '5a3e0000-0000-4000-8000-000000000104', -9.43020, 159.97250),
  ('WASH stations - Honiara',   'mary.kokoe@sample.srca.test',  '2026-07-15', 'Tuvaruhu, Honiara',      'Assessment: no tank, pit latrine shared with neighbours.',     '5a3e0000-0000-4000-8000-000000000105', -9.44680, 159.94810),
  ('WASH stations - Malaita',   'peter.ramo@sample.srca.test',  '2026-07-22', 'Auki, Malaita',          'Assessment: water from a stream, cloudy after rain.',          '5a3e0000-0000-4000-8000-000000000106', -8.76920, 160.70310),
  ('WASH stations - Malaita',   'peter.ramo@sample.srca.test',  '2026-08-05', 'Malu''u, Malaita',       'Assessment: no toilet; family uses the beach.',                '5a3e0000-0000-4000-8000-000000000107', -8.35880, 160.63740),
  ('School fees - Guadalcanal', 'ruth.manele@sample.srca.test', '2026-06-12', 'Burns Creek, Honiara',   'Assessment: two children out of school, fees owing.',          '5a3e0000-0000-4000-8000-000000000108', -9.44450, 160.03120),
  ('School fees - Guadalcanal', 'mary.kokoe@sample.srca.test',  '2026-06-26', 'Tetere, Guadalcanal',    'Assessment: enrolled but missing most days to work in the garden.', '5a3e0000-0000-4000-8000-000000000109', -9.45210, 160.22340),
  ('School fees - Guadalcanal', 'ruth.manele@sample.srca.test', '2026-07-10', 'Ruavatu, Guadalcanal',   'Assessment: not enrolled this term, no uniform.',              '5a3e0000-0000-4000-8000-00000000010a', -9.42070, 160.32150),
  ('School fees - Malaita',     'peter.ramo@sample.srca.test',  '2026-07-24', 'Auki, Malaita',          'Assessment: fees unpaid, student sent home.',                  '5a3e0000-0000-4000-8000-00000000010b', -8.77310, 160.69880),
  ('School fees - Malaita',     'peter.ramo@sample.srca.test',  '2026-08-07', 'Malu''u, Malaita',       'Assessment: enrolled and attending; needs books.',             '5a3e0000-0000-4000-8000-00000000010c', -8.36210, 160.63120)
) AS v(proj, agent, d, loc, note, cid, lat, lng)
JOIN Project p ON p.ProjectName = v.proj AND p.ProjectDescription LIKE '%[sample]'
JOIN Staff s ON s.StaffEmail = v.agent
ON CONFLICT (FieldEntryClientID) DO NOTHING;

-- First-visit answers to the four-question family check (migration 034):
-- "yes" only for the items listed, "no" for the rest.
INSERT INTO FieldEntryChecklistAnswer (FieldEntryID, ChecklistItemCode, ChecklistAnswer)
SELECT f.FieldEntryID, c.ChecklistItemCode, CASE WHEN c.ChecklistItemCode = ANY (v.yes) THEN 'yes' ELSE 'no' END
FROM (VALUES
  ('5a3e0000-0000-4000-8000-000000000101', ARRAY['school_attending']),
  ('5a3e0000-0000-4000-8000-000000000102', ARRAY['basic_food']),
  ('5a3e0000-0000-4000-8000-000000000103', ARRAY['school_attending', 'basic_home']),
  ('5a3e0000-0000-4000-8000-000000000104', ARRAY['basic_water', 'basic_home', 'basic_food']),
  ('5a3e0000-0000-4000-8000-000000000105', ARRAY['basic_food']),
  ('5a3e0000-0000-4000-8000-000000000106', ARRAY['basic_water', 'basic_food']),
  ('5a3e0000-0000-4000-8000-000000000107', ARRAY['basic_water']),
  ('5a3e0000-0000-4000-8000-000000000108', ARRAY['basic_home']),
  ('5a3e0000-0000-4000-8000-000000000109', ARRAY['basic_water', 'basic_food']),
  ('5a3e0000-0000-4000-8000-00000000010a', ARRAY['basic_food']),
  ('5a3e0000-0000-4000-8000-00000000010b', ARRAY['basic_home']),
  ('5a3e0000-0000-4000-8000-00000000010c', ARRAY['school_attending', 'basic_water', 'basic_home'])
) AS v(cid, yes)
JOIN FieldEntry f ON f.FieldEntryClientID = v.cid::uuid
JOIN ChecklistItem c ON c.ChecklistName = 'Family'
ON CONFLICT DO NOTHING;

-- Family check answers for the later WASH and school visits (mostly "yes", a
-- few "no" so reports have something to show).
INSERT INTO FieldEntryChecklistAnswer (FieldEntryID, ChecklistItemCode, ChecklistAnswer)
SELECT f.FieldEntryID, c.ChecklistItemCode,
       CASE WHEN abs(hashtext(f.FieldEntryClientID::text || c.ChecklistItemCode)) % 7 = 0 THEN 'no' ELSE 'yes' END
FROM FieldEntry f
JOIN Project p ON p.ProjectID = f.ProjectID
JOIN ChecklistItem c ON c.ChecklistName = 'Family'
WHERE f.FieldEntryClientID::text LIKE '5a3e0000-0000-4000-8000-%'
  AND f.FieldEntryClientID::text NOT LIKE '5a3e0000-0000-4000-8000-0000000001__'
  AND (p.ProjectName LIKE 'WASH%' OR p.ProjectName LIKE 'School fees%')
ON CONFLICT DO NOTHING;

-- Link families to the visits at their homes.
INSERT INTO FieldEntryBeneficiary (FieldEntryID, BeneficiaryID)
SELECT f.FieldEntryID, b.BeneficiaryID
FROM FieldEntry f
JOIN Beneficiary b ON b.BeneficiaryAddress LIKE split_part(f.FieldEntryLocation, ',', 1) || '%'
WHERE f.FieldEntryClientID::text LIKE '5a3e0000-0000-4000-8000-%'
  AND b.BeneficiaryAddress LIKE '%[sample]'
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- More families with two home check-ins each (a first visit and a recent
-- one), so the home page figures and the Impact page have enough families to
-- show. Addresses start "Lot n," and end with [sample]; visit client IDs start
-- 5a3e0000-0000-4000-8000-3 (first) and -4 (latest), so the removal script
-- finds them like every other sample row.
-- ---------------------------------------------------------------------------
INSERT INTO Beneficiary (BeneficiaryFirstName, BeneficiaryLastName, BeneficiaryBirthdate, BeneficiaryAddress)
SELECT (ARRAY['Anna','Peter','Mary','John','Elsie','Wilson','Joyce','Francis','Hilda','Moses','Agnes','David','Florence','Stephen','Janet','Michael','Rose','George','Lucy','Andrew','Betty','Nelson','Clara','Simon'])[1 + (n * 7) % 24],
       (ARRAY['Tome','Rodie','Waleanisia','Kana','Suifa''a','Fono','Galo','Iro','Maena','Ramoni','Totori','Wale','Basi','Pitakaka','Kuku','Lauri','Sade','Teke'])[1 + (n * 5) % 18],
       date '1960-01-01' + ((n * 397) % 13000),
       'Lot ' || n || ', ' || (ARRAY['Kola''a Ridge, Honiara','White River, Honiara','Burns Creek, Honiara','Kukum, Honiara','Tuvaruhu, Honiara','Henderson, Guadalcanal','Tetere, Guadalcanal','Ruavatu, Guadalcanal','Auki, Malaita','Malu''u, Malaita','Gwaunaru''u, Malaita','Kirakira, Makira'])[1 + n % 12] || ' [sample]'
FROM generate_series(1, 84) AS n;
-- A reload keeps sample rows that real records now point at (see
-- remove-sample-data.sql); drop the fresh copy so nothing is joined twice.
DELETE FROM Beneficiary n WHERE n.BeneficiaryAddress LIKE '%[sample]'
  AND EXISTS (SELECT 1 FROM Beneficiary o WHERE o.BeneficiaryAddress = n.BeneficiaryAddress AND o.BeneficiaryID < n.BeneficiaryID)
  AND NOT EXISTS (SELECT 1 FROM FieldEntryBeneficiary eb WHERE eb.BeneficiaryID = n.BeneficiaryID);

INSERT INTO FieldEntry (ProjectID, StaffID, FieldEntryDate, FieldEntryLocation, FieldEntryType, FieldEntryNotes,
                        FieldEntryReviewStatus, FieldEntryClientID, FieldEntryRecordedAt, FieldEntryReceivedAt)
SELECT p.ProjectID, s.StaffID, v.d, split_part(b.BeneficiaryAddress, ', ', 2) || ', ' || split_part(split_part(b.BeneficiaryAddress, ', ', 3), ' [', 1),
       'home_checkin', v.note, 'approved', v.cid::uuid, v.d + time '10:30', v.d + time '17:45' + interval '1 day'
FROM generate_series(1, 84) AS n
JOIN Beneficiary b ON b.BeneficiaryAddress LIKE 'Lot ' || n || ', %[sample]'
CROSS JOIN LATERAL (VALUES
  (current_date - 150 - (n * 3) % 60, 'Home check-in: first visit.', '5a3e0000-0000-4000-8000-3' || lpad(n::text, 11, '0')),
  (current_date - 7 - (n * 5) % 50,   'Home check-in: follow-up visit.', '5a3e0000-0000-4000-8000-4' || lpad(n::text, 11, '0'))
) AS v(d, note, cid)
JOIN Project p ON p.ProjectName = CASE WHEN n % 2 = 0 THEN 'School fees - ' ELSE 'WASH stations - ' END
                 || CASE WHEN b.BeneficiaryAddress LIKE '%Malaita%' THEN 'Malaita' WHEN n % 2 = 0 THEN 'Guadalcanal' ELSE 'Honiara' END
  AND p.ProjectDescription LIKE '%[sample]'
JOIN Staff s ON s.StaffEmail = (ARRAY['mary.kokoe@sample.srca.test','ruth.manele@sample.srca.test','peter.ramo@sample.srca.test','john.toata@sample.srca.test'])[1 + n % 4]
ON CONFLICT (FieldEntryClientID) DO NOTHING;

-- First visits: many needs unmet. Latest visits: most families now have
-- children in school and their basic needs met, a few still don't.
INSERT INTO FieldEntryChecklistAnswer (FieldEntryID, ChecklistItemCode, ChecklistAnswer)
SELECT f.FieldEntryID, c.ChecklistItemCode,
       CASE WHEN f.FieldEntryClientID::text LIKE '5a3e0000-0000-4000-8000-3%' THEN
              CASE WHEN abs(hashtext(f.FieldEntryClientID::text || c.ChecklistItemCode)) % 5 < 2 THEN 'yes' ELSE 'no' END
            ELSE CASE c.ChecklistItemCode
              WHEN 'school_attending' THEN CASE WHEN n % 9 = 0 THEN 'no' ELSE 'yes' END
              WHEN 'basic_water' THEN CASE WHEN n % 6 = 0 THEN 'no' ELSE 'yes' END
              WHEN 'basic_home' THEN CASE WHEN n % 8 = 0 THEN 'no' ELSE 'yes' END
              ELSE CASE WHEN n % 10 = 0 THEN 'no' ELSE 'yes' END END
       END
FROM FieldEntry f
CROSS JOIN LATERAL (SELECT right(f.FieldEntryClientID::text, 11)::int AS n) AS k
JOIN ChecklistItem c ON c.ChecklistName = 'Family'
WHERE f.FieldEntryClientID::text LIKE '5a3e0000-0000-4000-8000-3%' OR f.FieldEntryClientID::text LIKE '5a3e0000-0000-4000-8000-4%'
ON CONFLICT DO NOTHING;

INSERT INTO FieldEntryBeneficiary (FieldEntryID, BeneficiaryID)
SELECT f.FieldEntryID, b.BeneficiaryID
FROM FieldEntry f
JOIN Beneficiary b ON b.BeneficiaryAddress LIKE 'Lot ' || right(f.FieldEntryClientID::text, 11)::int || ', %[sample]'
WHERE f.FieldEntryClientID::text LIKE '5a3e0000-0000-4000-8000-3%' OR f.FieldEntryClientID::text LIKE '5a3e0000-0000-4000-8000-4%'
ON CONFLICT DO NOTHING;

-- About a third of these families have someone working in an SRCA business:
-- one job visit each, linked to the family (Impact: "Families with work
-- through SRCA"). Client IDs start 5a3e0000-0000-4000-8000-5.
INSERT INTO FieldEntry (ProjectID, StaffID, FieldEntryDate, FieldEntryLocation, FieldEntryType, FieldEntryNotes,
                        FieldEntryReviewStatus, FieldEntryClientID, FieldEntryRecordedAt, FieldEntryReceivedAt)
SELECT p.ProjectID, s.StaffID, v.d, j.loc, 'visit', j.note, 'approved',
       ('5a3e0000-0000-4000-8000-5' || lpad(n::text, 11, '0'))::uuid, v.d + time '11:00', v.d + time '18:00' + interval '1 day'
FROM generate_series(3, 84, 3) AS n
CROSS JOIN LATERAL (SELECT current_date - 10 - (n * 7) % 90 AS d) AS v
CROSS JOIN LATERAL (VALUES
  (0, 'Cafe and shave ice pilot',  'Point Cruz, Honiara', 'mary.kokoe@sample.srca.test', 'Job visit: a family member works shifts at the cafe.'),
  (1, 'Farming and gardens pilot', 'Tetere, Guadalcanal', 'john.toata@sample.srca.test', 'Job visit: a family member works with the poultry and gardens.'),
  (2, 'HER Project - Makira',      'Kirakira, Makira',    'john.toata@sample.srca.test', 'Job visit: a family member sews and sells reusable pads.')
) AS j(k, proj, loc, agent, note)
JOIN Project p ON p.ProjectName = j.proj AND p.ProjectDescription LIKE '%[sample]'
JOIN Staff s ON s.StaffEmail = j.agent
WHERE j.k = (n / 3) % 3
ON CONFLICT (FieldEntryClientID) DO NOTHING;

INSERT INTO FieldEntryBeneficiary (FieldEntryID, BeneficiaryID)
SELECT f.FieldEntryID, b.BeneficiaryID
FROM FieldEntry f
JOIN Beneficiary b ON b.BeneficiaryAddress LIKE 'Lot ' || right(f.FieldEntryClientID::text, 11)::int || ', %[sample]'
WHERE f.FieldEntryClientID::text LIKE '5a3e0000-0000-4000-8000-5%'
ON CONFLICT DO NOTHING;

-- Two offline edits of one synthetic visit. No coordinates or consent: even a
-- resolved version cannot appear on the public map.
CREATE TEMP TABLE new_sample_conflict ON COMMIT DROP AS
WITH inserted AS (
  INSERT INTO field_event (event_id, revision, conflicted)
  VALUES ('5a3e0000-0000-4000-8000-000000000200', 1, true)
  ON CONFLICT DO NOTHING RETURNING event_id
)
SELECT event_id FROM inserted;

INSERT INTO FieldEntry (ProjectID, StaffID, FieldEntryDate, FieldEntryLocation, FieldEntryType,
                        FieldEntryNotes, FieldEntryReviewStatus, FieldEntryClientID, event_id,
                        base_revision, submitted_conflict, FieldEntryRecordedAt)
SELECT p.ProjectID, s.StaffID, '2026-11-25', 'Sample record — Auki, Malaita', 'visit',
       v.note, 'conflict', v.client_id::uuid, c.event_id, v.base_revision, v.submitted,
       '2026-11-25 10:30+11'::timestamptz
FROM new_sample_conflict c
CROSS JOIN (VALUES
  ('5a3e0000-0000-4000-8000-000000000201', 'Sample visit: tank delivered; installation still needed.', 0, false),
  ('5a3e0000-0000-4000-8000-000000000202', 'Sample visit: tank delivered and installed; tap needs repair.', 0, true)
) AS v(client_id, note, base_revision, submitted)
CROSS JOIN LATERAL (SELECT ProjectID FROM Project WHERE ProjectName = 'WASH stations - Malaita' AND ProjectDescription LIKE '%[sample]' ORDER BY ProjectID DESC LIMIT 1) p
CROSS JOIN LATERAL (SELECT StaffID FROM Staff WHERE StaffEmail = 'peter.ramo@sample.srca.test' ORDER BY StaffID DESC LIMIT 1) s;

UPDATE field_event e SET head_entry_id = f.FieldEntryID
FROM FieldEntry f, new_sample_conflict c
WHERE e.event_id = c.event_id AND f.event_id = c.event_id
  AND f.FieldEntryClientID = '5a3e0000-0000-4000-8000-000000000201';

INSERT INTO field_event_revision (event_id, revision, fieldentryid)
SELECT e.event_id, e.revision, e.head_entry_id FROM field_event e JOIN new_sample_conflict c USING (event_id);
DROP TABLE new_sample_conflict;

-- ---------------------------------------------------------------------------
-- Donors and donations (amounts in USD)
-- ---------------------------------------------------------------------------
INSERT INTO Donor (DonorEmail, DonorFirstName, DonorLastName, DonorPhone, DonorType, DonorOrganization, DonorRole, DonorCountry, DonorTotal, DonorEmailNewsletterOptIn) VALUES
  ('derek.callister@sample.srca.test', 'Derek',   'Callister', NULL, 'individual', NULL,                          NULL,                 'United States', NULL, true),
  ('anna.whitaker@sample.srca.test',   'Anna',    'Whitaker',  NULL, 'individual', NULL,                          NULL,                 'United States', NULL, true),
  ('ben.okafor@sample.srca.test',      'Ben',     'Okafor',    NULL, 'individual', NULL,                          NULL,                 'United States', NULL, false),
  ('lisa.tanaka@sample.srca.test',     'Lisa',    'Tanaka',    NULL, 'individual', NULL,                          NULL,                 'Canada',        NULL, true),
  ('grants@sample.srca.test',          'Harold',  'Benson',    NULL, 'funder',     'Pacific Futures Foundation',  'Grants Officer',     'United States', NULL, false),
  ('giving@sample.srca.test',          'Megan',   'Cole',      NULL, 'business',   'Wasatch Builders Supply',     'Community Giving',   'United States', NULL, true),
  ('james.mitchell@sample.srca.test',  'James',   'Mitchell',  NULL, 'individual', NULL,                          NULL,                 'Australia',     NULL, false),
  ('sarah.nguyen@sample.srca.test',    'Sarah',   'Nguyen',    NULL, 'individual', NULL,                          NULL,                 'United States', NULL, true),
  ('outreach@sample.srca.test',        'Thomas',  'Reid',      NULL, 'funder',     'Kauri Trust',                 'Program Manager',    'New Zealand',   NULL, false),
  ('emily.harper@sample.srca.test',    'Emily',   'Harper',    NULL, 'individual', NULL,                          NULL,                 'United States', NULL, true);
-- A reload keeps sample rows that real records now point at (see
-- remove-sample-data.sql); drop the fresh copy so nothing is joined twice.
DELETE FROM Donor n WHERE n.DonorEmail LIKE '%@sample.srca.test'
  AND EXISTS (SELECT 1 FROM Donor o WHERE o.DonorEmail = n.DonorEmail AND o.DonorID < n.DonorID)
  AND NOT EXISTS (SELECT 1 FROM Donation d WHERE d.DonorID = n.DonorID);

INSERT INTO Donation (DonorID, DonationDate, DonationAmount, DonationNote)
SELECT d.DonorID, v.dt::date, v.amount, 'Sample data'
FROM (VALUES
  ('derek.callister@sample.srca.test', '2025-03-14', 1500.00), ('derek.callister@sample.srca.test', '2025-11-30', 1500.00),
  ('derek.callister@sample.srca.test', '2026-06-12', 3000.00),
  ('anna.whitaker@sample.srca.test',   '2025-05-02',  250.00), ('anna.whitaker@sample.srca.test',   '2025-12-24',  250.00),
  ('anna.whitaker@sample.srca.test',   '2026-05-02',  300.00), ('anna.whitaker@sample.srca.test',   '2026-11-26',  300.00),
  ('ben.okafor@sample.srca.test',      '2025-08-19',  100.00), ('ben.okafor@sample.srca.test',      '2026-08-19',  150.00),
  ('lisa.tanaka@sample.srca.test',     '2026-02-10',  500.00),
  ('grants@sample.srca.test',          '2025-07-01', 15000.00), ('grants@sample.srca.test',         '2026-07-01', 20000.00),
  ('giving@sample.srca.test',          '2025-10-15', 5000.00), ('giving@sample.srca.test',          '2026-10-15', 7500.00),
  ('james.mitchell@sample.srca.test',  '2026-03-21', 1000.00),
  ('sarah.nguyen@sample.srca.test',    '2025-12-01',  400.00), ('sarah.nguyen@sample.srca.test',    '2026-04-15',  400.00),
  ('sarah.nguyen@sample.srca.test',    '2026-09-01',  400.00),
  ('outreach@sample.srca.test',        '2026-01-20', 12000.00),
  ('emily.harper@sample.srca.test',    '2026-11-27',  750.00)
) AS v(email, dt, amount)
JOIN Donor d ON d.DonorEmail = v.email;

-- Keep each donor's running total in step with their donations.
UPDATE Donor d SET DonorTotal = t.total
FROM (SELECT DonorID, sum(DonationAmount) AS total FROM Donation WHERE DonationNote = 'Sample data' GROUP BY DonorID) t
WHERE d.DonorID = t.DonorID AND d.DonorEmail LIKE '%@sample.srca.test';

-- ---------------------------------------------------------------------------
-- Budgets (the Accountability page shows the latest year: 2026)
-- ---------------------------------------------------------------------------
INSERT INTO Budget (BudgetFiscalYear, BudgetTotalAmount) VALUES (2025, 52000.00), (2026, 85000.00);

INSERT INTO BudgetCategory (BudgetID, BudgetCategory, BudgetCategoryAmount, BudgetCategorySpend)
SELECT b.BudgetID, v.cat, v.amount, v.spent
FROM (VALUES
  (2025, 52000.00, 'Education: school fees and supplies', 21000.00, 20450.00),
  (2025, 52000.00, 'Clean water: WASH stations',          15000.00, 14800.00),
  (2025, 52000.00, 'Home repairs',                         6000.00,  5900.00),
  (2025, 52000.00, 'Food support',                         5000.00,  4950.00),
  (2025, 52000.00, 'Operations and administration',        5000.00,  4700.00),
  (2026, 85000.00, 'Education: school fees and supplies', 32000.00, 26450.00),
  (2026, 85000.00, 'Clean water: WASH stations',          24000.00, 19800.00),
  (2026, 85000.00, 'Job creation pilots',                 10000.00,  6910.00),
  (2026, 85000.00, 'Home repairs',                         9000.00,  6200.00),
  (2026, 85000.00, 'Food support',                         6000.00,  5100.00),
  (2026, 85000.00, 'Operations and administration',        4000.00,  3050.00)
) AS v(yr, total, cat, amount, spent)
JOIN Budget b ON b.BudgetFiscalYear = v.yr AND b.BudgetTotalAmount = v.total;

-- ---------------------------------------------------------------------------
-- Inquiries from the website form
-- ---------------------------------------------------------------------------
INSERT INTO Inquiry (InquiryEmail, InquiryMessage, InquiryDate, InquiryFirstName, InquiryLastName, InquiryPhone) VALUES
  ('k.alvarez@sample.srca.test',   'Our capstone class is looking for a water-quality project for spring semester.', '2026-11-03', 'Karen',  'Alvarez', NULL),
  ('m.fonoti@sample.srca.test',    'I served a mission in Honiara and would love to volunteer or mentor remotely.', '2026-11-10', 'Mosese', 'Fonoti',  NULL),
  ('d.price@sample.srca.test',     'Could you share your latest annual report before we consider a grant?',          '2026-11-17', 'Dana',   'Price',   NULL),
  ('r.holt@sample.srca.test',      'We donate building materials and could help with the home repair program.',     '2026-11-21', 'Rob',    'Holt',    NULL),
  ('c.kearns@sample.srca.test',    'How can I set up a monthly donation for school fees?',                            '2026-11-28', 'Carter', 'Kearns',  NULL),
  ('j.wong@sample.srca.test',      'Interested in partnering on the farming pilot as an agribusiness student group.', '2026-12-01', 'Jamie',  'Wong',    NULL);

-- Form details (migration 005): what each person asked about, and a couple
-- already answered so the staff inbox shows both states.
UPDATE Inquiry i SET InquiryInterest = v.interest, InquiryOrgType = v.orgtype, InquiryOrganization = v.org,
       InquiryContactConsent = true, InquiryReceivedAt = i.InquiryDate + time '09:30', InquiryStatus = v.status
FROM (VALUES
  ('k.alvarez@sample.srca.test', 'partner',   'University or school',          'Westbrook University', 'nurture'),
  ('m.fonoti@sample.srca.test',  'volunteer', 'Individual (no organization)',  NULL,                   'contacted'),
  ('d.price@sample.srca.test',   'donate',    'Foundation or grant maker',     'Price Family Fund',    'new'),
  ('r.holt@sample.srca.test',    'partner',   'Business',                      'Holt Building Supply', 'new'),
  ('c.kearns@sample.srca.test',  'donate',    'Individual (no organization)',  NULL,                   'new'),
  ('j.wong@sample.srca.test',    'partner',   'University or school',          'Agribusiness Club',    'new')
) AS v(email, interest, orgtype, org, status)
WHERE i.InquiryEmail = v.email;

-- ---------------------------------------------------------------------------
-- Success stories (image paths are the site's own photos; #sample is the tag)
-- ---------------------------------------------------------------------------
INSERT INTO BlogPost (BlogPostName, BlogPostPicturePath, BlogPostContent) VALUES
  ('Water at home for the first time', '/static/img/tank3.webp#sample',
   'For years, Esther walked twice a day to fetch water for her family of seven. In September, a local SRCA crew installed a tank, toilet, shower and sink beside her home on Kola''a Ridge. "Now the children wash before school," she says.'),
  ('Back in the classroom', '/static/img/edu.webp#sample',
   'Fourteen students at Burns Creek started Term 3 with fees paid, new uniforms and books. Their field officer visits each family every month to make sure nothing new is keeping them home.'),
  ('A cafe that pays its own way', '/static/img/jobs.webp#sample',
   'Six women from the SRCA women''s team now run a cafe at Point Cruz. In its second month it covered its own costs, and the team is already training two more staff.');

-- ---------------------------------------------------------------------------
-- Business labor days (field app > Businesses), in Solomon Islands dollars.
-- One report every two to four days since each business started; the last week's reports
-- are still waiting on Admin > Business reports, and two were rejected.
-- Tag: BusinessLaborDay.ClientID starts 5a3e0000-0000-4000-8000-2.
-- The businesses themselves are real (migration 032), not sample rows.
-- ---------------------------------------------------------------------------
INSERT INTO BusinessLaborDay (BusinessID, StaffID, WorkDate, HoursWorked, Employees, HourlyWage, Revenue,
                              ReviewStatus, ReviewedAt, ClientID, ReceivedAt)
SELECT b.BusinessID, s.StaffID, d.day,
       (v.emp + (d.n % 3)) * (6 + (d.n % 3)),
       v.emp + (d.n % 3),
       v.wage,
       round(v.rev * (1 + least(d.n, 40) / 80.0) * (0.85 + ((d.n * 37) % 30) / 100.0), 0),
       CASE WHEN d.day > current_date - 8 THEN 'pending'
            WHEN v.code = 1 AND d.n = 9 THEN 'rejected'
            WHEN v.code = 2 AND d.n = 14 THEN 'rejected'
            ELSE 'approved' END,
       CASE WHEN d.day > current_date - 8 THEN NULL ELSE d.day + time '18:00' + interval '2 days' END,
       ('5a3e0000-0000-4000-8000-2' || v.code || lpad(d.n::text, 10, '0'))::uuid,
       d.day + time '17:30'
FROM (VALUES
  (1, 'Café & shave ice shop', 'ruth.manele@sample.srca.test', date '2026-03-02', 2, 4, 10.00, 1500),
  (2, 'Farming & gardens',     'peter.ramo@sample.srca.test',  date '2026-04-06', 2, 3,  9.00,  800),
  (3, 'HER Project',           'john.toata@sample.srca.test',  date '2026-07-01', 3, 4,  9.50,  450),
  (4, 'Klin Koko',             'mary.kokoe@sample.srca.test',  date '2026-10-05', 4, 3,  9.00,  500)
) AS v(code, name, email, started, step, emp, wage, rev)
JOIN Business b ON lower(b.BusinessName) = lower(v.name)
JOIN Staff s ON s.StaffEmail = v.email
CROSS JOIN LATERAL (
  SELECT g::date AS day, (row_number() OVER (ORDER BY g))::int AS n
  FROM generate_series(greatest(v.started, current_date - 360), current_date - 1, make_interval(days => v.step)) g
) d;

-- Expenses with each day: supplies every day, transport every other day,
-- rent with the first day reported each month and utilities once mid-month.
INSERT INTO BusinessExpense (LaborDayID, ExpenseType, Amount, Note)
SELECT l.LaborDayID, e.type, e.amount, e.note
FROM BusinessLaborDay l
CROSS JOIN LATERAL (VALUES
  ('supplies',  round(l.Revenue * 0.28, 0), 'Ingredients and stock'),
  ('transport', CASE WHEN l.LaborDayID % 2 = 0 THEN 60 + (l.LaborDayID % 5) * 10 END, 'Truck to market'),
  ('rent',      CASE WHEN NOT EXISTS (SELECT 1 FROM BusinessLaborDay p WHERE p.BusinessID = l.BusinessID
                    AND date_trunc('month', p.WorkDate) = date_trunc('month', l.WorkDate) AND p.WorkDate < l.WorkDate) THEN 900 END, 'Monthly rent'),
  ('utilities', CASE WHEN extract(day FROM l.WorkDate) >= 12 AND NOT EXISTS (SELECT 1 FROM BusinessLaborDay p WHERE p.BusinessID = l.BusinessID
                    AND date_trunc('month', p.WorkDate) = date_trunc('month', l.WorkDate) AND p.WorkDate < l.WorkDate
                    AND extract(day FROM p.WorkDate) >= 12) THEN 220 END, 'Power and water')
) AS e(type, amount, note)
WHERE l.ClientID::text LIKE '5a3e0000-0000-4000-8000-2%'
  AND e.amount IS NOT NULL AND e.amount > 0;
