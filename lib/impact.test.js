const { test } = require('node:test');
const assert = require('node:assert/strict');
const { summarise, MIN_GROUP } = require('./impact');

const water = { key: 'water', label: 'Water', standard: '', codes: ['flows', 'clear'] };
// One family: first visit no water, latest visit both items yes.
const family = (unit, firstOk, latestOk) => [
  { unit, entry: 1, date: '2026-06-01', code: 'flows', answer: firstOk ? 'yes' : 'no' },
  { unit, entry: 1, date: '2026-06-01', code: 'clear', answer: 'yes' },
  { unit, entry: 2, date: '2026-10-01', code: 'flows', answer: 'yes' },
  { unit, entry: 2, date: '2026-10-01', code: 'clear', answer: latestOk ? 'yes' : 'no' },
];

test('uses each family\'s latest visit and compares it with their first', () => {
  const rows = [
    ...family('b1', false, true), ...family('b2', false, true), ...family('b3', true, true),
    ...family('b4', false, false), ...family('b5', false, true),
  ];
  const r = summarise(rows, water);
  assert.equal(r.families, 5);
  assert.equal(r.percent, 80);
  assert.deepEqual(r.trend, { families: 5, first: 20, latest: 80 });
});

test('hides figures for fewer than the minimum number of families', () => {
  const rows = [...family('b1', false, true), ...family('b2', false, true)];
  const r = summarise(rows, water);
  assert.ok(r.families < MIN_GROUP);
  assert.equal(r.percent, null);
  assert.equal(r.trend, null);
});

test('skips visits where an item was not checked', () => {
  const rows = [
    { unit: 'b1', entry: 1, date: '2026-06-01', code: 'flows', answer: 'yes' }, // "clear" missing
    { unit: 'b1', entry: 2, date: '2026-07-01', code: 'flows', answer: 'yes' },
    { unit: 'b1', entry: 2, date: '2026-07-01', code: 'clear', answer: 'yes' },
  ];
  const r = summarise(rows, water);
  assert.equal(r.families, 1);
  assert.equal(r.trend, null);
});
