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
  awards.forSale(s, 1000);
  assert.equal(s.skills.bargaining, 50);
  awards.forSale(s, 5);
  assert.equal(s.skills.bargaining, 51, 'tiny sale still gives 1');
  awards.forSale(s, 0);
  awards.forSale(s, -20);
  assert.equal(s.skills.bargaining, 51);
  awards.forDelivery(s, 300);
  assert.equal(s.skills.bargaining, 81);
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
