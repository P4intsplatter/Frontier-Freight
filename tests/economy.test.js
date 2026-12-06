import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mulberry32, GAME_MIN_PER_REAL_SEC } from "../src/config.js";
import * as economy from "../src/economy.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dataDir = path.resolve(__dirname, "../data");

const goodsData = JSON.parse(fs.readFileSync(path.join(dataDir, "goods.json"), "utf8"));
const economyData = JSON.parse(fs.readFileSync(path.join(dataDir, "economy.json"), "utf8"));
const wagonsPath = path.join(dataDir, "wagons.json");
const wagonsData = fs.existsSync(wagonsPath)
  ? JSON.parse(fs.readFileSync(wagonsPath, "utf8"))
  : [
      { id: "buckboard", capacity: 600, unlock_level: 1, durability: 100 },
      { id: "conestoga", capacity: 2500, unlock_level: 2, durability: 200 },
    ];

economy.init({
  goods: goodsData,
  economy: economyData,
  wagons: wagonsData,
});

const MS_PER_GAME_DAY = (24 * 60 * 1000) / GAME_MIN_PER_REAL_SEC;
const STEP_MS = economy.TUNING.marketStepMs;
economy.TUNING.marketStepMs = 0; // the engine tests below assume the market moves on every tick; the step has its own tests at the end

function makeState(overrides = {}) {
  const towns = {};
  for (const [townId, goodsMap] of Object.entries(economyData)) {
    const stock = {};
    for (const [goodId, rates] of Object.entries(goodsMap)) {
      stock[goodId] = Math.max(10, (rates.prod + rates.cons) * 3);
    }
    towns[townId] = { stock, shock: {} };
  }
  return {
    version: 1,
    seed: 12345,
    cash: 1000,
    level: 1,
    xp: 0,
    skills: { trailcraft: 0, marksmanship: 0, bargaining: 0, animal_handling: 0 },
    wagons: [
      {
        uid: "w1",
        type_id: wagonsData[0].id,
        hp: 100,
        guards: 0,
        cargo: {},
        location: "deadwood",
        trip: null,
      },
    ],
    towns,
    contracts: { active: [], available: [] },
    lastTick_ms: 1_000_000,
    log: [],
    ...overrides,
  };
}

// 1. getPrice: sell < buy, integer prices, and price rises as stock falls
{
  const state = makeState();
  const buyHigh = economy.getPrice(state, "deadwood", "iron_ore", "buy");
  const sellHigh = economy.getPrice(state, "deadwood", "iron_ore", "sell");
  assert.ok(Number.isInteger(buyHigh) && buyHigh > 0);
  assert.ok(Number.isInteger(sellHigh) && sellHigh > 0);
  assert.ok(sellHigh < buyHigh, `Expected sell (${sellHigh}) < buy (${buyHigh})`);

  state.towns.deadwood.stock.iron_ore = 1;
  const buyLowStock = economy.getPrice(state, "deadwood", "iron_ore", "buy");
  assert.ok(buyLowStock > buyHigh, `Expected low-stock buy (${buyLowStock}) > high-stock buy (${buyHigh})`);
}

// 2. tick: production/consumption and perishing over a game day
{
  const state = makeState({ lastTick_ms: 10_000_000 });
  const deadwoodRates = economyData.deadwood.iron_ore; // produces, consumes nothing
  const startOre = 5; // below the town's equilibrium stock, so a producer's shelves refill
  state.towns.deadwood.stock.iron_ore = startOre;

  const perishGood = goodsData.find((g) => g.perish > 0);
  assert.ok(perishGood, "Expected at least one perishable good in goods.json");
  state.wagons[0].cargo[perishGood.id] = 100 / perishGood.perish; // spoils about 100 units in a game-day

  const rng = mulberry32(42);
  const nextNow = state.lastTick_ms + MS_PER_GAME_DAY;
  economy.tick(state, nextNow, rng);

  assert.equal(state.lastTick_ms, nextNow);
  const oreAfter = state.towns.deadwood.stock.iron_ore;
  assert.ok(oreAfter > startOre, "Producer stock should grow");
  assert.ok(oreAfter < startOre + 3 * (deadwoodRates.prod - deadwoodRates.cons), "Growth after one day stays bounded");
  assert.ok(
    state.wagons[0].cargo[perishGood.id] < 100 / perishGood.perish,
    `Expected cargo of ${perishGood.id} to perish after 1 game day`
  );
}

// 3. tick: spoil_mult increases perishing rate during active trip event
{
  const perishGood = goodsData.find((g) => g.perish >= 0.02) || goodsData.find((g) => g.perish > 0);
  const t0 = 50_000_000;
  const t1 = t0 + MS_PER_GAME_DAY * 0.5;

  const normalState = makeState({
    lastTick_ms: t0,
    wagons: [
      {
        uid: "w1",
        type_id: wagonsData[0].id,
        hp: 100,
        guards: 0,
        cargo: { [perishGood.id]: 100 },
        location: null,
        trip: {
          from: "deadwood",
          to: "yankton",
          depart_ms: t0,
          eta_ms: t0 + MS_PER_GAME_DAY * 2,
          events: [],
        },
      },
    ],
  });

  const spoiledState = makeState({
    lastTick_ms: t0,
    wagons: [
      {
        uid: "w1",
        type_id: wagonsData[0].id,
        hp: 100,
        guards: 0,
        cargo: { [perishGood.id]: 100 },
        location: null,
        trip: {
          from: "deadwood",
          to: "yankton",
          depart_ms: t0,
          eta_ms: t0 + MS_PER_GAME_DAY * 2,
          events: [
            {
              id: "heatwave",
              trigger_ms: t0,
              effects: { duration_min: 10_000, spoil_mult: 4 },
            },
          ],
        },
      },
    ],
  });

  economy.tick(normalState, t1, mulberry32(99));
  economy.tick(spoiledState, t1, mulberry32(99));

  assert.ok(
    spoiledState.wagons[0].cargo[perishGood.id] <= normalState.wagons[0].cargo[perishGood.id],
    "Expected higher spoilage with spoil_mult active"
  );
}

// 4. trade: buy, sell, cash/stock/cargo updates, and validation errors
{
  const state = makeState({ cash: 5000 });
  state.towns.deadwood.stock.iron_ore = 20;

  const buyRes = economy.trade(state, "w1", "deadwood", "iron_ore", 2);
  assert.equal(buyRes.ok, true);
  assert.ok(buyRes.cost > 0);
  assert.equal(state.cash, 5000 - buyRes.cost);
  assert.equal(state.towns.deadwood.stock.iron_ore, 18);
  assert.equal(state.wagons[0].cargo.iron_ore, 2);

  const sellRes = economy.trade(state, "w1", "deadwood", "iron_ore", -1);
  assert.equal(sellRes.ok, true);
  assert.ok(sellRes.cost < 0);
  assert.equal(state.cash, 5000 - buyRes.cost + Math.abs(sellRes.cost));
  assert.equal(state.towns.deadwood.stock.iron_ore, 19);
  assert.equal(state.wagons[0].cargo.iron_ore, 1);

  const wrongTown = economy.trade(state, "w1", "omaha", "iron_ore", 1);
  assert.equal(wrongTown.ok, false);

  const overBuy = economy.trade(state, "w1", "deadwood", "iron_ore", 999999);
  assert.equal(overBuy.ok, false);
}
// 5. long-run stability: stock stays bounded and non-empty over 2 game-years
{
  const state = makeState({ lastTick_ms: 10_000_000 });
  const rng = mulberry32(7);
  let now = state.lastTick_ms;
  for (let d = 0; d < 730; d++) {
    now += MS_PER_GAME_DAY;
    economy.tick(state, now, rng);
  }
  let empty = 0, max = 0, slots = 0;
  for (const t of Object.values(state.towns)) {
    for (const q of Object.values(t.stock)) {
      slots++;
      if (q <= 0) empty++;
      if (q > max) max = q;
    }
  }
  assert.ok(slots > 0);
  assert.ok(empty / slots < 0.05, `Too many empty stock slots: ${empty}/${slots}`);
  assert.ok(max < 5000, `Stock grew without bound: ${max}`);
}
// 6. offline catch-up: one 365-day tick equals stable bounds too
{
  const state = makeState({ lastTick_ms: 10_000_000 });
  economy.tick(state, state.lastTick_ms + 365 * MS_PER_GAME_DAY, mulberry32(3));
  for (const t of Object.values(state.towns)) for (const q of Object.values(t.stock)) assert.ok(q >= 0 && q < 5000);
}

// 7. cargo spoilage is independent of tick size (it used to destroy one unit per tick)
{
  const rateOf = (id) => goodsData.find((g) => g.id === id).perish;
  const run = (steps) => {
    const state = makeState({ lastTick_ms: 5_000_000 });
    state.wagons[0].cargo = { hard_tack: 200, gold_dust: 40 };
    state.wagons[0].location = null;
    const start = state.lastTick_ms;
    const total = MS_PER_GAME_DAY; // one game-day
    const rng = mulberry32(9);
    for (let i = 1; i <= steps; i++) economy.tick(state, start + (total * i) / steps, rng);
    return state.wagons[0];
  };
  const oneStep = run(1), manySteps = run(180), tiny = run(2000);
  const expectLoss = (qty, id) => qty * rateOf(id);
  for (const w of [oneStep, manySteps, tiny]) {
    const lostTack = 200 - w.cargo.hard_tack;
    assert.ok(Math.abs(lostTack - expectLoss(200, 'hard_tack')) <= 1.5, `hard_tack lost ${lostTack}, expected about ${expectLoss(200, 'hard_tack')}`);
    assert.ok(w.cargo.gold_dust === 40 || rateOf('gold_dust') > 0, 'non-perishable goods are untouched');
  }
  assert.ok(Math.abs(oneStep.cargo.hard_tack - manySteps.cargo.hard_tack) <= 1, 'one big tick and many small ticks agree');
  assert.ok(Math.abs(manySteps.cargo.hard_tack - tiny.cargo.hard_tack) <= 1, 'tick size does not matter');
  // the carried remainder never reaches a whole unit and is cleaned up once the cargo is gone
  const w = run(180);
  for (const v of Object.values(w.spoil || {})) assert.ok(v >= 0 && v < 1);
  const gone = makeState({ lastTick_ms: 5_000_000 });
  gone.wagons[0].cargo = { hard_tack: 1 };
  economy.tick(gone, gone.lastTick_ms + 400 * MS_PER_GAME_DAY, mulberry32(1)); // 95% cap per tick, then more ticks
  for (let i = 0; i < 400 && gone.wagons[0].cargo.hard_tack; i++) economy.tick(gone, gone.lastTick_ms + 100 * MS_PER_GAME_DAY, mulberry32(i));
  assert.equal(gone.wagons[0].cargo.hard_tack, undefined);
  assert.equal(gone.wagons[0].spoil, undefined);
}


// ---- market step: the market changes once per TUNING.marketStepMs of real time ----
economy.TUNING.marketStepMs = STEP_MS;
{
  assert.equal(STEP_MS, 5 * 60 * 1000, "default market step is 5 real minutes");
  const t0 = 1_000_000;
  const stock = (st) => JSON.stringify(Object.fromEntries(Object.entries(st.towns).map(([k, v]) => [k, v.stock])));
  const st = makeState({ lastTick_ms: t0, market_ms: t0 });
  for (const t of Object.values(st.towns)) { for (const g of Object.keys(t.stock)) t.stock[g] = 0; }
  const rng = mulberry32(5);

  // once a second for just under 5 minutes: stock and shocks do not move
  const before = stock(st);
  for (let t = t0 + 1000; t < t0 + STEP_MS; t += 1000) economy.tick(st, t, rng);
  assert.equal(stock(st), before, "no market change inside the step");
  assert.ok(Object.values(st.towns).every((t) => Object.keys(t.shock || {}).length === 0), "no shocks inside the step");

  // at 5 minutes it steps once, and the timer restarts
  economy.tick(st, t0 + STEP_MS, rng);
  assert.notEqual(stock(st), before, "market steps at 5 minutes");
  assert.equal(st.market_ms, t0 + STEP_MS);
  const after = stock(st);
  economy.tick(st, t0 + STEP_MS + 1000, rng);
  assert.equal(stock(st), after, "and holds still again");

  // a long absence is one catch-up step, and market_ms survives a missing/zero value
  const st2 = makeState({ lastTick_ms: t0, market_ms: t0 });
  economy.tick(st2, t0 + 30 * MS_PER_GAME_DAY, mulberry32(1));
  assert.equal(st2.market_ms, t0 + 30 * MS_PER_GAME_DAY);
  const st3 = makeState({ lastTick_ms: t0 });
  delete st3.market_ms;
  economy.tick(st3, t0 + 1000, mulberry32(1));
  assert.equal(st3.market_ms, t0, "an older save starts its step timer at the last tick");

  // shocks follow the stated rate: about 8% per town per game-day, not per tick
  let shocks = 0, townDays = 0;
  const towns = Object.keys(economyData).length;
  for (let run = 0; run < 40; run++) {
    const s = makeState({ lastTick_ms: t0, market_ms: t0 });
    const r = mulberry32(run + 100);
    let t = t0;
    for (let step = 0; step < 6; step++) {
      t += STEP_MS; economy.tick(s, t, r);
      // count shocks created at this step (each lasts 3 game days, so later ones may have expired)
      shocks += Object.values(s.towns).reduce((n, tw) => n + Object.values(tw.shock || {}).filter((x) => x.until_ms === t + 3 * MS_PER_GAME_DAY).length, 0);
    }
    townDays += towns * (6 * STEP_MS) / MS_PER_GAME_DAY;
  }
  const rate = shocks / townDays;
  assert.ok(rate > 0.04 && rate < 0.12, `shock rate per town-game-day should be near 0.08, got ${rate.toFixed(3)}`);

  // wagon cargo spoilage stays continuous (not stepped)
  const sp = makeState({ lastTick_ms: t0, market_ms: t0 });
  sp.wagons[0].cargo = { salt_pork: 400 };
  for (let t = t0 + 1000; t <= t0 + 60_000; t += 1000) economy.tick(sp, t, mulberry32(2));
  assert.ok((sp.wagons[0].cargo.salt_pork || 0) < 400 || sp.wagons[0].spoil?.salt_pork > 0, "cargo spoils between market steps");
  console.log("market step OK, shock rate " + rate.toFixed(3));
}

// ---- cost basis: the average price paid for cargo, kept per wagon and good ----
{
  const st = makeState();
  const w = st.wagons[0];
  w.location = "deadwood"; w.trip = null;
  const p1 = economy.getPrice(st, "deadwood", "iron_ore", "buy");
  assert.equal(economy.trade(st, "w1", "deadwood", "iron_ore", 2).ok, true);
  assert.equal(w.cost.iron_ore, Math.round(p1 * 100) / 100, "first purchase sets the price paid");

  // buying more later blends the average by quantity
  st.towns.deadwood.shock.iron_ore = { mult: 2, until_ms: 1e15 };
  const p2 = economy.getPrice(st, "deadwood", "iron_ore", "buy");
  assert.equal(economy.trade(st, "w1", "deadwood", "iron_ore", 2).ok, true);
  const expect = (2 * Math.round(p1 * 100) / 100 + 2 * p2) / 4;
  assert.ok(Math.abs(w.cost.iron_ore - expect) < 0.011, `blended ${w.cost.iron_ore} vs ${expect}`);

  // selling some leaves the average alone; selling all clears it
  const avg = w.cost.iron_ore;
  assert.equal(economy.trade(st, "w1", "deadwood", "iron_ore", -1).ok, true);
  assert.equal(w.cost.iron_ore, avg);
  assert.equal(economy.trade(st, "w1", "deadwood", "iron_ore", -3).ok, true);
  assert.ok(!w.cost || w.cost.iron_ore === undefined, "sold out clears the price paid");

  // cargo lost or delivered elsewhere leaves a stale entry; the tick prunes it, and a new purchase starts fresh
  w.cost = { iron_ore: 999 }; w.cargo = {};
  economy.tick(st, st.lastTick_ms + 1000, mulberry32(1));
  assert.equal(w.cost, undefined, "tick prunes cost entries with no cargo");
  w.cost = { iron_ore: 999 }; w.cargo = {};
  assert.equal(economy.trade(st, "w1", "deadwood", "iron_ore", 1).ok, true);
  assert.ok(w.cost.iron_ore < 500, "a stale price never blends into a new purchase");
  console.log("cost basis OK");
}

// ---- town moods: boom pays more and fills producers' shelves, bust is cheap and nearly bare ----
{
  const townsData = JSON.parse(fs.readFileSync(path.join(dataDir, "towns.json"), "utf8"));
  const statusMod = await import("../src/status.js");
  statusMod.init({ towns: townsData });
  const saved = { ...economy.TUNING };
  economy.TUNING.marketStepMs = 0;
  economy.TUNING.moodPerDay = 0; // moods are set by hand in the equilibrium checks below
  economy.TUNING.shockPerDay = 0;
  const TOWN = "yankton"; // an ordinary town (no boomtown tag)

  // settle a town's market for 80 game-days under a given mood and read the result
  const settle = (kind) => {
    const st = makeState({ lastTick_ms: 10_000_000 });
    if (kind) st.towns[TOWN].mood = { kind, until_ms: 1e15 };
    let t = st.lastTick_ms;
    const rng = mulberry32(3);
    for (let d = 0; d < 80; d++) { t += MS_PER_GAME_DAY; economy.tick(st, t, rng); }
    const goods = Object.keys(economyData[TOWN]);
    return {
      st,
      buy: Object.fromEntries(goods.map((g) => [g, economy.getPrice(st, TOWN, g, "buy")])),
      sell: Object.fromEntries(goods.map((g) => [g, economy.getPrice(st, TOWN, g, "sell")])),
      stock: Object.fromEntries(goods.map((g) => [g, st.towns[TOWN].stock[g] || 0])),
    };
  };
  const normal = settle(null), boom = settle("boom"), bust = settle("bust");
  // average price ratio over everyday goods (luxuries follow their own rule, checked below)
  const avgRatio = (a, b) => {
    const r = Object.keys(a).filter((g) => b[g] > 0 && goodsData.find((x) => x.id === g)?.category !== "luxury").map((g) => a[g] / b[g]);
    return r.reduce((s, x) => s + x, 0) / r.length;
  };


  const bb = avgRatio(boom.buy, normal.buy), bs = avgRatio(boom.sell, normal.sell);
  assert.ok(bb > 1.12 && bb < 1.45, `boom buy prices should run about 25% high, got x${bb.toFixed(2)}`);
  assert.ok(bs > 1.12 && bs < 1.45, `boom towns pay more: sell prices about 25% high, got x${bs.toFixed(2)}`);
  const ub = avgRatio(bust.buy, normal.buy), us = avgRatio(bust.sell, normal.sell);
  assert.ok(ub > 0.55 && ub < 0.85, `bust buy prices should be about 30% low, got x${ub.toFixed(2)}`);
  assert.ok(us > 0.55 && us < 0.85, `bust sell prices should be about 30% low, got x${us.toFixed(2)}`);

  // shelves: a bust holds a fraction of normal stock; a boom fills what the town produces
  const sum = (o) => Object.values(o).reduce((s, x) => s + x, 0);
  const isLux = (g) => goodsData.find((x) => x.id === g)?.category === "luxury";
  const plain = (o) => Object.fromEntries(Object.entries(o).filter(([g]) => !isLux(g)));
  const luxGoods = Object.keys(economyData[TOWN]).filter(isLux);
  assert.ok(sum(plain(bust.stock)) < sum(plain(normal.stock)) * 0.45, `bust shelves should be nearly bare (${sum(plain(bust.stock)).toFixed(0)} vs ${sum(plain(normal.stock)).toFixed(0)})`);
  // distress sales: luxuries the town deals in pile up in a bust, and the glut makes them cheap
  assert.ok(luxGoods.length >= 2, "test town trades luxuries");
  for (const g of luxGoods) {
    assert.ok(bust.stock[g] >= normal.stock[g] * 1.5 && bust.stock[g] >= 3, `bust luxury stock for ${g}: ${bust.stock[g]} vs ${normal.stock[g]}`);
    assert.ok(bust.buy[g] < normal.buy[g] * 0.75, `bust luxury is cheap: ${g} ${bust.buy[g]} vs ${normal.buy[g]}`);
  }
  const producers = Object.keys(economyData[TOWN]).filter((g) => economyData[TOWN][g].prod > 0);
  const prodNormal = producers.reduce((s, g) => s + normal.stock[g], 0);
  assert.ok(producers.reduce((s, g) => s + boom.stock[g], 0) > prodNormal * 1.3, "a boom fills producers' shelves");
  const consumers = Object.keys(economyData[TOWN]).filter((g) => !(economyData[TOWN][g].prod > 0));
  assert.ok(consumers.every((g) => Math.abs(boom.stock[g] - normal.stock[g]) < 0.6 + normal.stock[g] * 0.25), "goods the town only consumes are not inflated by a boom");
  assert.ok(Object.values(bust.stock).every((q) => q >= 0), "no negative stock");

  // mood starts: the stated rate, boomtowns only go bust, and the shelves change at once
  economy.TUNING.moodPerDay = saved.moodPerDay;
  const days = STEP_MS / MS_PER_GAME_DAY;
  let starts = 0, eligible = 0, boomtownKinds = new Set(), kinds = new Set();
  for (let run = 0; run < 60; run++) {
    const st = makeState({ lastTick_ms: 10_000_000, market_ms: 10_000_000 });
    const r = mulberry32(run + 500);
    let t = 10_000_000;
    for (let step = 0; step < 6; step++) {
      const free = Object.keys(st.towns).filter((id) => !(st.towns[id].mood && st.towns[id].mood.until_ms > t + STEP_MS));
      t += STEP_MS; economy.tick(st, t, r);
      for (const id of free) {
        if (statusMod.isBoomtown(id)) { if (st.towns[id].mood) boomtownKinds.add(st.towns[id].mood.kind); continue; }
        eligible += 1;
        const m = st.towns[id].mood;
        if (m && m.until_ms > t) { starts += 1; kinds.add(m.kind); assert.ok(m.until_ms - t >= economy.TUNING.moodMinDays * MS_PER_GAME_DAY - 1 && m.until_ms - t <= economy.TUNING.moodMaxDays * MS_PER_GAME_DAY + 1, "duration within range"); }
      }
    }
  }
  const rate = starts / (eligible * days);
  assert.ok(rate > 0.02 && rate < 0.04, `mood start rate per town-game-day should be near ${saved.moodPerDay}, got ${rate.toFixed(4)}`);
  assert.deepEqual([...kinds].sort(), ["boom", "bust"], "both kinds happen");
  assert.ok([...boomtownKinds].every((k) => k === "bust"), "a boomtown can only go bust");

  // onset, with a random source that always rolls "yes", the lowest kind roll and the shortest length:
  // ordinary towns boom for 4 game-days, boomtowns can only go bust, and a bust empties the shelves at once
  economy.TUNING.moodPerDay = 0.03;
  const calm = makeState({ lastTick_ms: 10_000_000, market_ms: 10_000_000 });
  const control = makeState({ lastTick_ms: 10_000_000, market_ms: 10_000_000 });
  const T1 = 10_000_000 + STEP_MS;
  economy.tick(calm, T1, () => 0);
  economy.tick(control, T1, () => 0.999);
  assert.equal(calm.towns[TOWN].mood.kind, "boom");
  assert.equal(calm.towns[TOWN].mood.until_ms, T1 + economy.TUNING.moodMinDays * MS_PER_GAME_DAY);
  assert.equal(calm.towns.deadwood.mood.kind, "bust", "a boomtown can only go bust");
  assert.equal(control.towns[TOWN].mood, undefined, "no roll, no mood");
  assert.ok(sum(calm.towns.deadwood.stock) < sum(control.towns.deadwood.stock) * 0.6, "bust onset: the shelves drop at once");
  assert.equal(statusMod.townStatus(calm, "deadwood", T1), "bust");

  Object.assign(economy.TUNING, saved);
  economy.TUNING.marketStepMs = 0;
  console.log(`moods OK: boom x${bb.toFixed(2)}/x${bs.toFixed(2)}, bust x${ub.toFixed(2)}/x${us.toFixed(2)}, start rate ${rate.toFixed(3)}`);
}


// ---- the last unit: what the screen calls "for sale" is exactly what trade() will sell ----
{
  const st = makeState({ cash: 5000 });
  const w = st.wagons[0]; w.location = "deadwood"; w.trip = null;
  st.towns.deadwood.stock.iron_ore = 1.0;
  assert.equal(economy.trade(st, "w1", "deadwood", "iron_ore", 1).ok, true, "exactly one unit can be bought");
  st.towns.deadwood.stock.iron_ore = 0.6;
  assert.equal(economy.trade(st, "w1", "deadwood", "iron_ore", 1).error, "INSUFFICIENT_STOCK", "0.6 is not a whole unit");
  st.towns.deadwood.stock.iron_ore = 1.7;
  assert.equal(economy.trade(st, "w1", "deadwood", "iron_ore", 1).ok, true, "1.7 sells one");
  assert.equal(economy.trade(st, "w1", "deadwood", "iron_ore", 1).error, "INSUFFICIENT_STOCK", "and 0.7 is left");
  const { units } = await import("../src/ui/fmt.js");
  for (const q of [0, 0.4, 0.6, 0.99, 1, 1.7, 5.5]) assert.equal(units(q), Math.floor(q), `screen shows ${q} as ${Math.floor(q)}`);
  console.log("whole units OK");
}
