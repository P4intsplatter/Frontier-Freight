import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as seen from '../src/seen.js';
import * as economy from '../src/economy.js';
import * as stateMod from '../src/state.js';
import { prepareImport } from '../src/transfer.js';

const load = (n) => JSON.parse(fs.readFileSync(new URL(`../data/${n}.json`, import.meta.url), 'utf8'));
const data = { towns: load('towns'), goods: load('goods'), wagons: load('wagons'), economy: load('economy'), skills: load('skills') };
stateMod.init(data); economy.init(data);
const goodIds = data.goods.map((g) => g.id);
const s = stateMod.newGame(7);
const pf = (t, g, side) => economy.getPrice(s, t, g, side);

// new games start with an empty record; nothing is known until a wagon is somewhere
assert.deepEqual(s.seen, {});
assert.equal(seen.get(s, 'omaha'), null);
assert.equal(seen.ageMs(s, 'omaha', 5000), null);

// a wagon in Omaha snapshots Omaha only
seen.observeWagonTowns(s, 1000, goodIds, pf);
assert.deepEqual(Object.keys(s.seen), ['omaha']);
const e = seen.get(s, 'omaha');
assert.equal(e.at_ms, 1000);
assert.equal(Object.keys(e.g).length, goodIds.length);
const g0 = goodIds[0];
assert.equal(e.g[g0][0], economy.getPrice(s, 'omaha', g0, 'buy'));
assert.equal(e.g[g0][1], economy.getPrice(s, 'omaha', g0, 'sell'));
assert.equal(seen.ageMs(s, 'omaha', 4500), 3500);

// prices drift but the record is frozen once the wagon leaves
const before = JSON.stringify(seen.get(s, 'omaha'));
s.towns.omaha.stock[g0] = (s.towns.omaha.stock[g0] || 0) + 500;
s.wagons[0].location = null;
s.wagons[0].trip = { from: 'omaha', to: 'yankton', depart_ms: 1000, eta_ms: 9000, events: [] };
seen.observeWagonTowns(s, 5000, goodIds, pf);
assert.equal(JSON.stringify(seen.get(s, 'omaha')), before, 'no refresh while in transit');
assert.equal(seen.get(s, 'yankton'), null, 'destination not seen until arrival');

// saves keep it; malformed entries are dropped
const m = stateMod.migrate(JSON.parse(JSON.stringify(s)));
assert.deepEqual(m.seen.omaha, s.seen.omaha);
const bad = JSON.parse(JSON.stringify(s)); bad.seen.junk = { at_ms: 'x', g: 5 }; bad.seen.omaha.g[g0] = [1, 2];
const m2 = stateMod.migrate(bad);
assert.equal(m2.seen.junk, undefined);
assert.equal(m2.seen.omaha.g[g0], undefined);
assert.ok(m2.seen.omaha.g[goodIds[1]]);
assert.deepEqual(stateMod.migrate({ ...s, seen: undefined }).seen, {}, 'old saves load with an empty record');

// importing a save from a device with a fast clock cannot leave timestamps in the future
const future = JSON.parse(JSON.stringify(s)); future.seen.omaha.at_ms = 99999;
assert.equal(prepareImport(future, 2000).seen.omaha.at_ms, 2000);

console.log('seen.test.js OK');

// v1.7: status and per-good flags are recorded; v1.6 three-item entries still load
const s2 = stateMod.newGame(9);
seen.snapshot(s2, 'omaha', 500, goodIds, (t, g, side) => economy.getPrice(s2, t, g, side),
  { status: () => 'boom', flag: (t, g) => (g === goodIds[0] ? 2 : 0) });
assert.equal(s2.seen.omaha.st, 'boom');
assert.equal(s2.seen.omaha.g[goodIds[0]].length, 4);
assert.equal(s2.seen.omaha.g[goodIds[0]][3], 2);
assert.equal(s2.seen.omaha.g[goodIds[1]][3], 0);
const old = { at_ms: 5, g: { [goodIds[0]]: [4, 3, 9] } };
const clean = seen.sanitize({ omaha: old, x: { at_ms: 1, st: 'weird', g: { [goodIds[0]]: [1, 2, 3, 7] } } });
assert.deepEqual(clean.omaha.g[goodIds[0]], [4, 3, 9, 0]);
assert.equal(clean.omaha.st, 'normal');
assert.equal(clean.x.st, 'normal');
assert.equal(clean.x.g[goodIds[0]][3], 0, 'unknown flag values become 0');
console.log('seen v1.7 OK');

// whole units only: a stock of 0.6 is not for sale, so it must not be recorded as 1
{
  const s3 = stateMod.newGame(11);
  s3.towns.omaha.stock[goodIds[0]] = 0.6;
  s3.towns.omaha.stock[goodIds[1]] = 2.9;
  seen.snapshot(s3, 'omaha', 1, goodIds, (t, g, side) => economy.getPrice(s3, t, g, side));
  assert.equal(seen.get(s3, 'omaha').g[goodIds[0]][2], 0);
  assert.equal(seen.get(s3, 'omaha').g[goodIds[1]][2], 2);
}
console.log('seen units OK');
