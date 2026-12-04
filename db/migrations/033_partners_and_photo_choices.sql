-- Partners, business photos from the photo library, and consent for every
-- library photo. Safe to run twice.

-- Partner: an organization listed in the Partners section of the home page.
-- Managed by admins on People > Partners (routes/partners.js). The contact
-- name and email are for staff only and are never shown on the website.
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
-- SRCA's company profile acknowledges the Church as its partner.
INSERT INTO Partner (PartnerName, PartnerDescription, PartnerWebsite)
VALUES ('The Church of Jesus Christ of Latter-day Saints', 'Guidance, local leaders who identify families in need, and Church education funds.', 'https://www.churchofjesuschrist.org')
ON CONFLICT DO NOTHING;

-- A business profile's photo is now chosen from the photo library, so it is
-- shown only while that photo has consent (lib/photos.js isUsable). Older
-- uploaded images (BusinessImageKey) still show until a photo is chosen.
ALTER TABLE Business ADD COLUMN IF NOT EXISTS BusinessPhotoID UUID REFERENCES photo_library(id);

-- SRCA confirmed on 2026-12-03 that every photo in the library has consent
-- for public use, including a guardian's consent where a child is shown.
-- Archived photos stay archived. Photos from field visits still also need
-- the visit's own consent (isUsable checks it).
WITH changed AS (
    UPDATE photo_library SET
        status = 'approved',
        alt_text = CASE WHEN length(trim(alt_text)) > 0 THEN alt_text ELSE 'Photo from Solomon Rise & Care' END,
        consent_name = coalesce(nullif(trim(consent_name), ''), 'Confirmed by SRCA'),
        consent_date = coalesce(consent_date, DATE '2026-12-03'),
        includes_child = coalesce(includes_child, true),
        guardian_name = CASE WHEN coalesce(includes_child, true) THEN coalesce(nullif(trim(guardian_name), ''), 'Confirmed by SRCA') ELSE guardian_name END,
        guardian_consent_date = CASE WHEN coalesce(includes_child, true) THEN coalesce(guardian_consent_date, DATE '2026-12-03') ELSE guardian_consent_date END
    WHERE status IN ('pending', 'withdrawn')
    RETURNING id
)
INSERT INTO AuditLog (AuditAction, AuditOutcome, TargetType, TargetID, AuditMessage)
SELECT 'photo.approved', 'success', 'photo', id::text, 'Consent confirmed for every library photo (migration 033)' FROM changed;
