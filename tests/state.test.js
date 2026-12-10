import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  MILES_PER_PIXEL,
  GAME_MIN_PER_REAL_SEC,
  STARTING_CASH,
  TERRAINS,
  CAL,
  toPixel,
  mulberry32,
} from "../src/config.js";
import { init, newGame, save, load, migrate } from "../src/state.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, "../data");

const towns = JSON.parse(fs.readFileSync(path.join(dataDir, "towns.json"), "utf8"));
const economy = JSON.parse(fs.readFileSync(path.join(dataDir, "economy.json"), "utf8"));
const wagons = JSON.parse(fs.readFileSync(path.join(dataDir, "wagons.json"), "utf8"));

assert.ok(Array.isArray(towns) && towns.length === 45, "Expected 45 towns in towns.json");
assert.ok(economy && typeof economy === "object", "Expected economy.json object");
assert.ok(Array.isArray(wagons) && wagons.length > 0, "Expected wagons array in wagons.json");

// Config tests
assert.equal(MILES_PER_PIXEL, 1.08);
assert.equal(typeof GAME_MIN_PER_REAL_SEC, "number");
assert.ok(GAME_MIN_PER_REAL_SEC > 0);
assert.equal(typeof STARTING_CASH, "number");
assert.ok(STARTING_CASH > 0);
assert.deepEqual(TERRAINS, ["plains", "desert", "mountain", "forest", "river"]);
assert.deepEqual(CAL, { dx: 0, dy: 0 });

const px = toPixel(49.5, -125);
assert.deepEqual(px, { x: 0, y: 0 });

const rngA = mulberry32(42);
const rngB = mulberry32(42);
const seqA = [rngA(), rngA(), rngA()];
const seqB = [rngB(), rngB(), rngB()];
assert.deepEqual(seqA, seqB);
for (const v of seqA) {
  assert.ok(v >= 0 && v < 1);
}

// State initialization & determinism tests
init({ towns, economy, wagons });

const s1 = newGame(12345);
const s2 = newGame(12345);
assert.deepEqual(s1, s2);
assert.equal(s1.version, 1);
assert.equal(s1.seed, 12345);
assert.equal(s1.wagons[0].cash, STARTING_CASH, 'the starting money rides on the first wagon');
assert.equal(s1.cash, undefined, 'there is no shared pool any more');
assert.equal(s1.level, 1);
assert.equal(s1.xp, 0);
assert.equal(s1.lastTick_ms, 0);
assert.ok(Array.isArray(s1.wagons) && s1.wagons.length >= 1);
assert.ok(wagons.some((w) => w.id === s1.wagons[0].type_id));
assert.ok(Array.isArray(s1.log));
assert.deepEqual(s1.contracts, { active: [], available: [] });

for (const town of towns) {
  assert.ok(s1.towns[town.id], `Missing state for town ${town.id}`);
  assert.ok(s1.towns[town.id].stock && typeof s1.towns[town.id].stock === "object");
  assert.ok(s1.towns[town.id].shock && typeof s1.towns[town.id].shock === "object");
  const econTown = economy[town.id] || {};
  for (const goodId of Object.keys(econTown)) {
    assert.ok(
      typeof s1.towns[town.id].stock[goodId] === "number",
      `Missing stock ${goodId} in ${town.id}`
    );
  }
}

// Migrate tests
const partial = {
  seed: 99,
  cash: 1200,
  skills: { trailcraft: 150 },
  towns: { omaha: { stock: { cornmeal: 40 } } },
};
const migrated = migrate(partial);
assert.equal(migrated.version, 1);
assert.equal(migrated.seed, 99);
assert.equal(migrated.wagons[0].cash, 1200, 'an older save keeps one pool of money: it goes on the first wagon');
assert.equal(migrated.cash, undefined);
assert.equal(migrated.skills.trailcraft, 150);
assert.equal(migrated.towns.omaha.stock.cornmeal, 40);
assert.deepEqual(migrated.towns.omaha.shock, {});

// Save / Load with mock localStorage
assert.equal(load(), null);

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

assert.equal(load(), null);
s1.wagons[0].cash = 875;
save(s1);
const loaded = load();
assert.deepEqual(loaded, s1);

delete globalThis.localStorage;
// wagon.cost (price paid) survives a save and drops entries for cargo that is gone
{
  const base = newGame(1);
  base.wagons[0].cargo = { hard_tack: 5, salt_pork: 2 };
  base.wagons[0].cost = { hard_tack: 7.5, salt_pork: 12, flour: 3, bad: -1 };
  const m = migrate(JSON.parse(JSON.stringify(base)));
  assert.deepEqual(m.wagons[0].cost, { hard_tack: 7.5, salt_pork: 12 });
  base.wagons[0].cost = { flour: 3 };
  assert.equal(migrate(JSON.parse(JSON.stringify(base))).wagons[0].cost, undefined);
  console.log('state cost OK');
}

// new games start with shelves scaled to the market size, so the first visit is not a famine
{
  const { MARKET_VOLUME } = await import("../src/config.js");
  const g = newGame(3);
  for (const [t, econ] of Object.entries(economy)) {
    for (const id of Object.keys(econ)) {
      const core = (econ[id].prod + econ[id].cons) * 2 * MARKET_VOLUME;
      const q = g.towns[t].stock[id];
      assert.ok(q >= core - 1 && q <= Math.max(5, core + 10) + 1, `${t}/${id}: starting shelf ${q} should track ${core.toFixed(1)}`);
    }
  }
  console.log("state shelves OK");
}

// money lives on each wagon and survives a save
{
  const old = { seed: 5, cash: 900, wagons: [{ uid: "a", type_id: "buckboard", cargo: {}, location: "omaha" }, { uid: "b", type_id: "buckboard", cargo: {}, location: "omaha" }] };
  const m = migrate(old);
  assert.deepEqual(m.wagons.map((w) => w.cash), [900, 0], "legacy cash goes on the first wagon, the rest start empty");
  const split = migrate({ seed: 5, wagons: [{ uid: "a", type_id: "buckboard", cargo: {}, cash: 120.4 }, { uid: "b", type_id: "buckboard", cargo: {}, cash: 80 }, { uid: "c", type_id: "buckboard", cargo: {}, cash: "x" }, { uid: "d", type_id: "buckboard", cargo: {}, cash: -5 }] });
  assert.deepEqual(split.wagons.map((w) => w.cash), [120, 80, 0, 0], "per-wagon money is kept, rounded, and never negative");
  assert.equal(migrate(JSON.parse(JSON.stringify(split))).wagons[0].cash, 120, "and it round-trips");
  console.log("wagon cash OK");
}
