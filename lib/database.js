const { getDb } = require('./db');
const { typeOf } = require('../field/events');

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
      // Events from the field app have no project; show where they happened instead.
      title: db.raw("coalesce(project.projectname, entry.fieldentrylocation, 'SRCA field event')"),
      type: 'entry.fieldentrytype',
    })
    // Field app types are stored as codes (home_checkin); show their labels.
    .then((rows) => rows.map((r) => ({ ...r, type: r.type === 'visit' ? 'Field visit' : ((typeOf(r.type) || {}).label || r.type) })));
}

module.exports = { mapLocations };
