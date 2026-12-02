ALTER TABLE stories ADD COLUMN IF NOT EXISTS photoid UUID REFERENCES photo_library(id);
