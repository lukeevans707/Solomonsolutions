const test = require('node:test');
const assert = require('node:assert/strict');

test('map returns only rounded approved head locations and fails closed', async (t) => {
  const dbModule = require('../lib/db');
  let fail = false;
  const calls = [];
  const query = {
    join(...args) { calls.push(['join', ...args]); return this; },
    where(...args) { calls.push(['where', ...args]); return this; },
    whereRaw(...args) { calls.push(['whereRaw', ...args]); return this; },
    whereNotNull(...args) { calls.push(['whereNotNull', ...args]); return this; },
    async select(...args) {
      calls.push(['select', ...args]);
      if (fail) throw new Error('database failed');
      return [
        { lat: '-9.4', lng: '160.0', title: 'Water', fieldentrylocation: 'Private', fieldentrynotes: 'Private' },
        { lat: '0', lng: '160', title: 'Outside' },
        { lat: '-9', lng: '171', title: 'Outside' },
      ];
    },
  };
  const db = () => query;
  db.raw = (sql) => sql;
  t.mock.method(dbModule, 'getDb', () => db);
  const { loadMap } = require('../lib/impact-map');
  assert.deepEqual(await loadMap(), { locations: [{ lat: -9.4, lng: 160, title: 'Water' }], mapUnavailable: false, asOf: null });
  assert.ok(calls.some((call) => call[0] === 'where' && call[1] === 'e.fieldentryreviewstatus' && call[2] === 'approved'));
  assert.ok(calls.some((call) => call[0] === 'whereRaw' && call[1].includes('e.event_id IS NULL') && call[1].includes('g.head_entry_id = e.fieldentryid') && call[1].includes('g.conflicted = false')));
  assert.ok(calls.some((call) => call[0] === 'select' && call.includes('round(e.fieldentrylatitude, 1) as lat') && call.includes('round(e.fieldentrylongitude, 1) as lng')));
  fail = true;
  assert.deepEqual(await loadMap(), { locations: [], mapUnavailable: true });
});
