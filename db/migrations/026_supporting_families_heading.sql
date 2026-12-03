-- Replace only the previous default heading; preserve staff-edited live copy.
UPDATE sitetext
SET textvalue = 'Supporting families', updatedat = now()
WHERE textkey = 'about.heading'
  AND textvalue = 'Care built in community';
