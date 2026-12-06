import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as progression from '../src/progression.js';
import * as awards from '../src/awards.js';

const skills = JSON.parse(fs.readFileSync(new URL('../data/skills.json', import.meta.url), 'utf8'));
progression.init({ skills, wagons: [], goods: [] });

const mk = () => ({ level: 1, xp: 0, skills: { trailcraft: 0, marksmanship: 0, bargaining: 0, animal_handling: 0 } });

// arrival: trailcraft and animal_handling scale with miles
{
  const s = mk();
  awards.forArrival(s, 200);
  assert.equal(s.skills.trailcraft, 50);
  assert.equal(s.skills.animal_handling, 25);
  assert.ok(s.xp > 0);
  // zero miles still gives 1 trailcraft XP, nothing for animals
  const z = mk();
  awards.forArrival(z, 0);
  assert.equal(z.skills.trailcraft, 1);
  assert.equal(z.skills.animal_handling, 0);
}

// sale and delivery feed bargaining; nothing for $0 or negative
{
  const s = mk();
  const R = awards.RATES;
  awards.forSale(s, 1000);
  const sale = Math.floor(1000 / R.payoutPerBargainXp);
  assert.equal(s.skills.bargaining, sale);
  const tiny = Math.floor(R.payoutPerBargainXp) - 1; // a sale too small to earn a whole XP
  awards.forSale(s, tiny);
  assert.equal(s.skills.bargaining, sale, 'a tiny sale gives no XP, so single-unit taps cannot be farmed');
  for (let i = 0; i < 100; i++) awards.forSale(s, tiny);
  assert.equal(s.skills.bargaining, sale, 'a hundred tiny sales still give nothing');
  awards.forSale(s, 0);
  awards.forSale(s, -20);
  assert.equal(s.skills.bargaining, sale);
  awards.forDelivery(s, 300);
  assert.equal(s.skills.bargaining, sale + Math.max(1, Math.floor(300 / R.rewardPerBargainXp)));
}

// combat: win beats lose/flee, bonus scales with strength
{
  const w1 = mk(), w3 = mk(), lost = mk(), fled = mk();
  awards.forCombat(w1, 'won', 1);
  awards.forCombat(w3, 'won', 3);
  awards.forCombat(lost, 'lost', 3);
  awards.forCombat(fled, 'fled', 3);
  assert.equal(w1.skills.marksmanship, 20);
  assert.equal(w3.skills.marksmanship, 30);
  assert.equal(lost.skills.marksmanship, 5);
  assert.equal(fled.skills.marksmanship, 5);
}

// combatXp matches what forCombat grants
{
  assert.equal(awards.combatXp('won', 1), 20);
  assert.equal(awards.combatXp('won', 4), 35);
  assert.equal(awards.combatXp('lost', 4), 5);
  assert.equal(awards.combatXp('fled', 1), 5);
  assert.equal(awards.combatXp('paid', 3), 0, 'paying off earns no XP');
  const paid = mk();
  assert.deepEqual(awards.forCombat(paid, 'paid', 3), []);
  assert.equal(paid.skills.marksmanship, 0);
  assert.equal(awards.combatXp('won', undefined), 20);
  const s = mk();
  awards.forCombat(s, 'won', 4);
  assert.equal(s.skills.marksmanship, awards.combatXp('won', 4));
}

// level-ups are reported and state.level only goes up
{
  const s = mk();
  const seen = [];
  let last = s.level;
  for (let i = 0; i < 400; i++) {
    seen.push(...awards.forArrival(s, 200));
    assert.ok(s.level >= last);
    last = s.level;
  }
  assert.ok(s.level >= 3, 'level 3 reachable by repeated trips');
  assert.ok(seen.some((u) => u.type === 'skill' && u.id === 'trailcraft'));
  assert.ok(seen.some((u) => u.type === 'level'));
  assert.ok(awards.describe(seen).length > 0);
  assert.equal(awards.describe([]), '');
}

// bad input is ignored
{
  const s = mk();
  awards.forSale(s, 'abc');
  awards.forCombat(s, 'active', undefined);
  assert.equal(s.skills.bargaining, 0);
}

console.log('awards.test.js OK');
