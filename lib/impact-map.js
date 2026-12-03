// Data for the public impact map (Leaflet + OpenStreetMap, public/js/impact-map.js).
//
// Privacy rule: the map must never point at a family's house. So we only use
// approved field visits, and we round coordinates to 1 decimal place (about
// 11 km), which shows the area of work without identifying a home.
const { getDb } = require('./db');
const { isOutsideSolomonIslands } = require('./solomon-bounds');

// Returns { locations, mapUnavailable }. Never throws: if the database is down the
// page still loads and just says the map is unavailable.
async function loadMap() {
  try {
    const db = await getDb();
    if (!db) return { locations: [], mapUnavailable: true };
    const rows = await db('fieldentry as e')
      .join('project as p', 'p.projectid', 'e.projectid')
      .where('e.fieldentryreviewstatus', 'approved')
      //       Only the current version of an event (not an older edit or an unresolved
      //       sync conflict) counts.
      .whereRaw('(e.event_id IS NULL OR EXISTS (SELECT 1 FROM field_event g WHERE g.event_id = e.event_id AND g.head_entry_id = e.fieldentryid AND g.conflicted = false))')
      .whereNotNull('e.fieldentrylatitude').whereNotNull('e.fieldentrylongitude')
      .select(db.raw('round(e.fieldentrylatitude, 1) as lat'), db.raw('round(e.fieldentrylongitude, 1) as lng'), 'p.projectname as title');
    //     Drop anything outside the Solomon Islands (a typo or a GPS glitch) and any
    //     row with missing values, so the map never shows a pin in the ocean.
    const locations = rows.filter((row) => row.title && row.lat != null && row.lng != null
      && !isOutsideSolomonIslands(row.lat, row.lng))
      .map((row) => ({ lat: Number(row.lat), lng: Number(row.lng), title: row.title }));
    return { locations, mapUnavailable: false };
  } catch (err) {
    return { locations: [], mapUnavailable: true };
  }
}

module.exports = { loadMap };
