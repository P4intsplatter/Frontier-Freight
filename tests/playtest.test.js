// Balance regression guard: a bot plays the real engine for a few hours and must land inside generous bounds.
// If this fails after a change to economy, awards, wagons, combat or travel, run `npm run playtest` and look at
// the curve before loosening a bound. Bounds are wide on purpose: they catch blow-ups (a $500 start turning into
// millions) and stalls, not small tuning shifts.
import assert from 'node:assert/strict';
import { loadData, initEngine, simulate, STRATEGIES } from '../tools/playtest.js';

const data = loadData();
initEngine(data);

// deterministic for a given seed
{
  const a = simulate({ data, seed: 101, hours: 1, strategy: 'trader' });
  const b = simulate({ data, seed: 101, hours: 1, strategy: 'trader' });
  assert.deepEqual(a.final, b.final);
  assert.deepEqual(a.counters, b.counters);
}

// invariants hold and the pace is sane
for (const seed of [101, 303]) {
  const r = simulate({ data, seed, hours: 4, strategy: 'trader' });
  const at = (h) => r.checkpoints.find((c) => c.h >= h);
  assert.ok(r.invariants.cashOk && r.invariants.hpOk && r.invariants.finite, `invariants, seed ${seed}`);
  assert.ok(r.counters.trips > 100, `bot actually plays, seed ${seed}`);
  assert.ok(r.counters.softlockMs < 5 * 60_000, `no soft-lock, seed ${seed}`);
  // the first two hours: slow but moving. (Upper bounds were 60k at 2 h and 300k at 4 h before the sell-price hold,
  // which roughly doubles the bot's pace; with the hold the medians are about 64k and 333k. See NEXT.md.)
  assert.ok(at(2).net > 2_000 && at(2).net < 120_000, `net after 2h ${at(2).net}, seed ${seed}`);
  assert.ok(at(2).level >= 3 && at(2).level <= 12, `level after 2h ${at(2).level}, seed ${seed}`);
  // four hours: no runaway economy, no stall
  assert.ok(r.final.net > 20_000 && r.final.net < 600_000, `net after 4h ${r.final.net}, seed ${seed}`);
  // wagon unlocks arrive at a sensible pace
  const farm = r.milestones.buy_farm_wagon, freight = r.milestones.buy_freight_wagon;
  assert.ok(farm >= 0.4 && farm <= 2.0, `farm wagon at ${farm}h, seed ${seed}`);
  assert.ok(freight >= 1.0 && freight <= 4.0, `freight wagon at ${freight}h, seed ${seed}`);
}

// every strategy runs without breaking the engine
for (const name of Object.keys(STRATEGIES)) {
  const r = simulate({ data, seed: 7, hours: 1, strategy: name });
  assert.ok(r.invariants.cashOk && r.invariants.hpOk && r.invariants.finite, `${name} invariants`);
}

console.log('playtest.test.js OK');
