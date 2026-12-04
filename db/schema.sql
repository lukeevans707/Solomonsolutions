-- SRCA database schema (PostgreSQL 17 on Amazon RDS).
-- Converted from the team's SQLite draft (soloman.sql). Table and column
-- names are unchanged so they still match the ERD and the 402 normalization
-- steps. Differences from the SQLite version, and why:
--   * PRAGMA foreign_keys removed: PostgreSQL always enforces foreign keys.
--   * INTEGER PRIMARY KEY -> INTEGER GENERATED ALWAYS AS IDENTITY: SQLite
--     auto-numbers INTEGER PRIMARY KEY, PostgreSQL only does with IDENTITY.
--   * Dates stored as DATE, not TEXT, so they sort and filter correctly.
--   * 0/1 flags stored as BOOLEAN.
--   * Money stored as NUMERIC(12,2): exact to the cent, no floating point error.
--   * Indexes on foreign key columns: PostgreSQL doesn't create them
--     automatically, and the CRM and field screens join on these columns.
--   * Fixed the spelling of BeneficiaryMessenger and StaffMessenger.
--   * Added StaffAccount and session for Google sign-in (see the end of the file).
--   * Added the field visit columns and checklist tables (migration 003).
--   * Added AuditLog, an append-only record of sensitive actions (migration 004).
-- Unquoted names are folded to lowercase by PostgreSQL (DonorID -> donorid).
-- Knex queries should use the lowercase names.
--
-- Run as one transaction: psql -v ON_ERROR_STOP=1 -1 -f db/schema.sql

CREATE TABLE Donor (
    DonorID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    DonorEmail TEXT,
    DonorFirstName TEXT,
    DonorLastName TEXT,
    DonorPhone TEXT,
    DonorType TEXT,
    DonorOrganization TEXT,
    DonorRole TEXT,
    DonorCountry TEXT,
    DonorTotal NUMERIC(12, 2),
    DonorEmailNewsletterOptIn BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE Donation (
    DonationID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    DonorID INTEGER REFERENCES Donor(DonorID),
    DonationDate DATE,
    DonationAmount NUMERIC(12, 2),
    DonationNote TEXT
);

CREATE TABLE Inquiry (
    InquiryID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    InquiryEmail TEXT,
    InquiryMessage TEXT,
    InquiryDate DATE,
    InquiryFirstName TEXT,
    InquiryLastName TEXT,
    InquiryPhone TEXT,
    -- Added by migration 005 (Get involved form details and reply tracking).
    InquiryInterest TEXT,
    InquiryOrgType TEXT,
    InquiryOrganization TEXT,
    InquiryNewsletterOptIn BOOLEAN NOT NULL DEFAULT FALSE,
    InquiryContactConsent BOOLEAN NOT NULL DEFAULT FALSE,
    InquiryReceivedAt TIMESTAMPTZ DEFAULT now(),
    InquiryStatus TEXT NOT NULL DEFAULT 'new',
    -- Added by migration 016 (AI triage). The AI's suggestion and the staff
    -- decision are kept in separate columns; see the migration for why.
    InquiryAiStatus TEXT,
    InquiryAiAt TIMESTAMPTZ,
    InquiryAiError TEXT,
    InquiryAiType TEXT,
    InquiryAiPillar TEXT,
    InquiryAiSpam TEXT,
    InquiryAiOwner TEXT,
    InquiryAiSummary TEXT,
    InquiryType TEXT,
    InquiryPillar TEXT,
    InquiryOwner TEXT,
    InquiryIsSpam BOOLEAN,
    InquiryTriagedBy INTEGER,  -- foreign key added at the end of this file (Staff is created later)
    InquiryTriagedAt TIMESTAMPTZ,
    CONSTRAINT inquiry_status_ck CHECK (InquiryStatus IN ('new', 'contacted', 'call_scheduled', 'nurture', 'contract_signed', 'not_interested')),
    CONSTRAINT inquiry_triage_ck CHECK (
      (InquiryAiStatus IS NULL OR InquiryAiStatus IN ('pending', 'done', 'failed', 'skipped'))
      AND (InquiryAiType IS NULL OR InquiryAiType IN ('donate', 'volunteer', 'partner', 'other'))
      AND (InquiryType IS NULL OR InquiryType IN ('donate', 'volunteer', 'partner', 'other'))
      AND (InquiryAiPillar IS NULL OR InquiryAiPillar IN ('education', 'basic_needs', 'job_creation', 'none'))
      AND (InquiryPillar IS NULL OR InquiryPillar IN ('education', 'basic_needs', 'job_creation', 'none'))
      AND (InquiryAiSpam IS NULL OR InquiryAiSpam IN ('low', 'medium', 'high'))
      AND (InquiryAiOwner IS NULL OR InquiryAiOwner IN ('donor_relations', 'volunteer_coordination', 'partnerships', 'programs', 'general'))
      AND (InquiryOwner IS NULL OR InquiryOwner IN ('donor_relations', 'volunteer_coordination', 'partnerships', 'programs', 'general'))
    )
);
CREATE INDEX inquiry_status_idx ON Inquiry (InquiryStatus, InquiryDate DESC);
CREATE INDEX inquiry_aiat_idx ON Inquiry (InquiryAiAt);

CREATE TABLE Beneficiary (
    BeneficiaryID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    BeneficiaryFirstName TEXT,
    BeneficiaryLastName TEXT,
    BeneficiaryBirthdate DATE,
    BeneficiaryPhone TEXT,
    BeneficiaryMessenger TEXT,
    BeneficiaryAddress TEXT
);

CREATE TABLE Project (
    ProjectID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    FieldEntryProject TEXT,
    ProjectName TEXT,
    ProjectStartDate DATE,
    ProjectEndDate DATE,
    ProjectDescription TEXT
);

CREATE TABLE Staff (
    StaffID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    StaffEmail TEXT,
    StaffFirstName TEXT,
    StaffLastName TEXT,
    StaffMessenger TEXT,
    StaffPhone TEXT,
    StaffAddress TEXT,
    StaffRole TEXT
);

CREATE TABLE FieldEntry (
    FieldEntryID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ProjectID INTEGER REFERENCES Project(ProjectID),
    StaffID INTEGER REFERENCES Staff(StaffID),
    FieldEntryDate DATE,
    FieldEntryLocation TEXT,
    FieldEntryType TEXT,
    FieldEntryNotes TEXT,
    FieldEntryPhotoConsent BOOLEAN NOT NULL DEFAULT FALSE,
    FieldEntryPhotoConsentSignature TEXT,
    FieldEntryConsentDate DATE,
    FieldEntryIncludesChild BOOLEAN,
    FieldEntryReviewStatus TEXT,
    FieldEntryReceiptPath TEXT,
    FieldEntrySpendAmount NUMERIC(12, 2),
    -- Field visit form (migration 003). The client ID is made on the phone so
    -- an entry uploaded twice on a patchy connection is stored once.
    FieldEntryClientID UUID,
    FieldEntryLatitude NUMERIC(8, 5),
    FieldEntryLongitude NUMERIC(8, 5),
    FieldEntryStoryConsent BOOLEAN NOT NULL DEFAULT FALSE,
    FieldEntryGuardianConsent BOOLEAN NOT NULL DEFAULT FALSE,
    FieldEntryRecordedAt TIMESTAMPTZ,
    FieldEntryReceivedAt TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE FieldEntry ADD COLUMN event_id UUID;
ALTER TABLE FieldEntry ADD COLUMN base_revision INTEGER;
ALTER TABLE FieldEntry ADD COLUMN base_entry_id INTEGER REFERENCES FieldEntry(FieldEntryID);
ALTER TABLE FieldEntry ADD COLUMN submitted_conflict BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE field_event (
    event_id UUID PRIMARY KEY,
    revision INTEGER NOT NULL CHECK (revision > 0),
    head_entry_id INTEGER REFERENCES FieldEntry(FieldEntryID),
    conflicted BOOLEAN NOT NULL DEFAULT FALSE,
    duplicate_review BOOLEAN NOT NULL DEFAULT FALSE,
    duplicate_of UUID REFERENCES field_event(event_id),
    deleted_at TIMESTAMPTZ
);
ALTER TABLE FieldEntry ADD CONSTRAINT fieldentry_event_fk FOREIGN KEY (event_id) REFERENCES field_event(event_id);
CREATE INDEX fieldentry_event_idx ON FieldEntry (event_id);
CREATE INDEX fieldentry_base_entry_idx ON FieldEntry (base_entry_id);
CREATE TABLE field_event_revision (
    event_id UUID NOT NULL REFERENCES field_event(event_id),
    revision INTEGER NOT NULL CHECK (revision > 0),
    fieldentryid INTEGER NOT NULL REFERENCES FieldEntry(FieldEntryID),
    PRIMARY KEY (event_id, revision)
);
CREATE TABLE field_event_duplicate (
    duplicate_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_a UUID NOT NULL REFERENCES field_event(event_id),
    event_b UUID NOT NULL REFERENCES field_event(event_id),
    decision TEXT CHECK (decision IN ('duplicate', 'distinct')),
    CHECK (event_a < event_b),
    UNIQUE (event_a, event_b)
);
CREATE INDEX field_event_duplicate_pending_a_idx ON field_event_duplicate (event_a) WHERE decision IS NULL;
CREATE INDEX field_event_duplicate_pending_b_idx ON field_event_duplicate (event_b) WHERE decision IS NULL;
CREATE INDEX fieldentry_duplicate_match_idx ON fieldentry (fieldentrydate, fieldentrytype, lower(trim(fieldentrylocation)));
CREATE UNIQUE INDEX fieldentry_clientid_uq ON FieldEntry (FieldEntryClientID);

CREATE TABLE FieldEntryBeneficiary (
    FieldEntryID INTEGER NOT NULL REFERENCES FieldEntry(FieldEntryID),
    BeneficiaryID INTEGER NOT NULL REFERENCES Beneficiary(BeneficiaryID),
    PRIMARY KEY (FieldEntryID, BeneficiaryID)
);

CREATE TABLE Photo (
    FieldEntryID INTEGER NOT NULL REFERENCES FieldEntry(FieldEntryID),
    FieldEntryPhotosPath TEXT NOT NULL,
    PRIMARY KEY (FieldEntryID, FieldEntryPhotosPath)
);

CREATE TABLE BlogPost (
    BlogPostID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    BlogPostName TEXT,
    BlogPostPicturePath TEXT,
    BlogPostContent TEXT
);

CREATE TABLE Budget (
    BudgetID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    BudgetFiscalYear INTEGER,
    BudgetTotalAmount NUMERIC(12, 2)
);

CREATE TABLE BudgetCategory (
    BudgetID INTEGER NOT NULL REFERENCES Budget(BudgetID),
    BudgetCategory TEXT NOT NULL,
    BudgetCategoryAmount NUMERIC(12, 2),
    BudgetCategorySpend NUMERIC(12, 2),
    PRIMARY KEY (BudgetID, BudgetCategory)
);

-- Foreign key indexes (the composite primary keys above already cover
-- FieldEntryBeneficiary.FieldEntryID, Photo.FieldEntryID and BudgetCategory.BudgetID).
CREATE INDEX donation_donorid_idx ON Donation (DonorID);
CREATE INDEX fieldentry_projectid_idx ON FieldEntry (ProjectID);
CREATE INDEX fieldentry_staffid_idx ON FieldEntry (StaffID);
CREATE INDEX fieldentrybeneficiary_beneficiaryid_idx ON FieldEntryBeneficiary (BeneficiaryID);

-- ---------------------------------------------------------------------------
-- Sign-in. Staff sign in with Google; Google handles passwords and 2-step
-- verification (our MFA). An admin adds a staff member's email and access
-- role here first. On their first Google sign-in, the app matches the email
-- and stores Google's permanent account ID (GoogleSub), so a later change of
-- email at Google can't hand their access to someone else.
-- ---------------------------------------------------------------------------
CREATE TABLE StaffAccount (
    StaffID INTEGER PRIMARY KEY REFERENCES Staff(StaffID),
    LoginEmail TEXT NOT NULL,
    GoogleSub TEXT UNIQUE,
    AccessRole TEXT NOT NULL CHECK (AccessRole IN ('admin', 'editor', 'viewer', 'field')),
    IsActive BOOLEAN NOT NULL DEFAULT TRUE,      -- Retire access without deleting the record.
    LastLoginAt TIMESTAMPTZ,
    CreatedAt TIMESTAMPTZ DEFAULT now(),
    RemovedAt TIMESTAMPTZ,
    -- Added by migration 028 (password sign-in for reviewer accounts).
    PasswordHash TEXT,
    PasswordSetAt TIMESTAMPTZ,
    FailedLogins INTEGER NOT NULL DEFAULT 0,
    LockedUntil TIMESTAMPTZ,
    -- Added by migration 029 (sign-ups wait here until an admin approves them).
    PendingApproval BOOLEAN NOT NULL DEFAULT FALSE,
    -- Added by migration 030 (email confirmation for sign-ups).
    EmailConfirmedAt TIMESTAMPTZ,
    ConfirmTokenHash TEXT,
    ConfirmTokenExpiresAt TIMESTAMPTZ
);
-- Case-insensitive, so Jane@x.org and jane@x.org can't be two accounts.
CREATE UNIQUE INDEX staffaccount_loginemail_uq ON StaffAccount (lower(LoginEmail));

-- Login sessions, in the exact layout the connect-pg-simple package expects.
-- Sessions live in the database, not in server memory, so every app server
-- behind the load balancer sees the same logins. Field agents get 30-day
-- sessions so they can keep working offline.
CREATE TABLE session (
    sid VARCHAR NOT NULL PRIMARY KEY,
    sess JSON NOT NULL,
    expire TIMESTAMP(6) NOT NULL
);
CREATE INDEX session_expire_idx ON session (expire);

-- ---------------------------------------------------------------------------
-- Field visit checklists (WASH and schooling). One row per answer keeps this
-- in 3NF and lets reports group by question. The questions themselves are
-- inserted by db/migrations/003_field_visits.sql, which is safe to run on a
-- fresh database right after this file.
-- ---------------------------------------------------------------------------
CREATE TABLE ChecklistItem (
    ChecklistItemCode TEXT PRIMARY KEY,
    ChecklistName TEXT NOT NULL CHECK (ChecklistName IN ('WASH', 'Schooling', 'Family')),
    ChecklistItemPrompt TEXT NOT NULL,
    ChecklistItemSortOrder INTEGER NOT NULL
);

CREATE TABLE FieldEntryChecklistAnswer (
    FieldEntryID INTEGER NOT NULL REFERENCES FieldEntry(FieldEntryID),
    ChecklistItemCode TEXT NOT NULL REFERENCES ChecklistItem(ChecklistItemCode),
    ChecklistAnswer TEXT NOT NULL CHECK (ChecklistAnswer IN ('yes', 'no', 'na')),
    PRIMARY KEY (FieldEntryID, ChecklistItemCode)
);
CREATE INDEX fieldentrychecklistanswer_code_idx ON FieldEntryChecklistAnswer (ChecklistItemCode);

-- ---------------------------------------------------------------------------
-- Audit log of sensitive actions (migration 004 explains the design). Rows
-- can be added but never changed or deleted: the triggers refuse it.
-- ---------------------------------------------------------------------------
CREATE TABLE AuditLog (
    AuditLogID BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    AuditAt TIMESTAMPTZ NOT NULL DEFAULT now(),
    ActorStaffID INTEGER REFERENCES Staff(StaffID),
    ActorEmail TEXT,
    AuditAction TEXT NOT NULL,
    AuditOutcome TEXT NOT NULL CHECK (AuditOutcome IN ('success', 'denied', 'failed')),
    TargetType TEXT,
    TargetID TEXT,
    AuditMessage TEXT,
    IPAddress TEXT,
    UserAgent TEXT
);
CREATE INDEX auditlog_auditat_idx ON AuditLog (AuditAt DESC);
CREATE INDEX auditlog_actorstaffid_idx ON AuditLog (ActorStaffID);
CREATE INDEX auditlog_action_idx ON AuditLog (AuditAction);

CREATE OR REPLACE FUNCTION auditlog_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'AuditLog is append-only: % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER auditlog_no_change
    BEFORE UPDATE OR DELETE ON AuditLog
    FOR EACH ROW EXECUTE FUNCTION auditlog_append_only();
CREATE TRIGGER auditlog_no_truncate
    BEFORE TRUNCATE ON AuditLog
    FOR EACH STATEMENT EXECUTE FUNCTION auditlog_append_only();

-- Inquiry.InquiryTriagedBy (migration 016) points at Staff, which is created
-- after Inquiry above, so the foreign key is added here.
ALTER TABLE Inquiry ADD CONSTRAINT inquiry_triagedby_fk FOREIGN KEY (InquiryTriagedBy) REFERENCES Staff(StaffID);

-- ---------------------------------------------------------------------------
-- Reply drafts for website inquiries (migration 017 explains the design).
-- Approved replies can never be changed or deleted.
-- ---------------------------------------------------------------------------
CREATE TABLE InquiryReply (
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
CREATE INDEX inquiryreply_inquiry_idx ON InquiryReply (InquiryID, ReplyCreatedAt DESC);
CREATE UNIQUE INDEX inquiryreply_one_draft_uq ON InquiryReply (InquiryID) WHERE ReplyStatus = 'draft';
CREATE INDEX inquiryreply_aiat_idx ON InquiryReply (ReplyAiAt);

-- Protected history may be deleted only by a whole-person delete or the sample
-- cleanup, each turning its flag on for its own transaction (migration 036).
CREATE OR REPLACE FUNCTION srca_cleanup_delete() RETURNS boolean AS $$
    SELECT current_setting('srca.person_delete', true) = 'on'
        OR current_setting('srca.sample_cleanup', true) = 'on';
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION inquiryreply_protect() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        -- Migration 035: only an admin deleting the whole person (lib/people-delete.js).
        IF srca_cleanup_delete() THEN RETURN OLD; END IF;
        RAISE EXCEPTION 'Replies are never deleted';
    END IF;
    IF OLD.ReplyStatus = 'approved' THEN
        RAISE EXCEPTION 'An approved reply cannot be changed. Draft a new one instead.';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER inquiryreply_protect_trg
    BEFORE UPDATE OR DELETE ON InquiryReply
    FOR EACH ROW EXECUTE FUNCTION inquiryreply_protect();

-- Added by migration 025 (CRM notes and extra contacts for donors and inquiries).
CREATE TABLE CrmNote (
    NoteID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    DonorID INTEGER REFERENCES Donor(DonorID),
    InquiryID INTEGER REFERENCES Inquiry(InquiryID),
    NoteBody TEXT NOT NULL,
    NoteAuthorEmail TEXT,
    NoteCreatedAt TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT crmnote_one_parent_ck CHECK ((DonorID IS NOT NULL)::int + (InquiryID IS NOT NULL)::int = 1),
    CONSTRAINT crmnote_body_ck CHECK (length(btrim(NoteBody)) > 0)
);
CREATE INDEX crmnote_donor_idx ON CrmNote (DonorID, NoteCreatedAt DESC);
CREATE INDEX crmnote_inquiry_idx ON CrmNote (InquiryID, NoteCreatedAt DESC);

CREATE TABLE CrmContact (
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
CREATE INDEX crmcontact_donor_idx ON CrmContact (DonorID);
CREATE INDEX crmcontact_inquiry_idx ON CrmContact (InquiryID);

CREATE OR REPLACE FUNCTION crm_extras_append_only() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' AND srca_cleanup_delete() THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Notes and extra contacts are never edited or deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER crmnote_append_only_trg BEFORE UPDATE OR DELETE ON CrmNote
    FOR EACH ROW EXECUTE FUNCTION crm_extras_append_only();
CREATE TRIGGER crmcontact_append_only_trg BEFORE UPDATE OR DELETE ON CrmContact
    FOR EACH ROW EXECUTE FUNCTION crm_extras_append_only();

-- CRM page (migration 031): converting inquiries to donors, the inquiry
-- contact log, and removing donors from the CRM list.
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryDonorID INTEGER REFERENCES Donor(DonorID);
ALTER TABLE Inquiry ADD COLUMN IF NOT EXISTS InquiryConvertedAt TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS InquiryContactLog (
    ContactLogID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    InquiryID INTEGER NOT NULL REFERENCES Inquiry(InquiryID),
    ContactMethod TEXT NOT NULL CHECK (ContactMethod IN ('call', 'email', 'other')),
    ContactNote TEXT NOT NULL CHECK (length(ContactNote) BETWEEN 1 AND 2000),
    ContactStaffEmail TEXT,
    ContactAt TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS inquirycontactlog_inquiry_idx ON InquiryContactLog (InquiryID, ContactAt DESC);
ALTER TABLE Donor ADD COLUMN IF NOT EXISTS DonorRemovedAt TIMESTAMPTZ;

-- SRCA-owned businesses (migration 032). The first businesses are inserted by the migration.
CREATE TABLE IF NOT EXISTS Business (
    BusinessID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    BusinessName TEXT NOT NULL CHECK (length(trim(BusinessName)) BETWEEN 1 AND 120),
    BusinessDescription TEXT NOT NULL DEFAULT '' CHECK (length(BusinessDescription) <= 600),
    BusinessImageKey TEXT,
    BusinessPhotoID UUID,  -- a photo_library photo (migration 033; that table is created by migrations)
    BusinessActive BOOLEAN NOT NULL DEFAULT TRUE,
    BusinessSortOrder INTEGER NOT NULL DEFAULT 0,
    BusinessCreatedAt TIMESTAMPTZ NOT NULL DEFAULT now(),
    BusinessUpdatedAt TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS business_name_uq ON Business (lower(BusinessName));

CREATE TABLE IF NOT EXISTS BusinessLaborDay (
    LaborDayID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    BusinessID INTEGER NOT NULL REFERENCES Business(BusinessID),
    StaffID INTEGER REFERENCES Staff(StaffID),
    WorkDate DATE NOT NULL,
    HoursWorked NUMERIC(7, 2) NOT NULL CHECK (HoursWorked >= 0 AND HoursWorked <= 5000),
    Employees INTEGER NOT NULL CHECK (Employees >= 0 AND Employees <= 500),
    HourlyWage NUMERIC(10, 2) NOT NULL CHECK (HourlyWage >= 0),
    Revenue NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (Revenue >= 0),
    ReviewStatus TEXT NOT NULL DEFAULT 'pending' CHECK (ReviewStatus IN ('pending', 'approved', 'rejected')),
    ReviewedBy INTEGER REFERENCES Staff(StaffID),
    ReviewedAt TIMESTAMPTZ,
    ClientID UUID UNIQUE,  -- made on the phone, so a double tap saves once; also tags sample rows
    ReceivedAt TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS businesslaborday_business_idx ON BusinessLaborDay (BusinessID, WorkDate DESC);
CREATE INDEX IF NOT EXISTS businesslaborday_status_idx ON BusinessLaborDay (ReviewStatus, ReceivedAt DESC);

CREATE TABLE IF NOT EXISTS BusinessExpense (
    ExpenseID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    LaborDayID INTEGER NOT NULL REFERENCES BusinessLaborDay(LaborDayID),
    ExpenseType TEXT NOT NULL CHECK (ExpenseType IN ('supplies', 'rent', 'transport', 'equipment', 'utilities', 'other')),
    Amount NUMERIC(12, 2) NOT NULL CHECK (Amount > 0),
    Note TEXT CHECK (Note IS NULL OR length(Note) <= 200)
);
CREATE INDEX IF NOT EXISTS businessexpense_day_idx ON BusinessExpense (LaborDayID);

-- Partners on the home page (migration 033), managed on People > Partners.
CREATE TABLE IF NOT EXISTS Partner (
    PartnerID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    PartnerName TEXT NOT NULL CHECK (length(trim(PartnerName)) BETWEEN 1 AND 120),
    PartnerDescription TEXT NOT NULL DEFAULT '' CHECK (length(PartnerDescription) <= 200),
    PartnerWebsite TEXT CHECK (PartnerWebsite IS NULL OR (PartnerWebsite ~* '^https?://' AND length(PartnerWebsite) <= 300)),
    PartnerContactName TEXT CHECK (PartnerContactName IS NULL OR length(PartnerContactName) <= 120),
    PartnerEmail TEXT CHECK (PartnerEmail IS NULL OR length(PartnerEmail) <= 254),
    PartnerCreatedAt TIMESTAMPTZ NOT NULL DEFAULT now(),
    PartnerUpdatedAt TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS partner_name_uq ON Partner (lower(PartnerName));
