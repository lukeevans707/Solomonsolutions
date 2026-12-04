-- Stories get an order, like businesses (Site Editor > Stories: drag to
-- reorder, or move a story between "Shown on the website" and "Not shown").
-- Existing stories keep today's order: newest first. Safe to run twice.
ALTER TABLE stories ADD COLUMN IF NOT EXISTS sortorder INTEGER;
UPDATE stories s SET sortorder = o.n
  FROM (SELECT storyid, row_number() OVER (ORDER BY updatedat DESC, storyid DESC) AS n FROM stories) o
 WHERE s.storyid = o.storyid AND s.sortorder IS NULL;
