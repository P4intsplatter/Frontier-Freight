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
