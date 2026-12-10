import assert from 'node:assert/strict';
import fs from 'node:fs';
import { GAME_MIN_PER_REAL_SEC } from '../src/config.js';
import * as repair from '../src/repair.js';
import * as travel from '../src/travel.js';

const load = (n) => JSON.parse(fs.readFileSync(new URL(`../data/${n}.json`, import.meta.url), 'utf8'));
const data = { towns: load('towns'), goods: load('goods'), wagons: load('wagons') };
repair.init(data);
travel.init(data);

const T0 = 1_000_000;
const buck = data.wagons.find((w) => w.id === 'buckboard');
const good = data.goods[0];
const mk = (hp, cargo = {}, over = {}) => ({
  level: 1, skills: {},
  wagons: [{ uid: 'w1', type_id: 'buckboard', hp, guards: 0, cargo, cash: 1000, location: 'omaha', trip: null, ...over }],
});

// maxHp / canTravel threshold
{
  const w = mk(80).wagons[0];
  assert.equal(repair.maxHp(w), buck.durability);
  assert.equal(repair.canTravel({ ...w, hp: buck.durability * 0.25 }), true);
  assert.equal(repair.canTravel({ ...w, hp: buck.durability * 0.25 - 1 }), false);
  assert.equal(repair.canTravel({ ...w, hp: 0 }), false);
}

// travel refuses a wagon that is too damaged
{
  const s = mk(5);
  const dest = data.towns.find((t) => t.id !== 'omaha');
  assert.equal(travel.startTrip(s, 'w1', dest.id, T0).error, 'WAGON_TOO_DAMAGED');
  assert.equal(s.wagons[0].trip, null);
  s.wagons[0].hp = buck.durability;
  assert.equal(travel.startTrip(s, 'w1', dest.id, T0).ok, true);
}

// repair cost: (10% of cargo base value, min $20) scaled by the fraction of HP missing
{
  const qty = 1000;
  const value = qty * good.base_price;
  const full = Math.max(repair.REPAIR_MIN_COST, value * 0.1);
  const w = mk(0, { [good.id]: qty }).wagons[0];
  assert.equal(repair.cargoValue(w), value);
  assert.equal(repair.repairCost(w), Math.round(full), 'wrecked wagon pays the full price');

  // scales with missing HP
  const half = mk(buck.durability / 2, { [good.id]: qty }).wagons[0];
  assert.equal(repair.repairCost(half), Math.round(full / 2));
  const dent = mk(buck.durability - 4, { [good.id]: qty }).wagons[0];
  assert.equal(repair.repairCost(dent), Math.max(1, Math.round((full * 4) / buck.durability)));
  assert.ok(repair.repairCost(dent) < repair.repairCost(half) && repair.repairCost(half) < repair.repairCost(w));

  // empty wagon: floor price, scaled by damage; never free while damaged
  assert.equal(repair.repairCost(mk(0).wagons[0]), repair.REPAIR_MIN_COST);
  assert.equal(repair.repairCost(mk(buck.durability / 2).wagons[0]), repair.REPAIR_MIN_COST / 2);
  assert.equal(repair.repairCost(mk(buck.durability - 0.01).wagons[0]), 1);
  assert.equal(repair.repairCost(mk(buck.durability).wagons[0]), 0);

  // more valuable cargo costs more to repair at the same damage
  const rich = mk(0, { [good.id]: qty * 50 }).wagons[0];
  assert.ok(repair.repairCost(rich) > repair.repairCost(w));
}

// repair(): success, and every failure leaves state untouched
{
  const s = mk(10, { [good.id]: 1000 });
  const cost = repair.repairCost(s.wagons[0]);
  const r = repair.repair(s, 'w1');
  assert.deepEqual([r.ok, r.cost], [true, cost]);
  assert.equal(s.wagons[0].cash, 1000 - cost);
  assert.equal(s.wagons[0].hp, buck.durability);
  assert.equal(repair.repair(s, 'w1').error, 'ALREADY_FULL');
  assert.equal(repair.repair(s, 'nope').error, 'WAGON_NOT_FOUND');

  const poor = mk(10, { [good.id]: 1000 });
  poor.wagons[0].cash = 0;
  assert.equal(repair.repair(poor, 'w1').error, 'INSUFFICIENT_CASH');
  assert.equal(poor.wagons[0].hp, 10);

  const away = mk(10, {}, { location: null, trip: { from: 'omaha', to: 'denver', depart_ms: T0, eta_ms: T0 + 1000, events: [] } });
  assert.equal(repair.repair(away, 'w1').error, 'NOT_IN_TOWN');
}

// free heal: only in town, exact rate, capped at max, no-op without a valid previous time
{
  const s = mk(10);
  const oneDayMs = (1440 * 1000) / GAME_MIN_PER_REAL_SEC; // one game-day in real ms
  repair.heal(s, T0, T0 + oneDayMs);
  assert.ok(Math.abs(s.wagons[0].hp - (10 + buck.durability * repair.HEAL_FRAC_PER_GAME_DAY)) < 1e-6);

  repair.heal(s, T0, T0 + oneDayMs * 100);
  assert.equal(s.wagons[0].hp, buck.durability, 'capped at max');

  const trav = mk(10, {}, { location: null, trip: { from: 'omaha', to: 'denver', depart_ms: T0, eta_ms: T0 + 1000, events: [] } });
  repair.heal(trav, T0, T0 + oneDayMs);
  assert.equal(trav.wagons[0].hp, 10, 'no healing on the road');

  const fresh = mk(10);
  repair.heal(fresh, 0, T0);
  repair.heal(fresh, T0, T0);
  repair.heal(fresh, T0, T0 - 5);
  assert.equal(fresh.wagons[0].hp, 10);

  // a wrecked wagon heals back to travel range in a bounded time
  const wreck = mk(0);
  repair.heal(wreck, T0, T0 + oneDayMs * (repair.MIN_TRAVEL_FRAC / repair.HEAL_FRAC_PER_GAME_DAY));
  assert.equal(repair.canTravel(wreck.wagons[0]), true);
}

// quote() summarises one wagon
{
  const s = mk(20, { [good.id]: 10 });
  const q = repair.quote(s, 'w1');
  assert.equal(q.hp, 20);
  assert.equal(q.max, buck.durability);
  assert.equal(q.full, false);
  assert.equal(q.inTown, true);
  assert.equal(q.canTravel, 20 >= buck.durability * 0.25);
  assert.equal(q.cost, repair.repairCost(s.wagons[0]));
  assert.ok(q.healsPerMin > 0);
  assert.equal(repair.quote(s, 'nope'), null);
}

console.log('repair.test.js OK');
