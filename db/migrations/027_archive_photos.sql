ALTER TABLE photo_library DROP CONSTRAINT IF EXISTS photo_library_status_check;
ALTER TABLE photo_library ADD CONSTRAINT photo_library_status_check
    CHECK (status IN ('pending', 'approved', 'withdrawn', 'archived'));
