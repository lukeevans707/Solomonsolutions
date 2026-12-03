-- SRCA-owned businesses (job creation pillar). Safe to run twice.
--
-- Business: a profile managed on Site Editor > Businesses and shown under the
--   job creation pillar on the public site and in the field app.
-- BusinessLaborDay: one working day reported from the field app (hours,
--   employees, hourly wage, revenue). Each waits for an admin on
--   Admin > Business reports; only approved days count on public profiles.
-- BusinessExpense: itemized expenses entered with a labor day.
-- Nothing here is ever hard-deleted: rejected days keep status 'rejected'
-- and a retired business is hidden with BusinessActive = false.
CREATE TABLE IF NOT EXISTS Business (
    BusinessID INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    BusinessName TEXT NOT NULL CHECK (length(trim(BusinessName)) BETWEEN 1 AND 120),
    BusinessDescription TEXT NOT NULL DEFAULT '' CHECK (length(BusinessDescription) <= 600),
    BusinessImageKey TEXT,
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

-- SRCA's first businesses: the pilots from the November 2026 plan.
INSERT INTO Business (BusinessName, BusinessDescription, BusinessSortOrder) VALUES
  ('Café & shave ice shop', 'A café and shave ice shop run by the SRCA women''s team, outside the hotels near Pematina Plaza and the port.', 1),
  ('Farming & gardens', 'Chickens, pigs and crops raised to sell in local markets, where demand for poultry is high.', 2),
  ('HER Project', 'With World Vision: women make and sell reusable sanitary pads, alongside menstrual health education for girls in Makira Province.', 3)
ON CONFLICT DO NOTHING;
