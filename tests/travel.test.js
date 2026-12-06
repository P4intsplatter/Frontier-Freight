import assert from 'node:assert/strict';
import fs from 'node:fs';
import { GAME_MIN_PER_REAL_SEC, TRAVEL_SPEEDUP } from '../src/config.js';
import * as travel from '../src/travel.js';

const load = (n) => JSON.parse(fs.readFileSync(new URL(`../data/${n}.json`, import.meta.url), 'utf8'));
const data = { towns: load('towns'), wagons: load('wagons') };
travel.init(data);

const T0 = 1_000_000;
const mkState = (typeId = 'buckboard', location = 'omaha') => ({
  version: 1, seed: 1, cash: 500, level: 1, xp: 0, skills: {},
  wagons: [{ uid: 'w1', type_id: typeId, hp: 80, guards: 0, cargo: {}, location, trip: null }],
  towns: {}, contracts: { active: [], available: [] }, lastTick_ms: T0, log: [],
});

const dest = data.towns.find((t) => t.id !== 'omaha' && travel.distanceMiles('omaha', t.id) > 100);

// distance: symmetric, zero to self, positive between towns
{
  assert.equal(travel.distanceMiles('omaha', 'omaha'), 0);
  const d = travel.distanceMiles('omaha', dest.id);
  assert.ok(d > 0);
  assert.equal(d, travel.distanceMiles(dest.id, 'omaha'));
}

// progress is 0 at depart and 1 at ETA, and lands the wagon at ETA
{
  const s = mkState();
  const r = travel.startTrip(s, 'w1', dest.id, T0);
  assert.equal(r.ok, true);
  const w = s.wagons[0];
  assert.equal(w.location, null);
  assert.equal(w.trip.from, 'omaha');
  assert.equal(w.trip.to, dest.id);
  assert.equal(w.trip.depart_ms, T0);
  assert.equal(w.trip.eta_ms, r.etaMs);
  assert.ok(r.etaMs > T0);

  const p0 = travel.progress(s, 'w1', T0);
  assert.equal(p0.fraction, 0);
  assert.equal(p0.arrived, false);
  assert.ok(w.trip, 'still travelling at depart');

  const mid = travel.progress(s, 'w1', T0 + (r.etaMs - T0) / 2);
  assert.ok(mid.fraction > 0.49 && mid.fraction < 0.51);
  assert.equal(mid.arrived, false);

  const p1 = travel.progress(s, 'w1', r.etaMs);
  assert.equal(p1.fraction, 1);
  assert.equal(p1.arrived, true);
  assert.equal(w.trip, null);
  assert.equal(w.location, dest.id);
}

// startTrip error cases
{
  const s = mkState();
  assert.equal(travel.startTrip(s, 'nope', dest.id, T0).ok, false);
  assert.equal(travel.startTrip(s, 'w1', 'omaha', T0).error, 'SAME_TOWN');
  assert.equal(travel.startTrip(s, 'w1', 'atlantis', T0).error, 'INVALID_DESTINATION');
  assert.equal(travel.startTrip(s, 'w1', dest.id, T0).ok, true);
  assert.equal(travel.startTrip(s, 'w1', dest.id, T0).error, 'WAGON_ALREADY_IN_TRANSIT');
}

// speed uses the wagon's speed_mph and terrain_mult
{
  const s = mkState('buckboard');
  const def = data.wagons.find((w) => w.id === 'buckboard');
  for (const terrain of Object.keys(def.terrain_mult)) {
    const expected = Math.max(0.5, def.speed_mph * def.terrain_mult[terrain]);
    assert.ok(Math.abs(travel.speedFor(s, 'w1', terrain) - expected) < 1e-9, `speed on ${terrain}`);
  }
  // unknown terrain falls back to a multiplier of 1
  assert.ok(Math.abs(travel.speedFor(s, 'w1', 'swamp') - def.speed_mph) < 1e-9);

  // a slower terrain gives a later ETA for the same distance
  const terrains = Object.entries(def.terrain_mult).sort((a, b) => a[1] - b[1]);
  const [slow] = terrains[0];
  const [fast] = terrains[terrains.length - 1];
  assert.ok(def.terrain_mult[slow] < def.terrain_mult[fast]);
  assert.ok(travel.speedFor(s, 'w1', slow) < travel.speedFor(s, 'w1', fast));
}

// trailcraft XP speeds up travel
{
  const a = mkState();
  const b = mkState();
  b.skills.trailcraft = 500;
  assert.ok(travel.speedFor(b, 'w1', 'plains') > travel.speedFor(a, 'w1', 'plains'));
}

// animal_handling XP also speeds up travel
{
  const a = mkState();
  const b = mkState();
  b.skills.animal_handling = 500;
  assert.ok(travel.speedFor(b, 'w1', 'plains') > travel.speedFor(a, 'w1', 'plains'));
}

// trip terrain is the destination town's terrain
{
  const town = data.towns.find((t) => t.terrain === 'mountain');
  const s = mkState('buckboard', 'omaha');
  const r = travel.startTrip(s, 'w1', town.id, T0);
  const mph = travel.speedFor(mkState(), 'w1', 'mountain');
  const miles = travel.distanceMiles('omaha', town.id);
  const expectedMs = Math.max(1000, Math.round(((miles / mph) * 60 * 1000) / GAME_MIN_PER_REAL_SEC / TRAVEL_SPEEDUP));
  assert.equal(r.etaMs - T0, expectedMs);
}

console.log('travel.test.js OK');
