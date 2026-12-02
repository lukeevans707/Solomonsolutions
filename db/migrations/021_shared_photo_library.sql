ALTER TABLE photo_library ADD COLUMN IF NOT EXISTS object_etag TEXT;
ALTER TABLE siteimage ADD COLUMN IF NOT EXISTS photoid UUID REFERENCES photo_library(id);
ALTER TABLE siteimage ALTER COLUMN objectkey DROP NOT NULL;

-- Keep the reviewed object version and all existing consent, including withdrawals.
UPDATE photo_library p SET status = 'withdrawn'
FROM siteimageasset a WHERE a.objectkey = p.object_key AND a.withdrawn;
UPDATE photo_library p SET object_etag = a.objectetag
FROM siteimageasset a WHERE a.objectkey = p.object_key AND p.object_etag IS NULL;

INSERT INTO photo_library (id, object_key, object_etag, alt_text, status, consent_name, consent_date, includes_child, guardian_name, guardian_consent_date)
SELECT gen_random_uuid(), a.objectkey, a.objectetag, a.alttext,
       CASE WHEN a.withdrawn OR trim(a.alttext) = '' OR trim(a.consentby) = '' OR (a.includeschild AND (coalesce(trim(a.guardianby), '') = '' OR a.guardiandate IS NULL)) THEN 'withdrawn' ELSE 'approved' END,
       a.consentby, a.consentdate, a.includeschild, a.guardianby, a.guardiandate
FROM siteimageasset a
WHERE NOT EXISTS (SELECT 1 FROM photo_library p WHERE p.object_key = a.objectkey);

UPDATE photo_library p SET field_entry_id = source.fieldentryid
FROM (SELECT DISTINCT ON (fieldentryphotospath) fieldentryphotospath, fieldentryid
      FROM photo ORDER BY fieldentryphotospath, fieldentryid) source
WHERE p.object_key = source.fieldentryphotospath AND p.field_entry_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM photo_library existing WHERE existing.object_key = p.object_key AND existing.field_entry_id = source.fieldentryid);

UPDATE siteimage s SET photoid = p.id
FROM photo_library p
WHERE p.object_key = s.objectkey AND s.photoid IS NULL
  AND p.id = (SELECT p2.id FROM photo_library p2 WHERE p2.object_key = s.objectkey ORDER BY p2.created_at, p2.id LIMIT 1);
