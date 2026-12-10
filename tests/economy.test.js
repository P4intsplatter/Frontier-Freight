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
economy.TUNING.volume = 1; // the engine tests below were written around unit-size markets; market depth has its own test at the end
economy.TUNING.marketStepMs = 0; // the engine tests below assume the market moves on every tick; the step has its own tests at the end

function makeState(allOverrides = {}) {
  const { cash = 1000, ...overrides } = allOverrides; // money rides on the wagon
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
        cash,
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
  assert.equal(state.wagons[0].cash, 5000 - buyRes.cost);
  assert.equal(state.towns.deadwood.stock.iron_ore, 18);
  assert.equal(state.wagons[0].cargo.iron_ore, 2);

  const sellRes = economy.trade(state, "w1", "deadwood", "iron_ore", -1);
  assert.equal(sellRes.ok, true);
  assert.ok(sellRes.cost < 0);
  assert.equal(state.wagons[0].cash, 5000 - buyRes.cost + Math.abs(sellRes.cost));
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


// ---- market depth: at the shipped market size a player can trade a few units without wrecking the price ----
{
  const { MARKET_VOLUME } = await import("../src/config.js");
  const statusMod = await import("../src/status.js");
  statusMod.init({ towns: JSON.parse(fs.readFileSync(path.join(dataDir, "towns.json"), "utf8")) });
  const saved = { ...economy.TUNING };
  Object.assign(economy.TUNING, { volume: MARKET_VOLUME, marketStepMs: 0, moodPerDay: 0, shockPerDay: 0 });
  const st = makeState({ lastTick_ms: 10_000_000 });
  for (const [t, g] of Object.entries(economyData)) {
    for (const id of Object.keys(g)) st.towns[t].stock[id] = (g[id].prod + g[id].cons) * 3 * MARKET_VOLUME;
  }
  let t = st.lastTick_ms;
  for (let d = 0; d < 80; d++) { t += MS_PER_GAME_DAY; economy.tick(st, t, () => 0.999); }
  const rows = [];
  for (const [town, g] of Object.entries(economyData)) {
    for (const id of Object.keys(g)) {
      const s0 = st.towns[town].stock[id] || 0;
      const sell0 = economy.getPrice(st, town, id, "sell");
      const dumped = structuredClone(st); dumped.towns[town].stock[id] = s0 + 5;
      rows.push({ s: s0, drop: economy.getPrice(dumped, town, id, "sell") / sell0 - 1 });
    }
  }
  const median = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const medStock = median(rows.map((r) => r.s)), medDrop = median(rows.map((r) => r.drop));
  const thin = rows.filter((r) => r.s < 5).length / rows.length;
  assert.equal(MARKET_VOLUME, 5, "shipped market size (change on purpose, with a playtest)");
  assert.ok(medStock >= 8, `median shelf should hold 8+ units, got ${medStock.toFixed(1)}`);
  assert.ok(thin <= 0.4, `at most 40% of markets under 5 for sale, got ${(thin * 100).toFixed(0)}%`);
  assert.ok(medDrop > -0.2, `selling 5 units should drop the sell price under 20% (median), got ${(medDrop * 100).toFixed(0)}%`);
  Object.assign(economy.TUNING, saved);
  economy.TUNING.volume = 1; economy.TUNING.marketStepMs = 0;
  console.log(`market depth OK: median shelf ${medStock.toFixed(1)}, ${(thin * 100).toFixed(0)}% under 5, selling 5 moves the sell price ${(medDrop * 100).toFixed(0)}%`);
}

// ---- sell-price hold: the first sale of a good fixes its quote for 40 / 10 / 4 units by price tier ----
{
  const saved = { ...economy.TUNING };
  Object.assign(economy.TUNING, { volume: 1, marketStepMs: STEP_MS, holdPrices: true });
  const T = economy.TUNING;

  // tiers
  assert.equal(economy.holdAllowance(1), 40);
  assert.equal(economy.holdAllowance(19), 40, "under $20 holds 40 units");
  assert.equal(economy.holdAllowance(20), 10, "$20 is in the middle tier");
  assert.equal(economy.holdAllowance(100), 10, "$100 is still the middle tier");
  assert.equal(economy.holdAllowance(101), 4, "over $100 holds 4 units");

  // find one good in each tier among the real prices
  const probe = makeState();
  const found = {};
  for (const [town, g] of Object.entries(economyData)) {
    for (const id of Object.keys(g)) {
      const q = economy.getPrice(probe, town, id, "sell");
      const tier = q < 20 ? "cheap" : q <= 100 ? "mid" : "dear";
      if (!found[tier] && q > (tier === "cheap" ? 3 : 0)) found[tier] = { town, id, q };
    }
  }
  assert.ok(found.cheap && found.mid && found.dear, "the data has goods in all three price tiers");

  const sellerState = (f, qty) => {
    const st = makeState({ cash: 0 });
    const w = st.wagons[0]; w.location = f.town; w.trip = null; w.cargo = { [f.id]: qty };
    return st;
  };

  for (const tier of ["cheap", "mid", "dear"]) {
    const f = found[tier], A = economy.holdAllowance(f.q);
    const st = sellerState(f, A + 5);
    const quote = economy.getPrice(st, f.town, f.id, "sell");
    const stock0 = st.towns[f.town].stock[f.id];

    // one unit at a time, every unit inside the allowance pays the same and the quote never moves
    let cash = 0;
    for (let i = 0; i < A; i++) {
      assert.equal(economy.trade(st, "w1", f.town, f.id, -1).ok, true);
      assert.equal(st.wagons[0].cash - cash, quote, `${tier}: unit ${i + 1} of ${A} pays the held quote`);
      cash = st.wagons[0].cash;
      assert.equal(economy.getPrice(st, f.town, f.id, "sell"), i + 1 < A ? quote : economy.getPrice(st, f.town, f.id, "sell"));
    }
    assert.equal(st.towns[f.town].stock[f.id], stock0 + A, "the units still go onto the town's shelves");
    // the next unit is outside the hold: the market has absorbed them all, so it pays less
    const after = economy.getPrice(st, f.town, f.id, "sell");
    assert.ok(after < quote, `${tier}: price drops once the allowance is used up (${after} < ${quote})`);
    assert.equal(economy.trade(st, "w1", f.town, f.id, -1).ok, true);
    assert.equal(st.wagons[0].cash - cash, after, `${tier}: unit ${A + 1} pays the dropped price`);
  }

  // a lot that straddles the limit is priced in two parts
  {
    const f = found.dear, A = economy.holdAllowance(f.q);
    const st = sellerState(f, A + 3);
    const quote = economy.getPrice(st, f.town, f.id, "sell");
    const probeSt = structuredClone(st);
    probeSt.towns[f.town].stock[f.id] += A; // what the market looks like once the held units are on its shelves
    const dropped = economy.getPrice(probeSt, f.town, f.id, "sell");
    assert.equal(economy.trade(st, "w1", f.town, f.id, -(A + 3)).ok, true);
    assert.equal(st.wagons[0].cash, Math.round(quote * A + dropped * 3), "held part at the quote, the rest at the dropped price");
    assert.ok(st.wagons[0].cash < quote * (A + 3));
  }

  // a hold is per good: selling one good does not freeze another
  {
    const f = found.mid;
    const other = Object.keys(economyData[f.town]).find((g) => g !== f.id);
    const st = sellerState(f, 3);
    economy.trade(st, "w1", f.town, f.id, -1);
    assert.equal(st.towns[f.town].lock[other], undefined);
    assert.ok(st.towns[f.town].lock[f.id].left === economy.holdAllowance(f.q) - 1);
  }

  // buying is not held
  {
    const f = found.cheap;
    const st = makeState({ cash: 100000 });
    const w = st.wagons[0]; w.location = f.town; w.trip = null;
    const p0 = economy.getPrice(st, f.town, f.id, "buy");
    assert.equal(economy.trade(st, "w1", f.town, f.id, 5).ok, true);
    assert.ok(economy.getPrice(st, f.town, f.id, "buy") >= p0, "buy price follows stock as before");
    assert.equal(st.towns[f.town].lock, undefined, "buying starts no hold");
  }

  // the hold ends when the wagon leaves (unless another of your wagons is still in town) and at a market step
  {
    const f = found.mid, A = economy.holdAllowance(f.q);
    const st = sellerState(f, A);
    economy.trade(st, "w1", f.town, f.id, -1);
    assert.ok(st.towns[f.town].lock);
    st.wagons.push({ uid: "w2", type_id: "buckboard", hp: 80, guards: 0, cargo: {}, location: f.town, trip: null });
    st.wagons[0].location = null; st.wagons[0].trip = { from: f.town, to: "x", depart_ms: 0, eta_ms: 1e12, events: [] };
    economy.releaseLock(st, f.town);
    assert.ok(st.towns[f.town].lock, "another wagon is still here: the hold stays");
    st.wagons[1].location = null; st.wagons[1].trip = st.wagons[0].trip;
    economy.releaseLock(st, f.town);
    assert.equal(st.towns[f.town].lock, undefined, "nobody left in town: the hold ends");

    const st2 = sellerState(f, A);
    st2.lastTick_ms = 10_000_000; st2.market_ms = 10_000_000;
    economy.trade(st2, "w1", f.town, f.id, -1);
    economy.tick(st2, 10_000_000 + 1000, mulberry32(1));
    assert.ok(st2.towns[f.town].lock, "no hold ended before the market steps");
    economy.tick(st2, 10_000_000 + STEP_MS, mulberry32(1));
    assert.equal(st2.towns[f.town].lock, undefined, "a market step ends every hold");
  }

  // travel.startTrip releases it for real
  {
    const travel = await import("../src/travel.js");
    const townsList = JSON.parse(fs.readFileSync(path.join(dataDir, "towns.json"), "utf8"));
    const wagonsList = JSON.parse(fs.readFileSync(path.join(dataDir, "wagons.json"), "utf8"));
    travel.init({ towns: townsList, wagons: wagonsList });
    const f = found.cheap;
    const st = sellerState(f, 5);
    economy.trade(st, "w1", f.town, f.id, -1);
    assert.ok(st.towns[f.town].lock);
    const dest = townsList.find((t) => t.id !== f.town).id;
    assert.equal(travel.startTrip(st, "w1", dest, st.lastTick_ms).ok, true);
    assert.equal(st.towns[f.town].lock, undefined, "leaving ends the hold");
    // and the town's price now reflects what was dumped on it
    st.wagons[0].location = f.town; st.wagons[0].trip = null;
  }

  // the hold survives a save and load
  {
    const f = found.mid;
    const st = sellerState(f, 2);
    economy.trade(st, "w1", f.town, f.id, -1);
    const { migrate } = await import("../src/state.js");
    const m = migrate(JSON.parse(JSON.stringify(st)));
    assert.deepEqual(m.towns[f.town].lock[f.id], st.towns[f.town].lock[f.id]);
  }

  Object.assign(economy.TUNING, saved);
  economy.TUNING.volume = 1; economy.TUNING.marketStepMs = 0;
  console.log(`sell hold OK: cheap ${found.cheap.id} $${found.cheap.q}, mid ${found.mid.id} $${found.mid.q}, dear ${found.dear.id} $${found.dear.q}`);
}

// ---- tax on big dealings and the bank run ----
{
  const saved = { ...economy.TUNING };
  Object.assign(economy.TUNING, { volume: 1, marketStepMs: STEP_MS, holdPrices: false }); // hold off: these checks are about dollars, not quotes
  const T = economy.TUNING;
  const expectTax = (prev, gross) => {
    let tax = 0;
    T.taxTiers.forEach((t, i) => {
      const hi = i + 1 < T.taxTiers.length ? T.taxTiers[i + 1].over : Infinity;
      const a = Math.max(prev, t.over), b = Math.min(prev + gross, hi);
      if (b > a) tax += (b - a) * t.rate;
    });
    return Math.round(tax);
  };
  assert.deepEqual(T.taxTiers.map((t) => t.over), [2000, 5000, 10000], "tax lines at $2k, $5k, $10k");
  assert.equal(T.bankRunOver, 25000, "the bank fails past $25k");

  const TOWN = "deadwood", GOOD = "silver_bullion"; // a dear good: a few units are worth thousands
  const seller = (qty, prev = 0) => {
    const st = makeState({ cash: 0 });
    const w = st.wagons[0]; w.location = TOWN; w.trip = null; w.cargo = { [GOOD]: qty };
    st.towns[TOWN].stock[GOOD] = 5;
    if (prev) st.towns[TOWN].deal = { sold: prev };
    return st;
  };

  // brackets: each slice above a line pays that bracket's rate, and nothing below $2,000
  for (const [prev, qty] of [[0, 1], [0, 20], [1900, 6], [4900, 8], [9900, 30], [12000, 25], [19000, 10]]) {
    const st = seller(qty, prev);
    const r = economy.trade(st, "w1", TOWN, GOOD, -qty);
    assert.equal(r.ok, true);
    assert.equal(r.tax, expectTax(prev, r.gross), `tax for ${r.gross} after ${prev}`);
    assert.equal(st.wagons[0].cash, r.gross - r.tax, "you are paid the gross minus the tax");
    assert.equal(r.cost, -(r.gross - r.tax));
    assert.equal(st.towns[TOWN].deal.sold, prev + r.gross, "the visit total counts the gross");
    assert.equal(r.bankRun, undefined, "no bank run below the line");
  }
  assert.equal(economy.trade(seller(1), "w1", TOWN, GOOD, -1).tax, 0, "a small sale pays nothing");
  assert.ok(economy.trade(seller(25, 12000), "w1", TOWN, GOOD, -25).tax > 0);

  // splitting into lots does not dodge it: the visit total is what counts
  {
    const whole = seller(30);
    const rw = economy.trade(whole, "w1", TOWN, GOOD, -30);
    const split = seller(30);
    let gross = 0, tax = 0;
    for (let i = 0; i < 30; i++) { const r = economy.trade(split, "w1", TOWN, GOOD, -1); gross += r.gross; tax += r.tax; }
    assert.ok(rw.tax > 0 && tax > 0, "big enough to be taxed");
    assert.ok(Math.abs(tax - expectTax(0, gross)) <= 30, "30 single sales pay the same brackets (rounding aside)");
    assert.ok(Math.abs(split.towns[TOWN].deal.sold - gross) === 0);
  }

  // dealStatus: where you stand
  {
    const st = seller(1);
    st.towns[TOWN].deal = { sold: 0 };
    assert.deepEqual(economy.dealStatus(st, TOWN), { sold: 0, rate: 0, next: 2000, bankAt: 25000 });
    st.towns[TOWN].deal.sold = 2000;
    assert.deepEqual(economy.dealStatus(st, TOWN), { sold: 2000, rate: T.taxTiers[0].rate, next: 5000, bankAt: 25000 });
    st.towns[TOWN].deal.sold = 12000;
    assert.deepEqual(economy.dealStatus(st, TOWN), { sold: 12000, rate: T.taxTiers[2].rate, next: null, bankAt: 25000 });
    assert.equal(economy.dealStatus(st, "nowhere").sold, 0);
  }

  // the bank run: crossing $25,000 in one visit
  {
    const st = seller(6, 24990);
    st.lastTick_ms = 5_000_000;
    st.wagons[0].cargo = { [GOOD]: 6, hard_tack: 9, cornmeal: 1 };
    st.wagons.push({ uid: "w2", type_id: "buckboard", hp: 80, guards: 0, cargo: { cornmeal: 7 }, location: TOWN, trip: null });
    st.wagons.push({ uid: "w3", type_id: "buckboard", hp: 80, guards: 0, cargo: { cornmeal: 7 }, location: null, trip: { from: TOWN, to: "x", depart_ms: 0, eta_ms: 9e15, events: [] } });
    const before = structuredClone(st);
    // a preview on a copy changes nothing
    const pv = economy.trade(structuredClone(st), "w1", TOWN, GOOD, -1);
    assert.ok(pv.bankRun, "selling one unit crosses the line");
    assert.deepEqual(st, before, "the preview was made on a copy");

    const r = economy.trade(st, "w1", TOWN, GOOD, -1);
    assert.ok(r.bankRun);
    // half of every stack (rounded up) on every wagon of yours in town, none on the one on the road
    assert.equal(st.wagons[0].cargo[GOOD], 5 - Math.ceil(5 / 2));
    assert.equal(st.wagons[0].cargo.hard_tack, 9 - 5);
    assert.equal(st.wagons[0].cargo.cornmeal, undefined, "a single unit is lost whole");
    assert.equal(st.wagons[1].cargo.cornmeal, 7 - 4);
    assert.equal(st.wagons[2].cargo.cornmeal, 7, "the wagon on the road is not in town");
    assert.equal(r.bankRun.units, 3 + 5 + 1 + 4);
    assert.equal(r.bankRun.lost.cornmeal, 5);
    // the town goes bust, and you are told in the log
    assert.equal(st.towns[TOWN].mood.kind, "bust");
    assert.ok(st.towns[TOWN].mood.until_ms > st.lastTick_ms);
    assert.ok(st.log.some((l) => /bank/i.test(l) && /looted/.test(l)));
    // it happens once per visit
    const again = economy.trade(st, "w1", TOWN, GOOD, -1);
    assert.equal(again.bankRun, undefined, "the bank only fails once");
    // exactly at the line counts; one dollar short does not
    const exact = seller(1, 25000 - 1);
    const rr = economy.trade(exact, "w1", TOWN, GOOD, -1);
    assert.ok(rr.gross >= 1 && rr.bankRun, "any sale that reaches the line triggers it");
    const short = seller(1, 20000);
    assert.equal(economy.trade(short, "w1", TOWN, GOOD, -1).bankRun, undefined);
  }

  // the visit ends when your last wagon leaves, or at a market step
  {
    const st = seller(2);
    economy.trade(st, "w1", TOWN, GOOD, -1);
    assert.ok(st.towns[TOWN].deal);
    st.wagons.push({ uid: "w2", type_id: "buckboard", hp: 80, guards: 0, cargo: {}, location: TOWN, trip: null });
    st.wagons[0].location = null; st.wagons[0].trip = { from: TOWN, to: "x", depart_ms: 0, eta_ms: 9e15, events: [] };
    economy.releaseLock(st, TOWN);
    assert.ok(st.towns[TOWN].deal, "another wagon is still here");
    st.wagons[1].location = null; st.wagons[1].trip = st.wagons[0].trip;
    economy.releaseLock(st, TOWN);
    assert.equal(st.towns[TOWN].deal, undefined, "everyone left: the visit's total resets");

    const st2 = seller(2);
    st2.lastTick_ms = 10_000_000; st2.market_ms = 10_000_000;
    economy.trade(st2, "w1", TOWN, GOOD, -1);
    economy.tick(st2, 10_000_000 + 1000, mulberry32(1));
    assert.ok(st2.towns[TOWN].deal, "not before the market steps");
    economy.tick(st2, 10_000_000 + STEP_MS, mulberry32(1));
    assert.equal(st2.towns[TOWN].deal, undefined, "a market step resets it");
  }

  // saved with the game
  {
    const { migrate } = await import("../src/state.js");
    const st = seller(3);
    economy.trade(st, "w1", TOWN, GOOD, -1);
    assert.deepEqual(migrate(JSON.parse(JSON.stringify(st))).towns[TOWN].deal, st.towns[TOWN].deal);
  }

  Object.assign(economy.TUNING, saved);
  economy.TUNING.volume = 1; economy.TUNING.marketStepMs = 0;
  console.log("tax and bank run OK");
}

// ---- melodeons in bust towns: never more than 5, and still cheap ----
{
  const { MARKET_VOLUME } = await import("../src/config.js");
  const statusMod = await import("../src/status.js");
  statusMod.init({ towns: JSON.parse(fs.readFileSync(path.join(dataDir, "towns.json"), "utf8")) });
  const saved = { ...economy.TUNING };
  Object.assign(economy.TUNING, { volume: MARKET_VOLUME, marketStepMs: 0, moodPerDay: 0, shockPerDay: 0 });
  const GOOD = "parlor_organs";
  assert.deepEqual(economy.TUNING.bustStockCap, { parlor_organs: 5 }, "the cap is 5 melodeons");

  const settle = (kind) => {
    const st = makeState({ lastTick_ms: 10_000_000 });
    for (const [t, g] of Object.entries(economyData)) {
      st.towns[t].stock = Object.fromEntries(Object.keys(g).map((id) => [id, (g[id].prod + g[id].cons) * 3 * MARKET_VOLUME]));
      if (kind) st.towns[t].mood = { kind, until_ms: 1e15 };
    }
    let t = st.lastTick_ms;
    for (let d = 0; d < 80; d++) { t += MS_PER_GAME_DAY; economy.tick(st, t, () => 0.999); }
    return st;
  };
  const normal = settle(null), bust = settle("bust"), boom = settle("boom");
  const towns = Object.keys(economyData).filter((t) => economyData[t][GOOD]);
  assert.ok(towns.length >= 10, "many towns deal in melodeons");
  let maxNormal = 0;
  for (const t of towns) {
    assert.ok(bust.towns[t].stock[GOOD] <= 5, `${t}: ${bust.towns[t].stock[GOOD]} melodeons in a bust town`);
    assert.ok(bust.towns[t].stock[GOOD] >= 3, `${t}: a bust town still has some to sell`);
    maxNormal = Math.max(maxNormal, normal.towns[t].stock[GOOD], boom.towns[t].stock[GOOD]);
    // still cheap: the cap limits how many, not how cheap
    assert.ok(economy.getPrice(bust, t, GOOD, "buy") < economy.getPrice(normal, t, GOOD, "buy") * 0.75, `${t}: bust melodeons stay cheap`);
  }
  assert.ok(maxNormal > 5, "normal and boom towns are not capped");
  // the cap is for melodeons only: other luxuries still pile up in a bust
  const otherLux = Object.keys(economyData).filter((t) => economyData[t].pocket_watches).map((t) => bust.towns[t].stock.pocket_watches);
  assert.ok(Math.max(...otherLux) > 5, "watches are not capped");

  // when a bust begins the shelf drops to the cap at once, and a bank run does too
  const calm = makeState({ lastTick_ms: 10_000_000, market_ms: 10_000_000 });
  calm.towns.deadwood.stock[GOOD] = 60;
  economy.TUNING.marketStepMs = STEP_MS;
  economy.TUNING.moodPerDay = saved.moodPerDay; // moods were switched off for the equilibrium checks above
  economy.tick(calm, 10_000_000 + STEP_MS, () => 0); // rolls "yes": boomtowns can only go bust
  assert.equal(calm.towns.deadwood.mood.kind, "bust");
  assert.ok(calm.towns.deadwood.stock[GOOD] <= 5, "bust onset clamps to the cap");
  const bank = makeState({ lastTick_ms: 5_000_000 });
  bank.towns.yankton.stock[GOOD] = 40;
  const w = bank.wagons[0]; w.location = "yankton"; w.trip = null; w.cargo = { silver_bullion: 3 };
  bank.towns.yankton.deal = { sold: 24990 };
  economy.TUNING.holdPrices = false;
  assert.ok(economy.trade(bank, "w1", "yankton", "silver_bullion", -1).bankRun);
  assert.ok(bank.towns.yankton.stock[GOOD] <= 5, "a bank run bust clamps too");

  Object.assign(economy.TUNING, saved);
  economy.TUNING.volume = 1; economy.TUNING.marketStepMs = 0;
  console.log(`melodeon cap OK: ${towns.length} towns, bust stock <= 5, still cheap`);
}
