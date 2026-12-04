const test = require('node:test');
const assert = require('node:assert/strict');
const { countFamilies, MEASURES } = require('../lib/pillar-metrics');

const row = (unit, entry, date, code, answer) => ({ unit, entry, date, code, answer });

test('a family counts by its latest complete family check', () => {
  const rows = [
    // b1: no at first, yes later → counts
    row('b1', 1, '2026-01-01', 'school_attending', 'no'),
    row('b1', 2, '2026-03-01', 'school_attending', 'yes'),
    // b2: yes at first, no later → does not count
    row('b2', 3, '2026-01-01', 'school_attending', 'yes'),
    row('b2', 4, '2026-03-01', 'school_attending', 'no'),
    // b3: yes
    row('b3', 5, '2026-02-01', 'school_attending', 'yes'),
  ];
  assert.equal(countFamilies(rows, MEASURES.education), 2);
});

test('basic needs need water, home and food all yes on the same latest complete check', () => {
  const codes = MEASURES['basic-needs'];
  const all = (unit, entry, date, answers) => codes.map((c, i) => row(unit, entry, date, c, answers[i]));
  const rows = [
    ...all('b1', 1, '2026-01-01', ['yes', 'yes', 'yes']),
    ...all('b2', 2, '2026-01-01', ['yes', 'no', 'yes']),
    // b3's later check skipped food (not checked), so the earlier complete one counts.
    ...all('b3', 3, '2026-01-01', ['yes', 'yes', 'yes']),
    row('b3', 4, '2026-04-01', 'basic_water', 'no'),
  ];
  assert.equal(countFamilies(rows, codes), 2);
});
