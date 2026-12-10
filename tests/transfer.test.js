import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as stateMod from '../src/state.js';
import * as economy from '../src/economy.js';
import { mulberry32 } from '../src/config.js';
import * as transfer from '../src/transfer.js';

const load = (n) => JSON.parse(fs.readFileSync(new URL(`../data/${n}.json`, import.meta.url), 'utf8'));
const data = {};
for (const n of ['towns', 'goods', 'economy', 'wagons', 'events', 'contracts', 'skills', 'flavor']) data[n] = load(n);
stateMod.init(data);
economy.init(data);
const types = new Set(data.wagons.map((w) => w.id));

// a mid-game save with some history
function midGame() {
  const s = stateMod.newGame(777);
  const rng = mulberry32(5);
  let t = 1_000_000_000_000;
  economy.tick(s, t, rng);
  for (let i = 0; i < 200; i++) { t += 60000; economy.tick(s, t, rng); }
  s.wagons[0].cash = 4000; s.level = 4; s.xp = 250; s.skills.trailcraft = 410;
  s.wagons.push({ uid: 'w2', type_id: 'farm_wagon', hp: 55.5, guards: 1, cargo: { hard_tack: 40 }, cash: 321, location: 'omaha', trip: null });
  s.log.push('Delivered something');
  s.contracts.active.push({ id: 'c1', tplId: 't', title: 'Run', goodId: 'hard_tack', qty: 3, fromId: 'omaha', toId: 'denver', reward: 99, deadlineMs: t + 5000, minLevel: 1 });
  s.meta = { rev: 12, savedAt_ms: t, deviceId: 'phone' };
  return s;
}
const strip = (s) => { const c = JSON.parse(JSON.stringify(s)); delete c.towns; return c; };

// ---- round trip: compact code keeps everything except town stock
{
  const s = midGame();
  const code = await transfer.encodeSave(s);
  assert.match(code, /^FF1\.[A-Za-z0-9_-]+\.[0-9a-f]{8}$/);
  assert.ok(code.length < 4000, `compact code is ${code.length} chars`);
  const r = await transfer.decodeSave(code, { wagonTypes: types });
  assert.equal(r.ok, true);
  assert.equal(r.compact, true);
  assert.deepEqual(strip(r.state), strip(s));
  // towns come back (rebuilt from the seed) with the right shape
  assert.deepEqual(Object.keys(r.state.towns).sort(), Object.keys(stateMod.newGame(777).towns).sort());
}

// ---- round trip: full code and file keep town stock too
{
  const s = midGame();
  const full = await transfer.decodeSave(await transfer.encodeSave(s, { compact: false }));
  assert.equal(full.ok, true);
  assert.equal(full.compact, false);
  assert.deepEqual(full.state, stateMod.migrate(s));

  const file = await transfer.decodeSave(transfer.fileText(s), { wagonTypes: types });
  assert.equal(file.ok, true);
  assert.deepEqual(file.state, stateMod.migrate(s));
  assert.ok(JSON.parse(transfer.fileText(s)).format === transfer.FORMAT);

  // a bare save object (a localStorage dump) works too
  const bare = await transfer.decodeSave(JSON.stringify(s));
  assert.equal(bare.ok, true);
  assert.equal(bare.state.wagons[0].cash + bare.state.wagons[1].cash, 4321);
  assert.deepEqual(bare.state.wagons.map((w) => w.cash), [4000, 321], 'each wagon keeps its own money through a save code');
}

// ---- messy pasting: whitespace, line wraps, surrounding spaces
{
  const code = await transfer.encodeSave(midGame());
  const wrapped = '  ' + code.replace(/(.{60})/g, '$1\n') + '  \n';
  assert.equal((await transfer.decodeSave(wrapped)).ok, true);
}

// ---- rejects bad input with a readable message, never throws
{
  const code = await transfer.encodeSave(midGame());
  const cases = {
    empty: '', spaces: '   ', notText: 42, junk: 'hello world', wrongShape: '{"a":1}',
    truncated: code.slice(0, code.length - 20),
    flipped: code.slice(0, 30) + (code[30] === 'A' ? 'B' : 'A') + code.slice(31),
    brokenJson: '{"f": ', hugeNumbers: '{"wagons":[{"type_id":"buckboard"}],"cash":"abc"}',
    noWagons: JSON.stringify({ ...midGame(), wagons: [] }),
    newer: JSON.stringify({ ...midGame(), version: 99 }),
    badWagon: JSON.stringify({ ...midGame(), wagons: [{ uid: 'x', type_id: 'rocket_sled' }] }),
  };
  for (const [name, input] of Object.entries(cases)) {
    const r = await transfer.decodeSave(input, { wagonTypes: types });
    assert.equal(r.ok, false, `${name} should be rejected`);
    assert.equal(typeof r.error, 'string', name);
    assert.ok(r.error.length > 5, name);
  }
  assert.match((await transfer.decodeSave(cases.truncated)).error, /damaged|cut off/);
  assert.match((await transfer.decodeSave(cases.newer)).error, /newer version/);
  assert.equal((await transfer.decodeSave('x'.repeat(2_000_001))).ok, false);
}

// ---- hostile keys do not escape into prototypes
{
  const evil = JSON.stringify({ format: transfer.FORMAT, version: 1, state: {
    seed: 1, cash: 10, level: 1, wagons: [{ uid: 'w', type_id: 'buckboard', cargo: JSON.parse('{"__proto__":{"polluted":1}}') }],
  } });
  const r = await transfer.decodeSave(evil, { wagonTypes: types });
  assert.equal(r.ok, true);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
}

// ---- prepareImport: clamp a clock that ran ahead, leave sane saves alone
{
  const NOW = 2_000_000_000_000;
  const s = stateMod.newGame(1);
  s.lastTick_ms = NOW + 90_000;
  s.wagons[0].location = null;
  s.wagons[0].trip = { from: 'omaha', to: 'denver', depart_ms: NOW + 30_000, eta_ms: NOW + 130_000, events: [{ trigger_ms: NOW + 80_000, resolved: false }] };
  const p = transfer.prepareImport(s, NOW);
  assert.equal(p.lastTick_ms, NOW);
  assert.equal(p.wagons[0].trip.depart_ms, NOW);
  assert.equal(p.wagons[0].trip.eta_ms - p.wagons[0].trip.depart_ms, 100_000, 'trip length preserved');
  assert.equal(p.wagons[0].trip.events[0].trigger_ms, NOW + 50_000);
  assert.equal(s.lastTick_ms, NOW + 90_000, 'input is not mutated');

  const ok = stateMod.newGame(1);
  ok.lastTick_ms = NOW - 5000;
  assert.deepEqual(transfer.prepareImport(ok, NOW), ok);
}

// ---- summarize / compare
{
  const a = midGame();
  const sum = transfer.summarize(a);
  assert.deepEqual([sum.level, sum.cash, sum.wagons, sum.deviceId, sum.rev], [4, 4321, 2, 'phone', 12]);
  assert.equal(transfer.summarize(stateMod.newGame(1)).savedAt_ms, 0);

  const later = { ...a, meta: { ...a.meta, savedAt_ms: a.meta.savedAt_ms + 1000 } };
  const earlier = { ...a, meta: { ...a.meta, savedAt_ms: a.meta.savedAt_ms - 1000 } };
  assert.equal(transfer.compare(a, later), 'newer');
  assert.equal(transfer.compare(a, earlier), 'older');
  assert.equal(transfer.compare(a, a), 'same');
  assert.equal(transfer.compare(a, stateMod.newGame(1)), 'different_game');
}

// ---- state.save stamps metadata, migrate keeps it, old saves without it still load
{
  const store = {};
  globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } };
  const s = stateMod.newGame(9);
  assert.equal(s.meta, undefined, 'new games have no meta until saved');
  stateMod.save(s);
  assert.equal(s.meta, undefined, 'plain save() adds nothing');
  stateMod.save(s, { now: 1234, deviceId: 'laptop' });
  assert.deepEqual(s.meta, { rev: 1, savedAt_ms: 1234, deviceId: 'laptop' });
  stateMod.save(s, { now: 5678, deviceId: 'laptop' });
  assert.equal(s.meta.rev, 2);
  assert.deepEqual(stateMod.load().meta, { rev: 2, savedAt_ms: 5678, deviceId: 'laptop' });
  assert.equal(stateMod.migrate({ ...stateMod.newGame(1), meta: 'junk' }).meta, undefined);
  assert.equal(stateMod.migrate({ ...stateMod.newGame(1), meta: { rev: -3, savedAt_ms: 'x', deviceId: 7 } }).meta.rev, 0);
  delete globalThis.localStorage;
}

console.log('transfer.test.js OK');
