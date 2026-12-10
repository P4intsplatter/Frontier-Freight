import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as purse from "../src/purse.js";
import * as economy from "../src/economy.js";
import * as guards from "../src/guards.js";
import * as repair from "../src/repair.js";

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data");
const load = (n) => JSON.parse(fs.readFileSync(path.join(dir, `${n}.json`), "utf8"));
const data = { goods: load("goods"), economy: load("economy"), wagons: load("wagons"), towns: load("towns"), skills: load("skills") };
for (const m of [economy, guards, repair]) m.init(data);
economy.TUNING.marketStepMs = 0;

const W = (uid, over = {}) => ({ uid, type_id: "buckboard", hp: 100, guards: 0, cargo: {}, cash: 0, location: "omaha", trip: null, ...over });
const game = (...wagons) => {
  const towns = {};
  for (const [t, g] of Object.entries(data.economy)) towns[t] = { stock: Object.fromEntries(Object.keys(g).map((id) => [id, 50])), shock: {} };
  return { version: 1, seed: 1, level: 5, xp: 0, skills: {}, wagons, towns, contracts: { active: [], available: [] }, lastTick_ms: 1_000_000, log: [] };
};

// ---- basics
{
  assert.equal(purse.cashOf({ cash: 12.6 }), 13);
  assert.equal(purse.cashOf({ cash: -4 }), 0);
  assert.equal(purse.cashOf({}), 0);
  assert.equal(purse.cashOf(null), 0);
  const s = game(W("w1", { cash: 300 }), W("w2", { cash: 45 }), W("w3"));
  assert.equal(purse.totalCash(s), 345);
  const w = W("x", { cash: 10 });
  purse.earn(w, 5.4); assert.equal(w.cash, 15);
  assert.equal(purse.spend(w, 20), false); assert.equal(w.cash, 15, "a failed spend changes nothing");
  assert.equal(purse.spend(w, 15), true); assert.equal(w.cash, 0);
  purse.earn(w, -50); assert.equal(w.cash, 0, "earning cannot be negative");
}

// ---- who is together
{
  const road = { from: "omaha", to: "x", depart_ms: 0, eta_ms: 9e15, events: [] };
  const s = game(W("w1"), W("w2"), W("w3", { location: "denver" }), W("w4", { location: null, trip: road }));
  assert.deepEqual(purse.partners(s, "w1").map((w) => w.uid), ["w2"]);
  assert.deepEqual(purse.partners(s, "w3"), [], "alone in Denver");
  assert.deepEqual(purse.partners(s, "w4"), [], "a wagon on the road has nobody");
  assert.deepEqual(purse.partners(s, "nope"), []);
}

// ---- transfer
{
  const road = { from: "omaha", to: "x", depart_ms: 0, eta_ms: 9e15, events: [] };
  const s = game(W("w1", { cash: 1000 }), W("w2", { cash: 50 }), W("w3", { cash: 70, location: "denver" }), W("w4", { cash: 9, location: null, trip: road }));
  const total = purse.totalCash(s);
  assert.deepEqual(purse.transfer(s, "w1", "w2", 400), { ok: true, moved: 400 });
  assert.deepEqual([s.wagons[0].cash, s.wagons[1].cash], [600, 450]);
  assert.equal(purse.totalCash(s), total, "transfers never create or destroy money");
  assert.equal(purse.transfer(s, "w1", "w3", 10).error, "NOT_TOGETHER", "different towns");
  assert.equal(purse.transfer(s, "w1", "w4", 10).error, "NOT_TOGETHER", "one is on the road");
  assert.equal(purse.transfer(s, "w4", "w1", 5).error, "NOT_TOGETHER");
  assert.equal(purse.transfer(s, "w1", "w1", 10).error, "SAME_WAGON");
  assert.equal(purse.transfer(s, "w1", "w9", 10).error, "WAGON_NOT_FOUND");
  assert.equal(purse.transfer(s, "w1", "w2", 0).error, "BAD_AMOUNT");
  assert.equal(purse.transfer(s, "w1", "w2", -5).error, "BAD_AMOUNT");
  assert.equal(purse.transfer(s, "w1", "w2", "abc").error, "BAD_AMOUNT");
  assert.equal(purse.transfer(s, "w1", "w2", 601).error, "INSUFFICIENT_CASH");
  assert.equal(purse.totalCash(s), total, "failed transfers change nothing");
  assert.equal(purse.transfer(s, "w2", "w1", 450.4).moved, 450, "amounts are whole dollars");
}

// ---- what a wagon earns stays on that wagon, and it pays for its own purchases
{
  const s = game(W("w1", { cash: 1000, cargo: { hard_tack: 30 } }), W("w2", { cash: 10, cargo: { hard_tack: 30 } }));
  economy.TUNING.holdPrices = false;
  const sold = economy.trade(s, "w2", "omaha", "hard_tack", -10);
  assert.equal(sold.ok, true);
  assert.equal(s.wagons[0].cash, 1000, "the other wagon's money is untouched");
  assert.equal(s.wagons[1].cash, 10 + -sold.cost, "the money went onto the wagon that sold");

  // w2 is nearly broke, w1 is rich: w2 cannot spend w1's money
  const poor = economy.trade(s, "w2", "omaha", "pocket_watches", 1);
  assert.equal(poor.ok, false);
  assert.equal(poor.error, "INSUFFICIENT_CASH");
  assert.equal(poor.have, s.wagons[1].cash, "the error says how much that wagon has");
  assert.equal(s.wagons[0].cash, 1000);
  // after a transfer it can
  purse.transfer(s, "w1", "w2", 500);
  assert.equal(economy.trade(s, "w2", "omaha", "pocket_watches", 1).ok, true);
  assert.equal(s.wagons[0].cash, 500);
  const spent = s.wagons[1].cash;
  assert.ok(spent >= 0);
}

// ---- guards and repairs come out of the wagon they are for
{
  const s = game(W("w1", { cash: 5000, type_id: "freight_wagon" }), W("w2", { cash: 0, type_id: "freight_wagon", hp: 20 }));
  assert.equal(guards.hire(s, "w2").error, "INSUFFICIENT_CASH", "w1's money cannot hire w2's guard");
  const q = repair.quote(s, "w2");
  const fix = repair.repair(s, "w2");
  assert.equal(fix.ok, false, "nor repair it");
  assert.equal(s.wagons[0].cash, 5000);
  const hire = guards.hire(s, "w1");
  assert.equal(hire.ok, true);
  assert.equal(s.wagons[0].cash, 5000 - hire.cost);
  assert.equal(s.wagons[1].cash, 0);
  assert.ok(q);
}

// ---- the whole fleet's wealth is what mishaps and the HUD total see
{
  const { totalCash } = purse;
  const s = game(W("w1", { cash: 700 }), W("w2", { cash: 300 }));
  assert.equal(totalCash(s), 1000);
}
console.log("purse.test.js OK");
