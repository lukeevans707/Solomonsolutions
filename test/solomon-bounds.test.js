'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isOutsideSolomonIslands } = require('../lib/solomon-bounds');

test('points in the Solomon Islands are not flagged', () => {
  assert.equal(isOutsideSolomonIslands(-9.43, 159.95), false); // Honiara
  assert.equal(isOutsideSolomonIslands('-8.10', '159.00'), false); // strings from the database
  assert.equal(isOutsideSolomonIslands(-10.7, 165.8), false); // Temotu side
});

test('points elsewhere are flagged', () => {
  assert.equal(isOutsideSolomonIslands(40.76, -111.89), true); // Utah
  assert.equal(isOutsideSolomonIslands(9.43, 159.95), true); // missing minus sign
  assert.equal(isOutsideSolomonIslands(159.95, -9.43), true); // swapped
  assert.equal(isOutsideSolomonIslands(-9.43, 189), true);
});

test('missing or unreadable coordinates are not "outside"', () => {
  assert.equal(isOutsideSolomonIslands(null, null), false);
  assert.equal(isOutsideSolomonIslands(-9.4, undefined), false);
  assert.equal(isOutsideSolomonIslands('', ''), false);
  assert.equal(isOutsideSolomonIslands('abc', '159'), false);
});
