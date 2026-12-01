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
    InquiryPhone TEXT
);

CREATE TABLE Beneficiary (
    BeneficiaryID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    BeneficiaryFirstName TEXT,
    BeneficiaryLastName TEXT,
    BeneficiaryBirthdate DATE,
    BeneficiaryPhone TEXT,
    BeneficiaryMessanger TEXT,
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
    StaffMessanger TEXT,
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
    FieldEntryReviewStatus TEXT,
    FieldEntryReceiptPath TEXT,
    FieldEntrySpendAmount NUMERIC(12, 2)
);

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
