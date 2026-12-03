'use strict';

// Rough bounding box around the Solomon Islands. It is a rectangle, not the
// real border, so it can't catch a point just across the water (for example
// Bougainville), but it does catch the usual causes: a swapped or mistyped
// number, a missing minus sign, or a GPS fix that landed in another country.
const BOUNDS = { south: -12.5, north: -5, west: 154, east: 170 };

/**
 * True only when both coordinates are present and fall outside the box.
 * Missing coordinates return false: "not recorded" is a different thing from
 * "outside", and the review pages already say "Not recorded" for it.
 */
function isOutsideSolomonIslands(lat, lng) {
  if (lat == null || lng == null || lat === '' || lng === '') return false;
  const y = Number(lat);
  const x = Number(lng);
  if (!Number.isFinite(y) || !Number.isFinite(x)) return false;
  return y < BOUNDS.south || y > BOUNDS.north || x < BOUNDS.west || x > BOUNDS.east;
}

module.exports = { BOUNDS, isOutsideSolomonIslands };
