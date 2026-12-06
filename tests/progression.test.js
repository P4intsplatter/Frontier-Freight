// progression.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  init,
  addXp,
  unlocked,
  skillLevelFromXp,
  skillProgress,
  skillBonus,
  playerProgress,
} from "../src/progression.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, "../data");

function loadJson(name) {
  const p = path.join(dataDir, name);
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

const skills = loadJson("skills.json");
const wagons = loadJson("wagons.json");
const goods = loadJson("goods.json");

init({ skills, wagons, goods });

function makeState(overrides = {}) {
  return {
    version: 1,
    seed: 1,
    cash: 500,
    level: 1,
    xp: 0,
    skills: {
      trailcraft: 0,
      marksmanship: 0,
      bargaining: 0,
      animal_handling: 0,
    },
    wagons: [],
    towns: {},
    contracts: { active: [], available: [] },
    lastTick_ms: 0,
    log: [],
    ...overrides,
  };
}

// --- skillLevelFromXp ---
{
  assert.equal(skillLevelFromXp("trailcraft", 0), 0);
  assert.ok(skillLevelFromXp("trailcraft", 80) >= 1);
  const high = skillLevelFromXp("marksmanship", 5000);
  assert.ok(high >= 5 && high <= 10);
}

// --- addXp basic ---
{
  const state = makeState();
  const res = addXp(state, "marksmanship", 100);
  assert.equal(state.skills.marksmanship, 100);
  assert.equal(typeof res.leveledUp, "boolean");
  assert.ok(res.newLevel >= res.oldLevel);
}

// addXp levels up when threshold crossed
{
  const state = makeState({ skills: { marksmanship: 0, trailcraft: 0, bargaining: 0, animal_handling: 0 } });
  const before = skillLevelFromXp("marksmanship", 0);
  // dump enough XP to guarantee at least one level
  let res = { leveledUp: false };
  for (let i = 0; i < 5; i++) {
    res = addXp(state, "marksmanship", 120);
  }
  assert.ok(state.skills.marksmanship > 0);
  assert.ok(res.newLevel > before || res.leveledUp === true);
}

// addXp ignores unknown / empty skillId gracefully
{
  const state = makeState();
  const res = addXp(state, "", 50);
  assert.equal(res.leveledUp, false);
  const res2 = addXp(state, null, 50);
  assert.equal(res2.leveledUp, false);
}

// addXp mutates only the named skill
{
  const state = makeState();
  addXp(state, "bargaining", 40);
  assert.equal(state.skills.bargaining, 40);
  assert.equal(state.skills.trailcraft, 0);
  assert.equal(state.skills.marksmanship, 0);
}

// global level can increase from skill XP
{
  const state = makeState({ level: 1, xp: 0 });
  for (let i = 0; i < 30; i++) {
    addXp(state, "trailcraft", 200);
  }
  assert.ok(state.level >= 1);
  assert.ok(Number.isFinite(state.xp));
}

// --- unlocked ---
{
  const state = makeState({ level: 1 });
  const u = unlocked(state);
  assert.ok(Array.isArray(u.wagons));
  assert.ok(Array.isArray(u.goods));
  // buckboard unlock_level 1
  assert.ok(u.wagons.includes("buckboard"));
  // higher wagons locked
  assert.ok(!u.wagons.includes("conestoga"));
  assert.ok(!u.wagons.includes("stagecoach"));
}

// higher level unlocks more wagons
{
  const low = unlocked(makeState({ level: 1 }));
  const mid = unlocked(makeState({ level: 7 }));
  const high = unlocked(makeState({ level: 20 }));
  assert.ok(mid.wagons.length > low.wagons.length);
  assert.ok(high.wagons.length >= mid.wagons.length);
  assert.ok(high.wagons.includes("freight_wagon"));
  assert.ok(high.wagons.includes("mule_team") || high.wagons.includes("stagecoach"));
}

// goods tier gating
{
  const low = unlocked(makeState({ level: 1 }));
  const mid = unlocked(makeState({ level: 5 }));
  const high = unlocked(makeState({ level: 15 }));

  // tier-1 always present
  assert.ok(low.goods.includes("hard_tack"));
  assert.ok(low.goods.includes("iron_ore"));

  // tier-2 appears at level 5+
  const hasTier2Low = low.goods.includes("coffee_beans");
  const hasTier2Mid = mid.goods.includes("coffee_beans");
  assert.equal(hasTier2Low, false);
  assert.equal(hasTier2Mid, true);

  // tier-3 appears at level 12+
  assert.ok(!mid.goods.includes("gold_dust"));
  assert.ok(high.goods.includes("gold_dust"));
  assert.ok(high.goods.includes("silver_bullion"));
}

// unlocked returns only ids that exist in catalog
{
  const u = unlocked(makeState({ level: 25 }));
  for (const id of u.wagons) {
    assert.ok(wagons.some((w) => w.id === id));
  }
  for (const id of u.goods) {
    assert.ok(goods.some((g) => g.id === id));
  }
}

// skills.json matches expected four ids
{
  const ids = skills.map((s) => s.id).sort();
  assert.deepEqual(ids, [
    "animal_handling",
    "bargaining",
    "marksmanship",
    "trailcraft",
  ]);
  for (const s of skills) {
    assert.ok(s.max_level >= 5);
    assert.ok(Array.isArray(s.xp_curve) && s.xp_curve.length >= 2);
    assert.ok(s.effect && s.effect.stat);
  }
}


// skillProgress / skillBonus / playerProgress (used by the Skills tab and the engine)
{
  for (const def of skills) {
    const z = skillProgress(def.id, 0);
    assert.equal(z.level, 0);
    assert.equal(z.into, 0);
    assert.equal(z.need, def.xp_curve[0]);
    assert.equal(z.pct, 0);

    // exactly at the first threshold: level 1, nothing into the next level
    const at = skillProgress(def.id, def.xp_curve[0]);
    assert.equal(at.level, 1);
    assert.equal(at.into, 0);

    // half way through level 0
    const half = skillProgress(def.id, def.xp_curve[0] / 2);
    assert.equal(half.level, 0);
    assert.ok(Math.abs(half.pct - 0.5) < 1e-9);

    // level always agrees with skillLevelFromXp
    for (const xp of [0, 50, 99, 100, 500, 2500, 99999]) {
      assert.equal(skillProgress(def.id, xp).level, skillLevelFromXp(def.id, xp));
    }

    // max level: pct 1, need 0
    const top = skillProgress(def.id, 10_000_000);
    assert.equal(top.level, def.max_level);
    assert.equal(top.need, 0);
    assert.equal(top.pct, 1);

    // bonus = level * per_level
    const st = { skills: { [def.id]: 10_000_000 } };
    assert.ok(Math.abs(skillBonus(st, def.id) - def.max_level * def.effect.per_level) < 1e-9);
    assert.equal(skillBonus({ skills: {} }, def.id), 0);
  }
  assert.equal(skillBonus({ skills: { trailcraft: 5 } }, "nope"), 0);

  const p1 = playerProgress({ level: 1, xp: 50 });
  assert.equal(p1.need, 100);
  assert.equal(p1.pct, 0.5);
  assert.equal(playerProgress({ level: 30, xp: 5 }).need, 0);
  assert.equal(playerProgress({}).level, 1);
}

console.log("progression.test.js: all assertions passed");