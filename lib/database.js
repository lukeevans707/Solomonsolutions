const { getDb } = require('./db');

async function mapLocations() {
  const db = await getDb();
  if (!db) return null;
  return db({ entry: 'fieldentry' })
    .leftJoin({ project: 'project' }, 'entry.projectid', 'project.projectid')
    .where('entry.fieldentryreviewstatus', 'approved')
    .whereNotNull('entry.fieldentrylatitude')
    .whereNotNull('entry.fieldentrylongitude')
    .select({
      lat: 'entry.fieldentrylatitude',
      lng: 'entry.fieldentrylongitude',
      title: 'project.projectname',
      type: 'entry.fieldentrytype',
    });
}

module.exports = { mapLocations };
