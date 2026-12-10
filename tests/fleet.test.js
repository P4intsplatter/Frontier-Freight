import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as fleet from "../src/fleet.js";
import { totalCash } from "../src/purse.js";

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data");
const wagons = JSON.parse(fs.readFileSync(path.join(dir, "wagons.json"), "utf8"));
fleet.init({ wagons });
const types = Array.isArray(wagons) ? wagons : wagons.wagons;

const W = (uid, over = {}) => ({ uid, type_id: "buckboard", hp: 100, guards: 0, cargo: {}, cash: 0, location: "omaha", trip: null, ...over });
const game = (level, ...ws) => ({ version: 1, level, wagons: ws });
const road = { from: "omaha", to: "x", depart_ms: 0, eta_ms: 9e15, events: [] };

// ---- resale is a third of the price
for (const t of types) assert.equal(fleet.resaleValue(t.id), Math.round(t.cost / 3), `${t.id} sells for a third`);
assert.equal(fleet.resaleValue("nope"), 0);
const dear = types.slice().sort((a, b) => b.cost - a.cost)[0];

// ---- buying
{
  const cheap = types.filter((t) => t.id !== "buckboard").sort((a, b) => a.cost - b.cost)[0];
  const s = game(Math.max(10, cheap.unlock_level || 1), W("w1", { cash: cheap.cost + 123, location: "denver" }), W("w2", { cash: 999 }));
  const r = fleet.buy(s, "w1", cheap.id);
  assert.equal(r.ok, true);
  assert.equal(s.wagons.length, 3);
  const nw = s.wagons.find((w) => w.uid === r.uid);
  assert.ok(nw && !["w1", "w2"].includes(nw.uid), "a fresh uid");
  assert.equal(nw.type_id, cheap.id);
  assert.equal(nw.location, "denver", "it appears in the buyer's town");
  assert.equal(nw.cash, 0, "and starts with no money");
  assert.equal(nw.trip, null);
  assert.equal(s.wagons[0].cash, 123, "the buyer paid");
  assert.equal(s.wagons[1].cash, 999, "nobody else paid");

  assert.equal(fleet.buy(s, "w1", "nope").error, "UNKNOWN_WAGON");
  const poor = fleet.buy(game(10, W("w1", { cash: cheap.cost - 1 }), W("w2", { cash: 99999 })), "w1", cheap.id);
  assert.deepEqual([poor.ok, poor.error, poor.have, poor.cost], [false, "INSUFFICIENT_CASH", cheap.cost - 1, cheap.cost], "another wagon's money does not count");
  assert.equal(fleet.buy(game(10, W("w1", { cash: 99999, location: null, trip: road })), "w1", cheap.id).error, "NOT_IN_TOWN");
  const gated = types.find((t) => (t.unlock_level || 1) > 1);
  if (gated) {
    const lock = fleet.buy(game(1, W("w1", { cash: 999999 })), "w1", gated.id);
    assert.equal(lock.error, "LOCKED");
    assert.equal(lock.level, gated.unlock_level);
  }
  // uids never collide, even after a sale leaves a gap
  const g2 = game(10, W("w1", { cash: 99999 }), W("w7"));
  assert.equal(fleet.buy(g2, "w1", cheap.id).uid, "w8");
}

// ---- selling: the reasons, in order
{
  assert.equal(fleet.sellQuote(game(1, W("w1")), "w1").reason, "LAST_WAGON", "never your last wagon");
  assert.equal(fleet.sellQuote(game(1, W("w1", { location: null, trip: road }), W("w2")), "w1").reason, "NOT_IN_TOWN");
  assert.equal(fleet.sellQuote(game(1, W("w1", { cargo: { hard_tack: 3 } }), W("w2")), "w1").reason, "HAS_CARGO");
  assert.equal(fleet.sellQuote(game(1, W("w1", { cargo: { hard_tack: 0 } }), W("w2", { location: "denver" })), "w1").reason, "NO_PARTNER", "the money needs another wagon parked here");
  assert.equal(fleet.sellQuote(game(1, W("w1"), W("w2", { location: null, trip: road })), "w1").reason, "NO_PARTNER", "a wagon on the road cannot receive it");
  assert.equal(fleet.sellQuote(game(1, W("w1")), "ghost").reason, "WAGON_NOT_FOUND");
  const ok = fleet.sellQuote(game(1, W("w1"), W("w2"), W("w3", { location: "denver" })), "w1");
  assert.deepEqual([ok.ok, ok.value, ok.receivers], [true, fleet.resaleValue("buckboard"), ["w2"]]);
}

// ---- selling
{
  const s = game(1, W("w1", { cash: 100 }), W("w2", { cash: 40, type_id: dear.id }), W("w3", { cash: 5, guards: 2, location: "omaha" }));
  const before = totalCash(s);
  const r = fleet.sell(s, "w3", "w1");
  assert.equal(r.ok, true);
  const value = fleet.resaleValue("buckboard");
  assert.deepEqual([r.value, r.carried, r.guardsLeft, r.receiver], [value, 5, 2, "w1"]);
  assert.equal(s.wagons.length, 2);
  assert.ok(!s.wagons.some((w) => w.uid === "w3"), "the wagon is gone");
  assert.equal(s.wagons.find((w) => w.uid === "w1").cash, 100 + value + 5, "price and the money it carried go to the receiver");
  assert.equal(totalCash(s), before + value, "the only new money is the sale price");
  assert.equal(s.wagons.find((w) => w.uid === "w2").cash, 40, "the other wagon is untouched");

  // the receiver has to be parked in the same town
  const t = game(1, W("w1"), W("w2"), W("w3", { location: "denver" }));
  assert.equal(fleet.sell(t, "w1", "w3").error, "NO_PARTNER");
  assert.equal(fleet.sell(t, "w1", "w1").error, "NO_PARTNER");
  assert.equal(fleet.sell(t, "w1", "ghost").error, "NO_PARTNER");
  assert.equal(t.wagons.length, 3, "a refused sale changes nothing");
  assert.equal(fleet.sell(game(1, W("w1")), "w1", "w1").error, "LAST_WAGON");
}
console.log("fleet.test.js OK");
