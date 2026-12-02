const { getDb } = require('./db');

async function loadMap() {
  try {
    const db = await getDb();
    if (!db) return { locations: [], mapUnavailable: true };
    const rows = await db('fieldentry as e')
      .join('project as p', 'p.projectid', 'e.projectid')
      .where('e.fieldentryreviewstatus', 'approved')
      .whereRaw('(e.event_id IS NULL OR EXISTS (SELECT 1 FROM field_event g WHERE g.event_id = e.event_id AND g.head_entry_id = e.fieldentryid AND g.conflicted = false))')
      .whereNotNull('e.fieldentrylatitude').whereNotNull('e.fieldentrylongitude')
      .select(db.raw('round(e.fieldentrylatitude, 1) as lat'), db.raw('round(e.fieldentrylongitude, 1) as lng'), 'p.projectname as title');
    const locations = rows.filter((row) => row.title && row.lat != null && row.lng != null
      && Number(row.lat) >= -12.5 && Number(row.lat) <= -5
      && Number(row.lng) >= 154 && Number(row.lng) <= 170)
      .map((row) => ({ lat: Number(row.lat), lng: Number(row.lng), title: row.title }));
    return { locations, mapUnavailable: false };
  } catch (err) {
    return { locations: [], mapUnavailable: true };
  }
}

module.exports = { loadMap };
