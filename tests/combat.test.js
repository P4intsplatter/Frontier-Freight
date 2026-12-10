import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mulberry32 } from '../src/config.js';
import * as progression from '../src/progression.js';
import * as repair from '../src/repair.js';
import * as combat from '../src/combat.js';

const load = (n) => JSON.parse(fs.readFileSync(new URL(`../data/${n}.json`, import.meta.url), 'utf8'));
const data = { skills: load('skills'), wagons: load('wagons'), goods: load('goods') };
progression.init(data);
repair.init(data);
combat.init(data);
const T = combat.TUNING;
const good = data.goods.find((g) => g.id === 'hard_tack');
const marks = data.skills.find((s) => s.id === 'marksmanship');
const xpFor = (lvl) => { let need = marks.xp_curve[0], t = 0; for (let i = 0; i < lvl; i++) { t += need; need = Math.round(need * marks.xp_curve[1]); } return t; };

const mk = (over = {}, skills = {}) => ({
  level: 1, skills,
  wagons: [{ uid: 'w1', type_id: 'buckboard', hp: 80, guards: 0, cargo: {}, cash: 500, location: null, trip: {}, ...over }],
});
const always = (v) => () => v;

// startCombat: crew HP, outlaw HP, pay-off price
{
  const s = mk();
  const c = combat.startCombat(s, 'w1', 2, always(0.5));
  const buck = data.wagons.find((w) => w.id === 'buckboard');
  assert.equal(c.playerHp, Math.round(T.playerHpBase + buck.durability * T.playerHpFrac));
  assert.equal(c.outlawHp, Math.round(T.outlawHpBase + 2 * T.outlawHpPerStrength));
  assert.equal(c.status, 'active');
  assert.equal(c.payoffCost, T.payoffMin, 'empty wagon pays the minimum');

  const g = combat.startCombat(mk({ type_id: 'farm_wagon', guards: 1 }), 'w1', 1, always(0.5));
  const g0 = combat.startCombat(mk({ type_id: 'farm_wagon', guards: 0 }), 'w1', 1, always(0.5));
  assert.equal(g.playerHp - g0.playerHp, T.guardHp);
  assert.equal(combat.startCombat(s, 'w1', 99, always(0.5)).outlawStrength, 10, 'strength is capped');
}

// pay-off price is 25% of cargo base value, never below the minimum
{
  const cargo = { hard_tack: 1000 };
  const value = 1000 * good.base_price;
  const w = mk({ cargo }).wagons[0];
  assert.equal(combat.payoffCost(w), Math.max(T.payoffMin, Math.round(value * 0.25)));
  assert.equal(T.payoffFrac, 0.25);
  const rich = mk({ cargo: { gold_dust: 200 } }).wagons[0];
  assert.ok(combat.payoffCost(rich) > combat.payoffCost(w), 'valuable cargo costs more to buy off');
}

// payoff action: ends the fight without a counter-attack, then resolve takes the money only
{
  const s = mk({ cargo: { gold_dust: 50 } });
  s.wagons[0].cash = 20000; // enough to cover the pay-off
  const c0 = combat.startCombat(s, 'w1', 3, always(0.5));
  const c = combat.playerAction(c0, 'payoff', always(0));
  assert.equal(c.status, 'paid');
  assert.equal(c.paid, c0.payoffCost);
  assert.equal(c.playerHp, c0.playerHp, 'no counter-attack after paying');
  const cash = s.wagons[0].cash;
  const cargo = { ...s.wagons[0].cargo };
  const res = combat.resolve(s, 'w1', c);
  assert.equal(res.paid, c0.payoffCost);
  assert.equal(res.won, false);
  assert.equal(s.wagons[0].cash, cash - c0.payoffCost);
  assert.deepEqual(s.wagons[0].cargo, cargo, 'cargo untouched');
  assert.equal(s.wagons[0].hp, 80, 'no damage');
  assert.deepEqual(res.cargoLost, {});

  // never takes more than the player has
  const poor = mk({ cargo: { gold_dust: 50 } });
  poor.wagons[0].cash = 10;
  const cp = combat.playerAction(combat.startCombat(poor, 'w1', 3, always(0.5)), 'payoff', always(0));
  assert.equal(combat.resolve(poor, 'w1', cp).paid, 10);
  assert.equal(poor.wagons[0].cash, 0);

  // a finished fight ignores further actions
  assert.equal(combat.playerAction(c, 'shoot', always(0)).status, 'paid');
}

// shooting: a sure hit wins eventually; log and ammo behave
{
  const s = mk();
  let c = combat.startCombat(s, 'w1', 1, always(0));
  c = combat.playerAction(c, 'shoot', always(0));
  assert.equal(c.ammo, 5);
  assert.ok(c.outlawHp < c.outlawMax);
  let n = 0;
  while (c.status === 'active' && n++ < 20) c = combat.playerAction(c, c.ammo > 0 ? 'shoot' : 'reload', always(0));
  assert.equal(c.status, 'won');

  let d = combat.startCombat(s, 'w1', 1, always(0.5));
  d = { ...d, ammo: 0 };
  const before = d.outlawHp;
  assert.equal(combat.playerAction(d, 'shoot', always(0)).outlawHp, before, 'empty gun does no damage');
  assert.equal(combat.playerAction(d, 'reload', always(0.99)).ammo, 6);
}

// guards fire every round, even when you only reload
{
  const s = mk({ type_id: 'farm_wagon', guards: 2 });
  let c = combat.startCombat(s, 'w1', 2, always(0));
  c = combat.playerAction({ ...c, ammo: 0 }, 'reload', always(0));
  assert.ok(c.outlawHp < c.outlawMax, 'guards shot the outlaws');
  assert.ok(c.log.some((l) => l.includes('guard')));
}

// fleeing: succeeds on a low roll, fails (and takes a hit) on a high roll, and animal_handling helps
{
  const s = mk();
  const c0 = combat.startCombat(s, 'w1', 2, always(0.5));
  const ok = combat.playerAction(c0, 'flee', always(0));
  assert.equal(ok.status, 'fled');
  const bad = combat.playerAction(c0, 'flee', always(0.999));
  assert.equal(bad.status === 'active' || bad.status === 'lost', true);
  assert.ok(bad.log.some((l) => l.includes('cut you off')));

  const rate = (skills) => {
    const rng = mulberry32(42);
    let fled = 0;
    for (let i = 0; i < 3000; i++) {
      const c = combat.startCombat(mk({}, skills), 'w1', 5, rng);
      if (combat.playerAction(c, 'flee', rng).status === 'fled') fled++;
    }
    return fled / 3000;
  };
  const base = rate({});
  assert.ok(base > 0.4 && base < 0.8, `flee rate ${base}`);
  assert.ok(rate({ animal_handling: 2000 }) > base + 0.05, 'animal_handling raises flee chance');
}

// resolve: won, lost, fled
{
  const w = mk({ cargo: { hard_tack: 100, gold_dust: 10 } });
  const won = combat.playerAction(combat.startCombat(w, 'w1', 2, always(0)), 'shoot', always(0));
  let c = won;
  while (c.status === 'active') c = combat.playerAction(c, c.ammo > 0 ? 'shoot' : 'reload', always(0));
  const cash = w.wagons[0].cash;
  const r = combat.resolve(w, 'w1', c);
  assert.equal(r.won, true);
  assert.ok(r.lootCash > 0 && w.wagons[0].cash === cash + r.lootCash);
  assert.ok(r.damage > 0 && w.wagons[0].hp === 80 - r.damage);
  assert.equal(w.wagons[0].cargo.hard_tack, 100, 'winning keeps the cargo');

  const l = mk({ cargo: { hard_tack: 100 } });
  const lost = { ...combat.startCombat(l, 'w1', 3, always(0.5)), status: 'lost' };
  const rl = combat.resolve(l, 'w1', lost);
  assert.equal(rl.won, false);
  assert.ok(rl.cargoLost.hard_tack >= 35 && l.wagons[0].cargo.hard_tack === 100 - rl.cargoLost.hard_tack);
  assert.ok(rl.damage >= 18);

  const f = mk({ cargo: { hard_tack: 100 } });
  const fled = { ...combat.startCombat(f, 'w1', 3, always(0.5)), status: 'fled' };
  const rf = combat.resolve(f, 'w1', fled);
  assert.ok(rf.cargoLost.hard_tack < rl.cargoLost.hard_tack, 'fleeing costs less cargo than losing');
  assert.ok(rf.damage < rl.damage, 'fleeing costs less damage than losing');

  // hp never goes below 0 or above durability
  const tiny = mk({ hp: 3, cargo: {} });
  combat.resolve(tiny, 'w1', { ...combat.startCombat(tiny, 'w1', 5, always(0.5)), status: 'lost' });
  assert.equal(tiny.wagons[0].hp, 0);
}

// balance regression: seeded, so the numbers are stable. New players can win small fights, big ones are deadly.
{
  const winRate = (type, guards, markLevel, strength, n = 600) => {
    const rng = mulberry32(1000 + strength * 7 + guards);
    let wins = 0;
    for (let i = 0; i < n; i++) {
      const s = mk({ type_id: type, guards }, { marksmanship: xpFor(markLevel) });
      let c = combat.startCombat(s, 'w1', strength, rng), k = 0;
      while (c.status === 'active' && k++ < 100) c = combat.playerAction(c, c.ammo > 0 ? 'shoot' : 'reload', rng);
      if (c.status === 'won') wins++;
    }
    return wins / n;
  };
  const s1 = winRate('buckboard', 0, 0, 1), s2 = winRate('buckboard', 0, 0, 2), s3 = winRate('buckboard', 0, 0, 3), s4 = winRate('buckboard', 0, 0, 4);
  assert.ok(s1 >= 0.85, `new player vs strength 1: ${s1}`);
  assert.ok(s2 >= 0.55 && s2 <= 0.85, `new player vs strength 2: ${s2}`);
  assert.ok(s3 >= 0.15 && s3 <= 0.5, `new player vs strength 3: ${s3}`);
  assert.ok(s4 <= 0.2, `new player vs strength 4: ${s4}`);
  assert.ok(winRate('buckboard', 0, 3, 3) > s3 + 0.3, 'marksmanship matters');
  assert.ok(winRate('farm_wagon', 1, 2, 4) > winRate('farm_wagon', 0, 2, 4) + 0.1, 'a guard matters');
}

console.log('combat.test.js OK');
