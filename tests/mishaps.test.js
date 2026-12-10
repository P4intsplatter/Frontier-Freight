import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mulberry32 } from "../src/config.js";
import * as mishaps from "../src/mishaps.js";

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data");
const load = (n) => JSON.parse(fs.readFileSync(path.join(dir, `${n}.json`), "utf8"));
const goods = load("goods");
const data = { goods, mishaps: load("mishaps") };
mishaps.init(data);
const T = mishaps.TUNING;
const price = Object.fromEntries(goods.map((g) => [g.id, g.base_price]));

// a game state with one wagon carrying `cargo` and `cash`
const mk = ({ cash = 0, cargo = {}, guards = 0, cost } = {}) => ({
  log: [],
  wagons: [{ uid: "w1", type_id: "buckboard", hp: 80, guards, cash, cargo: { ...cargo }, ...(cost ? { cost } : {}), location: null,
    trip: { from: "a", to: "b", depart_ms: 1_000_000, eta_ms: 1_600_000, events: [] } }],
});
// a random source that plays back fixed numbers, then 0.5 forever
const seq = (...v) => { let i = 0; return () => (i < v.length ? v[i++] : 0.5); };

// ---- wealth: cash plus cargo at base prices
{
  const s = mk({ cash: 100, cargo: { hard_tack: 10, silver_bullion: 2 } });
  s.wagons.push({ uid: "w2", cargo: { pocket_watches: 1 } });
  assert.equal(mishaps.wealth(s), 100 + 10 * price.hard_tack + 2 * price.silver_bullion + price.pocket_watches);
  assert.equal(mishaps.wealth({}), 0);
}

// ---- nothing is lost while you are small, and the roll is a small chance per trip when you are not
{
  let poor = 0, rich = 0, N = 6000;
  const rng = mulberry32(1);
  for (let i = 0; i < N; i++) {
    const a = mk({ cash: T.minWealth - 1 });
    if (mishaps.rollTripMishap(a, "w1", 1_000_000, rng)) poor++;
    const b = mk({ cash: T.minWealth });
    if (mishaps.rollTripMishap(b, "w1", 1_000_000, rng)) rich++;
  }
  assert.equal(poor, 0, "under the minimum wealth: never");
  const rate = rich / N;
  assert.ok(rate > T.chance - 0.02 && rate < T.chance + 0.02, `trip chance should be about ${T.chance}, got ${rate.toFixed(3)}`);

  // timing: part-way along the trip, event sorted into the trip's list
  const s = mk({ cash: 5000 });
  s.wagons[0].trip.events.push({ id: "x", trigger_ms: 1_300_000 });
  const ev = mishaps.rollTripMishap(s, "w1", 1_000_000, () => 0);
  assert.equal(ev.type, "mishap");
  assert.ok(ev.trigger_ms >= 1_000_000 + 600_000 * T.fromFrac - 1 && ev.trigger_ms <= 1_000_000 + 600_000 * T.toFrac + 1);
  assert.ok(s.wagons[0].trip.events.every((e, i, a) => i === 0 || a[i - 1].trigger_ms <= e.trigger_ms), "events stay in time order");
  assert.equal(mishaps.rollTripMishap(mk({ cash: 5000 }), "nope", 0, () => 0), null, "unknown wagon");
}

// ---- every good has scenes that read correctly at 1 unit and at several
{
  let scenes = 0;
  for (const g of goods) {
    const entry = data.mishaps.goods[g.id];
    assert.ok(entry && entry.scenarios.length >= 1, `${g.id} has a scenario`);
    for (let i = 0; i < entry.scenarios.length; i++) {
      scenes++;
      for (const held of [1, 40]) {
        const s = mk({ cash: 10000, cargo: { [g.id]: held } });
        const ev = { id: "m", type: "mishap", resolved: false };
        // 0 picks the only stack, then the i-th scene, then 0.99 so a guard-less wagon is untouched anyway
        const r = mishaps.applyMishap(s, "w1", ev, seq(0, (i + 0.1) / entry.scenarios.length, 0.5));
        assert.ok(r && r.mode === "single", `${g.id}: a loss happens`);
        const n = Object.values(r.lost)[0];
        assert.ok(n >= 1 && n <= Math.max(1, Math.ceil(held * T.lossMax)), `${g.id}: lost ${n} of ${held}`);
        assert.equal(s.wagons[0].cargo[g.id] ?? 0, held - n, "the cargo really shrank");
        assert.ok(r.text.includes(entry.scenarios[i].text), `${g.id}: shows its own scene`);
        const noun = n === 1 ? entry.noun[0] : entry.noun[1];
        assert.ok(r.text.endsWith(`${entry.scenarios[i].kind === "charity" ? "give away" : "lose"} ${n} ${noun}.`), `${g.id}: "${r.text.slice(-50)}"`);
        assert.ok(!/[{}]|undefined|NaN/.test(r.text));
        assert.equal(ev.resolved, true);
        assert.equal(s.log.length, 1, "the loss is logged");
      }
    }
  }
  assert.ok(scenes >= 40, "at least one scene per good");
}

// ---- a single animal is lost whole; a big stack loses a share, never more than the cap
{
  const horse = mk({ cash: 5000, cargo: { breeding_horses: 1 } });
  mishaps.applyMishap(horse, "w1", {}, seq(0, 0, 0.5));
  assert.equal(horse.wagons[0].cargo.breeding_horses, undefined);
  const big = mk({ cash: 5000, cargo: { hard_tack: 200 } });
  mishaps.applyMishap(big, "w1", {}, seq(0, 0, 0.5));
  const left = big.wagons[0].cargo.hard_tack;
  assert.ok(200 - left >= 10 && 200 - left <= 30, `a stack loses 5-15%, lost ${200 - left}`);
}

// ---- one kind of good per mishap, from what is actually in the wagon, spread over the stacks
{
  const counts = {};
  const rng = mulberry32(9);
  for (let i = 0; i < 3000; i++) {
    const s = mk({ cash: 5000, cargo: { hard_tack: 20, cornmeal: 20, salt_pork: 20 } });
    const r = mishaps.applyMishap(s, "w1", {}, rng);
    const ids = Object.keys(r.lost);
    assert.equal(ids.length, 1, "single mode loses one kind of good");
    counts[ids[0]] = (counts[ids[0]] || 0) + 1;
  }
  assert.ok(Object.values(counts).every((c) => c > 800 && c < 1200), `each stack is equally likely: ${JSON.stringify(counts)}`);
}

// ---- guards stop thefts (and only thefts)
{
  const theftIndex = data.mishaps.goods.cap_ball_revolvers.scenarios.findIndex((x) => x.kind === "theft");
  const accidentIndex = data.mishaps.goods.cap_ball_revolvers.scenarios.findIndex((x) => x.kind !== "theft");
  const n = data.mishaps.goods.cap_ball_revolvers.scenarios.length;
  const theft = (guards, roll) => {
    const s = mk({ cash: 5000, cargo: { cap_ball_revolvers: 3 }, guards });
    return { s, r: mishaps.applyMishap(s, "w1", {}, seq(0, (theftIndex + 0.1) / n, roll)) };
  };
  assert.ok(theft(2, 0.1).r.foiled && theft(2, 0.1).s.wagons[0].cargo.cap_ball_revolvers === 3, "a lucky guard stops the theft");
  assert.ok(!theft(2, 0.9).r.foiled, "an unlucky one does not (2 guards stop 60%)");
  assert.ok(!theft(0, 0.0).r.foiled, "no guards, no protection");
  assert.ok(theft(10, 0.89).r.foiled && !theft(10, 0.91).r.foiled, "guards cap out at 90%");
  const s = mk({ cash: 5000, cargo: { cap_ball_revolvers: 3 }, guards: 5 });
  const r = mishaps.applyMishap(s, "w1", {}, seq(0, (accidentIndex + 0.1) / n, 0.0));
  assert.ok(!r.foiled, "guards cannot stop an accident");
}

// ---- nothing to lose, or no longer rich enough: no mishap, and the event is used up
{
  const empty = mk({ cash: 5000 });
  const ev = { resolved: false };
  assert.equal(mishaps.applyMishap(empty, "w1", ev, mulberry32(1)), null);
  assert.equal(ev.resolved, true);
  const spent = mk({ cash: 0, cargo: { hard_tack: 5 } });
  assert.equal(mishaps.applyMishap(spent, "w1", {}, mulberry32(1)), null, "spent your money before it happened");
  assert.deepEqual(spent.wagons[0].cargo, { hard_tack: 5 });
}

// ---- a fortune loses a share of everything
{
  const cargo = { hard_tack: 100, cornmeal: 100, silver_bullion: 100, pocket_watches: 50 };
  const rich = mk({ cash: T.bigWealth, cargo });
  const r = mishaps.applyMishap(rich, "w1", {}, seq(0.5, 0));
  assert.equal(r.mode, "percent");
  assert.equal(Object.keys(r.lost).length, 4, "every good in the load loses something");
  for (const [id, n] of Object.entries(r.lost)) {
    assert.ok(n / cargo[id] >= T.pctMin - 0.011 && n / cargo[id] <= T.pctMax + 0.011, `${id}: ${n}/${cargo[id]}`);
    assert.equal(rich.wagons[0].cargo[id], cargo[id] - n);
  }
  assert.ok(/about \d+% of the load/.test(r.text) && data.mishaps.catastrophes.some((c) => r.text.startsWith(c.text)));
  // a tiny load still loses one unit of its dearest good
  const tiny = mk({ cash: T.bigWealth, cargo: { hard_tack: 2, pocket_watches: 1 } });
  const t = mishaps.applyMishap(tiny, "w1", {}, seq(0.5, 0));
  assert.deepEqual(t.lost, { pocket_watches: 1 });
  // just under the line is still a single good
  const load = { hard_tack: 100, cornmeal: 100 };
  const loadValue = 100 * price.hard_tack + 100 * price.cornmeal;
  assert.equal(mishaps.applyMishap(mk({ cash: T.bigWealth - 1 - loadValue, cargo: load }), "w1", {}, mulberry32(3)).mode, "single");
  assert.equal(mishaps.applyMishap(mk({ cash: T.bigWealth - loadValue, cargo: load }), "w1", {}, mulberry32(3)).mode, "percent", "exactly at the line is a fortune");
}

// ---- cost basis: a stack lost entirely drops its price-paid record
{
  const s = mk({ cash: 5000, cargo: { breeding_horses: 1 }, cost: { breeding_horses: 300 } });
  mishaps.applyMishap(s, "w1", {}, seq(0, 0, 0.5));
  assert.ok(!s.wagons[0].cost || s.wagons[0].cost.breeding_horses === undefined);
}
console.log("mishaps.test.js OK");
