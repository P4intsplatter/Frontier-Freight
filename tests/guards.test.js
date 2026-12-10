import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mulberry32 } from '../src/config.js';
import * as status from '../src/status.js';
import * as guards from '../src/guards.js';

const load = (n) => JSON.parse(fs.readFileSync(new URL(`../data/${n}.json`, import.meta.url), 'utf8'));
const data = { towns: load('towns'), goods: load('goods'), wagons: load('wagons') };
status.init(data);
guards.init(data);

const NOW = 5_000_000;
const BOOM = 'deadwood';  // tagged boomtown
const CALM = 'yankton';   // no boomtown tag
const mk = (over = {}) => ({
  level: 3, log: [], towns: {},
  wagons: [{ uid: 'w1', type_id: 'freight_wagon', hp: 180, guards: 0, cargo: {}, cash: 1000, location: CALM, trip: null, ...over }],
});

// ---- town status
{
  assert.equal(status.townStatus(mk(), BOOM, NOW), 'boom', 'boomtown tag');
  assert.equal(status.townStatus(mk(), CALM, NOW), 'normal');
  assert.equal(status.townStatus(mk(), 'nowhere', NOW), 'normal');

  // moods drive status; single-good shocks no longer do
  const s = mk();
  s.towns[CALM] = { stock: {}, shock: { hard_tack: { mult: 1.45, until_ms: NOW + 1000 }, gold_dust: { mult: 0.7, until_ms: NOW + 1000 } } };
  assert.equal(status.townStatus(s, CALM, NOW), 'normal', 'shocks alone are not a boom or a bust');

  s.towns[CALM].mood = { kind: 'boom', until_ms: NOW + 1000 };
  assert.equal(status.townStatus(s, CALM, NOW), 'boom', 'active boom mood');
  assert.equal(status.townStatus(s, CALM, NOW + 2000), 'normal', 'expired mood');
  s.towns[CALM].mood = { kind: 'bust', until_ms: NOW + 1000 };
  assert.equal(status.townStatus(s, CALM, NOW), 'bust', 'active bust mood');

  // a boomtown is booming all the time, except while it is going bust
  s.towns[BOOM] = { stock: {}, shock: {}, mood: { kind: 'bust', until_ms: NOW + 1000 } };
  assert.equal(status.townStatus(s, BOOM, NOW), 'bust');
  assert.equal(status.townStatus(s, BOOM, NOW + 2000), 'boom', 'back to its boomtown self');
  assert.equal(status.isBoomtown(BOOM), true);
  assert.equal(status.isBoomtown(CALM), false);
}

// ---- hiring
{
  const s = mk();
  let q = guards.quote(s, 'w1');
  assert.deepEqual([q.guards, q.slots, q.cost, q.canHire], [0, 2, guards.GUARD_COST, true]);

  let r = guards.hire(s, 'w1');
  assert.deepEqual([r.ok, r.cost], [true, guards.GUARD_COST]);
  assert.equal(s.wagons[0].cash, 1000 - guards.GUARD_COST);
  assert.equal(s.wagons[0].guards, 1);
  guards.hire(s, 'w1');
  assert.equal(s.wagons[0].guards, 2);
  r = guards.hire(s, 'w1');
  assert.equal(r.error, 'FULL');
  assert.equal(s.wagons[0].guards, 2);

  const buck = mk({ type_id: 'buckboard' });
  assert.equal(guards.quote(buck, 'w1').reason, 'NO_SLOTS');
  assert.equal(guards.hire(buck, 'w1').error, 'NO_SLOTS');

  const away = mk({ location: null, trip: { from: CALM, to: BOOM } });
  assert.equal(guards.hire(away, 'w1').error, 'NOT_IN_TOWN');

  const poor = mk();
  poor.wagons[0].cash = guards.GUARD_COST - 1;
  assert.equal(guards.hire(poor, 'w1').error, 'INSUFFICIENT_CASH');
  assert.equal(poor.wagons[0].guards, 0);
  assert.equal(poor.wagons[0].cash, guards.GUARD_COST - 1);

  assert.equal(guards.hire(s, 'nope').error, 'WAGON_NOT_FOUND');
  assert.equal(guards.quote(s, 'nope'), null);
}

// ---- desertion
{
  // never outside a boom town, never without guards
  const calm = mk({ guards: 2 });
  assert.equal(guards.rollDesertion(calm, 'w1', CALM, () => 0, NOW), 0);
  assert.equal(calm.wagons[0].guards, 2);
  assert.equal(guards.rollDesertion(mk({ guards: 0 }), 'w1', BOOM, () => 0, NOW), 0);
  assert.equal(guards.rollDesertion(calm, 'nope', BOOM, () => 0, NOW), 0);

  // boom town: a low roll deserts every guard, a high roll deserts none
  const all = mk({ guards: 2 });
  assert.equal(guards.rollDesertion(all, 'w1', BOOM, () => 0, NOW), 2);
  assert.equal(all.wagons[0].guards, 0);
  assert.ok(all.log.some((l) => l.includes('deserted')));
  const none = mk({ guards: 2 });
  assert.equal(guards.rollDesertion(none, 'w1', BOOM, () => 0.999, NOW), 0);
  assert.equal(none.wagons[0].guards, 2);
  assert.equal(none.log.length, 0);

  // a town that is booming right now counts too, but a bust boomtown does not
  const strike = mk({ guards: 1 });
  strike.towns[CALM] = { stock: {}, shock: {}, mood: { kind: 'boom', until_ms: NOW + 1000 } };
  assert.equal(guards.rollDesertion(strike, 'w1', CALM, () => 0, NOW), 1);
  const busted = mk({ guards: 1 });
  busted.towns[BOOM] = { stock: {}, shock: {}, mood: { kind: 'bust', until_ms: NOW + 1000 } };
  assert.equal(guards.rollDesertion(busted, 'w1', BOOM, () => 0, NOW), 0);

  // rate is DESERT_CHANCE per guard
  const rng = mulberry32(7);
  let gone = 0, total = 0;
  for (let i = 0; i < 4000; i++) {
    const s = mk({ guards: 2 });
    gone += guards.rollDesertion(s, 'w1', BOOM, rng, NOW);
    total += 2;
  }
  const rate = gone / total;
  assert.ok(Math.abs(rate - guards.DESERT_CHANCE) < 0.03, `desertion rate ${rate}`);
}

console.log('guards.test.js OK');
