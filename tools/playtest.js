// tools/playtest.js: a bot that plays Frontier Freight through the real engine modules, for balance checks.
//
//   node tools/playtest.js                          default: 12 game-hours, 5 seeds, every strategy
//   node tools/playtest.js --hours 24 --seeds 3 --strategy trader
//   node tools/playtest.js --strategy casual --hours 72     a 15-minute session every 4 hours (6 a day, 90 minutes of play)
//   node tools/playtest.js --json                   machine-readable output
//   node tools/playtest.js --tune '{"economy":{"priceMax":1.6},"awards":{"payoutPerBargainXp":40}}'   try balance numbers without editing files
//
// "Hours" are real wall-clock hours of play at the current GAME_MIN_PER_REAL_SEC. The bot decides instantly and
// never misclicks, so continuous strategies show the fastest possible pace; "casual" is closer to a real player.
// This file mirrors the glue in src/main.js (event firing, landing, XP, desertion). If main.js changes how
// the engine is driven, change processTrips() here too.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { GAME_MIN_PER_REAL_SEC, mulberry32 } from '../src/config.js';
import * as stateMod from '../src/state.js';
import * as economy from '../src/economy.js';
import * as travel from '../src/travel.js';
import * as events from '../src/events.js';
import * as combat from '../src/combat.js';
import * as progression from '../src/progression.js';
import * as contracts from '../src/contracts.js';
import * as awards from '../src/awards.js';
import * as repair from '../src/repair.js';
import * as status from '../src/status.js';
import * as mishaps from '../src/mishaps.js';
import * as purse from '../src/purse.js';
import * as fleet from '../src/fleet.js';
import * as guards from '../src/guards.js';

const T0 = 1_700_000_000_000;
const MIN = 60_000;
const DATA_FILES = ['towns', 'goods', 'economy', 'wagons', 'events', 'contracts', 'skills', 'flavor', 'mishaps'];
const CONTRACT_REFRESH_MS = 60_000;

export const STRATEGIES = {
  trader:   { combat: 'smart',   hireGuards: true,  maxWagons: 6, minMarginRatio: 0.8, session: null },
  cautious: { combat: 'pay',     hireGuards: false, maxWagons: 6, minMarginRatio: 0.8, session: null },
  fighter:  { combat: 'fight',   hireGuards: true,  maxWagons: 6, minMarginRatio: 0.8, session: null },
  casual:   { combat: 'smart',   hireGuards: true,  maxWagons: 3, minMarginRatio: 0.8, session: { everyMs: 4 * 60 * MIN, lengthMs: 15 * MIN } },
};

export function loadData(dir = new URL('../data/', import.meta.url)) {
  const data = {};
  for (const n of DATA_FILES) data[n] = JSON.parse(fs.readFileSync(new URL(`${n}.json`, dir), 'utf8'));
  return data;
}

export function initEngine(data) {
  for (const m of [stateMod, economy, travel, events, combat, progression, contracts, repair, status, guards, mishaps, fleet]) m.init(data);
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
const round = (x, d = 0) => { const k = 10 ** d; return Math.round(x * k) / k; };

/** Play one game. Returns a report with checkpoints, milestones and counters. */
export function simulate({ data, seed = 1, hours = 12, strategy = 'trader', checkpointMin = 30, trace = null }) {
  const strat = typeof strategy === 'string' ? STRATEGIES[strategy] : strategy;
  const name = typeof strategy === 'string' ? strategy : 'custom';
  const state = stateMod.newGame(seed);
  const rng = mulberry32(seed * 31 + 7);
  const estRng = mulberry32(seed * 131 + 11);
  const goodsById = new Map(data.goods.map((g) => [g.id, g]));
  const wagonDefs = new Map(data.wagons.map((w) => [w.id, w]));
  const towns = data.towns;
  const endMs = T0 + hours * 3600_000;
  let t = T0;
  let lastContractRefresh = T0;

  const C = {
    trips: 0, miles: 0, sold: 0, bought: 0, tradeProfit: 0, contractIncome: 0, contractsDone: 0,
    fights: 0, won: 0, lost: 0, fled: 0, paid: 0, payoffSpend: 0, lootCash: 0, cargoLostValue: 0,
    repairSpend: 0, guardSpend: 0, wagonSpend: 0, desertions: 0, guardsHired: 0, idleMs: 0, softlockMs: 0,
    events: 0, weatherEvents: 0, taxPaid: 0, mishaps: 0, mishapUnits: 0, bankRuns: 0,
  };
  const milestones = {};
  const mark = (key) => { if (milestones[key] === undefined) milestones[key] = round((t - T0) / 3600_000, 2); };
  const routePairs = new Map();
  const checkpoints = [];
  let lastNet = null;

  const priceCache = { at: -1, buy: null, sell: null };
  const loadPrices = () => {
    if (priceCache.at === t && priceCache.stamp === state.lastTick_ms) return;
    priceCache.at = t; priceCache.stamp = state.lastTick_ms;
    priceCache.buy = new Map(); priceCache.sell = new Map();
    for (const tn of towns) {
      const b = [], s = [];
      for (const g of data.goods) {
        b.push(economy.getPrice(state, tn.id, g.id, 'buy'));
        s.push(economy.getPrice(state, tn.id, g.id, 'sell'));
      }
      priceCache.buy.set(tn.id, b); priceCache.sell.set(tn.id, s);
    }
  };
  const goodIdx = new Map(data.goods.map((g, i) => [g.id, i]));
  const stockOf = (townId, gid) => Math.floor(Number(state.towns[townId]?.stock?.[gid]) || 0);
  const cargoWeight = (w) => Object.entries(w.cargo || {}).reduce((s, [gid, q]) => s + q * (goodsById.get(gid)?.weight || 0), 0);
  const cargoValue = (w) => repair.cargoValue(w);
  const netWorth = () => {
    let n = purse.totalCash(state);
    for (const w of state.wagons) n += (wagonDefs.get(w.type_id)?.cost || 0) + cargoValue(w) + (w.guards || 0) * guards.GUARD_COST;
    return n;
  };

  // Money rides on each wagon. Like a player would, the bot evens out the money between wagons parked in the same town
  // before one of them sets off, so no wagon sits broke next to a rich one.
  function shareMoney(w) {
    const here = purse.TUNING.requireTogether ? state.wagons.filter((x) => x.location === w.location && !x.trip) : state.wagons;
    if (here.length < 2) return;
    for (const x of here) if (x !== w) purse.transfer(state, x.uid, w.uid, purse.cashOf(x));
    const share = Math.floor(purse.cashOf(w) / here.length);
    for (const x of here) if (x !== w && share > 0) purse.transfer(state, w.uid, x.uid, share);
  }

  // ---------- trip maths (same formula as travel.startTrip) ----------
  const tripMs = (w, toId) => {
    const miles = travel.distanceMiles(w.location, toId);
    const terrain = towns.find((x) => x.id === toId).terrain;
    const mph = travel.speedFor(state, w.uid, terrain);
    return Math.max(1000, Math.round(((miles / mph) * 60 * 1000) / GAME_MIN_PER_REAL_SEC));
  };

  // ---------- market planning ----------
  // Best cargo to load at A for a sale at D: greedy by margin per pound.
  function bestFill(A, D, capLbs, cash, reserveUnits = null) {
    loadPrices();
    const buy = priceCache.buy.get(A), sell = priceCache.sell.get(D);
    const items = [];
    for (let i = 0; i < data.goods.length; i++) {
      const g = data.goods[i];
      const stock = stockOf(A, g.id) - (reserveUnits?.[g.id] || 0);
      const margin = sell[i] - buy[i];
      if (margin > 0 && stock >= 1) items.push({ g, i, margin, stock, buy: buy[i], density: margin / g.weight });
    }
    items.sort((a, b) => b.density - a.density);
    let cap = capLbs, cashLeft = cash, profit = 0, cost = 0;
    const load = [];
    for (const it of items) {
      const units = Math.min(it.stock, Math.floor(cap / it.g.weight), Math.floor(cashLeft / it.buy));
      if (units < 1) continue;
      load.push({ gid: it.g.id, qty: units });
      cap -= units * it.g.weight; cashLeft -= units * it.buy; profit += units * it.margin; cost += units * it.buy;
    }
    return { profit, cost, load };
  }

  function planRoute(w) {
    loadPrices();
    const A = w.location;
    const def = wagonDefs.get(w.type_id);
    const cap = def.capacity - cargoWeight(w);
    const maxMs = 20 * MIN;
    let best = null;
    const dests = towns.filter((d) => d.id !== A).map((d) => ({ d, ms: tripMs(w, d.id) })).filter((x) => x.ms <= maxMs);

    const consider = (D, ms, direct) => {
      const afterCash = purse.cashOf(w) - direct.cost + direct.profit + (direct.reward || 0);
      // one step of lookahead: the best follow-up trip from D with the cash we expect to have
      let follow = { profit: 0, ms: 0 };
      for (const e of towns) {
        if (e.id === D.id) continue;
        const m2 = Math.max(1000, Math.round(((travel.distanceMiles(D.id, e.id) / travel.speedFor(state, w.uid, e.terrain)) * 60 * 1000) / GAME_MIN_PER_REAL_SEC));
        if (m2 > maxMs) continue;
        const f = bestFill(D.id, e.id, def.capacity, afterCash);
        if (f.profit / (m2 + 20_000) > follow.profit / (follow.ms + 20_000)) follow = { profit: f.profit, ms: m2 };
      }
      const total = direct.profit + (direct.reward || 0) - (direct.contractCost || 0) + 0.8 * follow.profit;
      const rate = total / (ms + 0.8 * follow.ms + 20_000);
      if (!best || rate > best.rate) best = { rate, D, ms, direct };
    };

    for (const { d, ms } of dests) {
      const f = bestFill(A, d.id, cap, purse.cashOf(w));
      if (f.profit > 0) consider(d, ms, f);
    }

    // contracts: buy the contract good here, deliver it there, fill the rest of the wagon with trade goods
    const view = contracts.view(state, t);
    if (view.active.length < 5) {
      for (const c of view.available) {
        if (c.locked) continue;
        const raw = state.contracts.available.find((x) => x.id === c.id);
        const g = goodsById.get(raw.goodId);
        const need = raw.qty * g.weight;
        if (need > cap || stockOf(A, raw.goodId) < raw.qty) continue;
        const unit = priceCache.buy.get(A)[goodIdx.get(raw.goodId)];
        const cCost = unit * raw.qty;
        if (cCost > purse.cashOf(w)) continue;
        const toTown = towns.find((x) => x.id === raw.toId);
        if (raw.toId === A) continue;
        const ms = tripMs(w, raw.toId);
        const deadlineMs = raw.deadlineDays != null ? (raw.deadlineDays * 1440 * 1000) / GAME_MIN_PER_REAL_SEC : Infinity;
        if (ms > deadlineMs * 0.85 || ms > maxMs) continue;
        const fill = bestFill(A, raw.toId, cap - need, purse.cashOf(w) - cCost, { [raw.goodId]: raw.qty });
        consider(toTown, ms, { profit: fill.profit, cost: fill.cost + cCost, load: fill.load, reward: raw.reward, contractCost: cCost, contractId: raw.id, contractGood: { gid: raw.goodId, qty: raw.qty } });
      }
    }
    return best;
  }

  // ---------- actions at a town ----------
  // The market screen re-prices after every tap (lots of at most 25), so a player feels price impact.
  // The bot buys one unit per call and stops once the price eats the margin, like a very patient player.
  const buyUnits = (w, gid, qty, destId) => {
    let got = 0;
    for (let i = 0; i < qty; i++) {
      const p = economy.getPrice(state, w.location, gid, 'buy');
      const s = destId ? economy.getPrice(state, destId, gid, 'sell') : Infinity;
      if (destId && p > s * strat.minMarginRatio) break; // the margin is gone
      const r = economy.trade(state, w.uid, w.location, gid, 1);
      if (!r.ok) break;
      C.bought += r.cost; got++;
    }
    return got;
  };

  function sellAll(w) {
    for (const [gid, qty] of Object.entries({ ...w.cargo })) {
      for (let i = 0; i < qty; i++) {
        // a sensible player stops before the sale that would break the town's bank, and sells the rest elsewhere
        const next = economy.getPrice(state, w.location, gid, 'sell');
        if (economy.dealStatus(state, w.location).sold + next >= economy.TUNING.bankRunOver) return;
        const r = economy.trade(state, w.uid, w.location, gid, -1);
        if (!r.ok) break;
        C.taxPaid += r.tax || 0;
        if (r.bankRun) C.bankRuns++;
        C.sold += -r.cost;
        awards.forSale(state, -r.cost);
      }
    }
  }

  function deliverContracts(w) {
    for (const c of [...state.contracts.active]) {
      if (c.toId !== w.location) continue;
      const r = contracts.deliver(state, w.uid, c.id, t);
      if (r.ok) {
        C.contractIncome += r.reward; C.contractsDone++;
        awards.forDelivery(state, r.reward);
        mark('first_contract');
      }
    }
  }

  function maintain(w) {
    // repair
    const q = repair.quote(state, w.uid);
    if (q && !q.full) {
      const mustFix = !q.canTravel;
      if ((mustFix || q.hp < q.max * 0.5) && purse.cashOf(w) >= q.cost * (mustFix ? 1 : 4)) {
        const r = repair.repair(state, w.uid);
        if (r.ok) C.repairSpend += r.cost;
      }
    }
    // guards
    if (strat.hireGuards) {
      for (let i = 0; i < 6; i++) {
        const gq = guards.quote(state, w.uid);
        if (!gq || !gq.canHire || purse.cashOf(w) < gq.cost * 3 + 200) break;
        const r = guards.hire(state, w.uid);
        if (r.ok) { C.guardSpend += r.cost; C.guardsHired++; }
      }
    }
    // wagons: add the most expensive unlocked type we do not own yet, while cash stays comfortable
    if (state.wagons.length < strat.maxWagons) {
      const owned = new Set(state.wagons.map((x) => x.type_id));
      const options = data.wagons
        .filter((d) => !owned.has(d.id) && (state.level || 1) >= d.unlock_level && d.cost <= purse.cashOf(w) * 0.6)
        .sort((a, b) => b.cost - a.cost);
      if (options.length) {
        const d = options[0];
        const bought = fleet.buy(state, w.uid, d.id);
        if (bought.ok) {
          C.wagonSpend += d.cost;
          mark(`buy_${d.id}`);
          shareMoney(w); // the new wagon starts with nothing: split what is left
        }
      }
    }
  }

  function depart(w) {
    shareMoney(w);
    deliverContracts(w);
    sellAll(w);
    shareMoney(w); // what the wagons just earned is split too, before the next load is bought
    maintain(w);
    const q = repair.quote(state, w.uid);
    if (q && !q.canTravel) { w.idleUntil = t + 60_000; return 'wait'; } // too damaged: heal for free
    const plan = planRoute(w);
    if (!plan) { w.idleUntil = t + 60_000; return 'idle'; }
    if (plan.direct.contractId) {
      const a = contracts.accept(state, plan.direct.contractId, t);
      if (!a.ok) { w.idleUntil = t + 60_000; return 'idle'; }
      buyUnits(w, plan.direct.contractGood.gid, plan.direct.contractGood.qty, null);
    }
    for (const it of plan.direct.load) buyUnits(w, it.gid, it.qty, plan.D.id);
    const from = w.location;
    if (trace) trace(`t+${round((t - T0) / MIN, 1)}min ${w.uid} ${from} -> ${plan.D.id} load ${JSON.stringify(plan.direct.load)} plannedProfit ${round(plan.direct.profit)} cash ${purse.cashOf(w)}`);
    const r = travel.startTrip(state, w.uid, plan.D.id, t);
    if (!r.ok) { w.idleUntil = t + 60_000; return 'idle'; }
    events.rollEvents(state, w.uid, t, rng);
    mishaps.rollTripMishap(state, w.uid, t, rng);
    C.trips++; C.miles += travel.distanceMiles(from, plan.D.id);
    const key = [from, plan.D.id].sort().join('~');
    const rp = routePairs.get(key) || { n: 0, profit: 0 };
    rp.n++; rp.profit += plan.direct.profit; routePairs.set(key, rp);
    w.idleUntil = 0;
    return 'go';
  }

  // ---------- combat ----------
  function estimateWin(uid, strength) {
    let wins = 0;
    const N = 60;
    for (let i = 0; i < N; i++) {
      let c = combat.startCombat(state, uid, strength, estRng), n = 0;
      while (c.status === 'active' && n++ < 60) c = combat.playerAction(c, c.ammo > 0 ? 'shoot' : 'reload', estRng);
      if (c.status === 'won') wins++;
    }
    return wins / N;
  }

  function fight(w, strength) {
    C.fights++;
    let c = combat.startCombat(state, w.uid, strength, rng);
    const val = cargoValue(w);
    const p = estimateWin(w.uid, strength);
    const lossFrac = Math.min(0.85, 0.35 + 0.08 * strength);
    const expLoss = (1 - p) * (lossFrac * val + 120);
    let mode = 'fight';
    const wc = purse.cashOf(w);
    if (strat.combat === 'pay') mode = wc >= c.payoffCost ? 'pay' : 'flee';
    else if (strat.combat === 'smart') mode = (c.payoffCost < expLoss && wc >= c.payoffCost) ? 'pay' : p < 0.25 ? 'flee' : 'fight';
    let fleeTries = 0, n = 0;
    while (c.status === 'active' && n++ < 80) {
      let a;
      if (mode === 'pay') a = 'payoff';
      else if (mode === 'flee' && fleeTries < 3) { a = 'flee'; fleeTries++; }
      else a = c.ammo > 0 ? 'shoot' : 'reload';
      c = combat.playerAction(c, a, rng);
    }
    const res = combat.resolve(state, w.uid, c);
    awards.forCombat(state, c.status, c.outlawStrength);
    if (c.status === 'won') { C.won++; C.lootCash += res.lootCash; }
    else if (c.status === 'paid') { C.paid++; C.payoffSpend += res.paid; }
    else if (c.status === 'fled') C.fled++;
    else C.lost++;
    if (res.cargoLost) {
      for (const [gid, q] of Object.entries(res.cargoLost)) C.cargoLostValue += q * (goodsById.get(gid)?.base_price || 0);
    }
  }

  // ---------- engine glue, mirrors main.js ----------
  const pendingFights = [];
  function processTrips() {
    for (const w of state.wagons) {
      const trip = w.trip;
      if (!trip) continue;
      for (const ev of trip.events || []) {
        if (ev.resolved || t < ev.trigger_ms) continue;
        if (ev.type === 'mishap') {
          const m = mishaps.applyMishap(state, w.uid, ev, rng);
          if (m && !m.foiled) { C.mishaps++; C.mishapUnits += Object.values(m.lost).reduce((a, b) => a + b, 0); }
          continue;
        }
        events.applyEvent(state, w.uid, ev);
        C.events++;
        const pc = trip.pendingCombat;
        if (pc) { delete trip.pendingCombat; pendingFights.push({ uid: w.uid, strength: pc.outlawStrength }); }
        else C.weatherEvents++;
      }
      if (t >= trip.eta_ms) {
        w.location = trip.to; w.trip = null;
        awards.forArrival(state, travel.distanceMiles(trip.from, trip.to));
        const gone = guards.rollDesertion(state, w.uid, trip.to, rng, t);
        C.desertions += gone;
      }
    }
    while (pendingFights.length) {
      const f = pendingFights.shift();
      const w = state.wagons.find((x) => x.uid === f.uid);
      if (w) fight(w, f.strength);
    }
  }

  function engineStep() {
    repair.heal(state, state.lastTick_ms, t);
    economy.tick(state, t, rng);
    if (t - lastContractRefresh >= CONTRACT_REFRESH_MS) { contracts.refresh(state, t, rng); lastContractRefresh = t; }
    processTrips();
    for (const w of state.wagons) {
      if (!w.location || w.trip) continue;
      if (strat.session && !inSession(t)) continue;
      if (w.idleUntil && t < w.idleUntil) continue;
      const res = depart(w);
      if (res === 'idle' || res === 'wait') {
        const cheapest = 2;
        if (purse.cashOf(w) < cheapest && Object.keys(w.cargo || {}).length === 0) C.softlockMs += 60_000;
      }
    }
  }

  // ---------- sessions (casual play) ----------
  const inSession = (at) => {
    if (!strat.session) return true;
    const { everyMs, lengthMs } = strat.session;
    return (at - T0) % everyMs < lengthMs;
  };
  const nextSessionStart = (at) => {
    const { everyMs } = strat.session;
    return T0 + Math.floor((at - T0) / everyMs + 1) * everyMs;
  };

  // ---------- main loop ----------
  contracts.refresh(state, t, rng);
  economy.tick(state, t, rng);
  let nextCheckpoint = T0 + checkpointMin * MIN;
  const record = () => {
    const n = netWorth();
    const hrs = (t - T0) / 3600_000;
    const lvl = (id) => progression.skillLevelFromXp(id, state.skills[id] || 0);
    checkpoints.push({
      h: round(hrs, 2), cash: purse.totalCash(state), net: n, level: state.level,
      tc: lvl('trailcraft'), ms: lvl('marksmanship'), bg: lvl('bargaining'), ah: lvl('animal_handling'),
      wagons: state.wagons.length, guards: state.wagons.reduce((s, w) => s + (w.guards || 0), 0),
      trips: C.trips, fights: C.fights, netPerHour: lastNet === null ? null : round((n - lastNet.n) / Math.max(0.01, hrs - lastNet.h)),
    });
    lastNet = { n, h: hrs };
  };
  record();

  let guardSteps = 0;
  while (t < endMs && guardSteps++ < 2_000_000) {
    // next moment something can happen
    let next = endMs;
    for (const w of state.wagons) {
      if (w.trip) {
        next = Math.min(next, w.trip.eta_ms);
        for (const ev of w.trip.events || []) if (!ev.resolved) next = Math.min(next, ev.trigger_ms);
      } else {
        next = Math.min(next, w.idleUntil && w.idleUntil > t ? w.idleUntil : t + 1000);
      }
    }
    if (contracts && lastContractRefresh + CONTRACT_REFRESH_MS > t) next = Math.min(next, lastContractRefresh + CONTRACT_REFRESH_MS);
    // away from the game: nothing is processed until the next session (the game catches up exactly then, as main.js does)
    if (strat.session && !inSession(t)) next = Math.max(nextSessionStart(t), t + 1);
    next = Math.max(next, t + 1);
    if (next >= nextCheckpoint) next = Math.min(next, nextCheckpoint);

    // idle accounting: wagons parked while the clock moves
    const dt = next - t;
    for (const w of state.wagons) if (!w.trip) C.idleMs += dt;

    t = Math.min(next, endMs);
    engineStep();
    if (t >= nextCheckpoint) { record(); nextCheckpoint += checkpointMin * MIN; }

    // level milestones
    for (const L of [2, 3, 5, 7, 10, 15]) if ((state.level || 1) >= L) mark(`level_${L}`);
    if (state.wagons.length >= 2) mark('second_wagon');
    if (purse.totalCash(state) >= 5000) mark('cash_5k');
    if (purse.totalCash(state) >= 25000) mark('cash_25k');
    if (netWorth() >= 100000) mark('net_100k');
  }
  record();

  const top = [...routePairs.entries()].sort((a, b) => b[1].profit - a[1].profit).slice(0, 5)
    .map(([k, v]) => ({ route: k, trips: v.n, planned_profit_per_trip: round(v.profit / v.n) }));
  const report = {
    strategy: name, seed, hours, final: checkpoints.at(-1), milestones, counters: C, topRoutes: top,
    skills: Object.fromEntries(Object.keys(state.skills).map((id) => [id, progression.skillLevelFromXp(id, state.skills[id])])),
    wagons: state.wagons.map((w) => ({ type: w.type_id, guards: w.guards, hp: round(w.hp) })),
    checkpoints,
    invariants: {
      cashOk: state.wagons.every((w) => Number.isFinite(w.cash) && w.cash >= 0),
      hpOk: state.wagons.every((w) => w.hp >= 0 && w.hp <= (wagonDefs.get(w.type_id).durability + 1e-6)),
      finite: JSON.stringify(state).indexOf('NaN') === -1,
    },
  };
  Object.defineProperty(report, 'state', { value: state, enumerable: false }); // for debugging in scripts
  return report;
}

// ---------- aggregation and printing ----------
export function aggregate(reports) {
  const first = reports[0];
  const cp = (hAt) => reports.map((r) => r.checkpoints.reduce((best, c) => (Math.abs(c.h - hAt) < Math.abs(best.h - hAt) ? c : best)));
  const hoursList = [1, 2, 4, 8, 12, 24, 48, 72].filter((h) => h <= first.hours);
  const rows = hoursList.map((h) => {
    const cs = cp(h);
    return { h, cash: median(cs.map((c) => c.cash)), net: median(cs.map((c) => c.net)), level: median(cs.map((c) => c.level)),
      wagons: median(cs.map((c) => c.wagons)), guards: median(cs.map((c) => c.guards)),
      tc: median(cs.map((c) => c.tc)), ms: median(cs.map((c) => c.ms)), bg: median(cs.map((c) => c.bg)), ah: median(cs.map((c) => c.ah)),
      trips: median(cs.map((c) => c.trips)) };
  });
  const keys = new Set(reports.flatMap((r) => Object.keys(r.milestones)));
  const milestones = {};
  for (const k of keys) {
    const vals = reports.map((r) => r.milestones[k]).filter((v) => v !== undefined);
    milestones[k] = { reached: `${vals.length}/${reports.length}`, medianHours: vals.length ? median(vals) : null };
  }
  const sum = (f) => median(reports.map(f));
  const counters = Object.fromEntries(Object.keys(first.counters).map((k) => [k, sum((r) => r.counters[k])]));
  return { strategy: first.strategy, seeds: reports.length, hours: first.hours, rows, milestones, counters, topRoutes: first.topRoutes,
    netRange: [Math.min(...reports.map((r) => r.final.net)), Math.max(...reports.map((r) => r.final.net))] };
}

function printAgg(a) {
  const f = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k` : String(n));
  console.log(`\n=== ${a.strategy}: ${a.seeds} seeds, ${a.hours} h (medians) ===`);
  console.log('  hour   cash    net  level wagons guards  trail marks barg animal  trips');
  for (const r of a.rows) {
    console.log(`  ${String(r.h).padStart(4)} ${f(r.cash).padStart(6)} ${f(r.net).padStart(6)} ${String(r.level).padStart(5)} ${String(r.wagons).padStart(6)} ${String(r.guards).padStart(6)} ${String(r.tc).padStart(6)} ${String(r.ms).padStart(5)} ${String(r.bg).padStart(4)} ${String(r.ah).padStart(6)} ${String(r.trips).padStart(6)}`);
  }
  console.log('  milestones (median hours):', Object.entries(a.milestones).sort((x, y) => (x[1].medianHours ?? 1e9) - (y[1].medianHours ?? 1e9)).map(([k, v]) => `${k} ${v.medianHours ?? 'never'}${v.reached.startsWith(`${a.seeds}/`) ? '' : ` (${v.reached})`}`).join(', '));
  const c = a.counters;
  console.log(`  trips ${c.trips}, miles ${f(c.miles)}, trade sold ${f(c.sold)} (bought ${f(c.bought)}), contracts ${c.contractsDone} for ${f(c.contractIncome)}`);
  console.log(`  fights ${c.fights}: won ${c.won}, paid ${c.paid} (${f(c.payoffSpend)}), fled ${c.fled}, lost ${c.lost}; loot ${f(c.lootCash)}, cargo lost ${f(c.cargoLostValue)}`);
  console.log(`  spent: wagons ${f(c.wagonSpend)}, guards ${f(c.guardSpend)} (${c.guardsHired} hired, ${c.desertions} deserted), repairs ${f(c.repairSpend)}; softlock minutes ${round(c.softlockMs / MIN)}`);
  console.log(`  final net worth range across seeds: ${f(a.netRange[0])} to ${f(a.netRange[1])}`);
}

function main() {
  const args = process.argv.slice(2);
  const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
  const hours = Number(opt('hours', 12));
  const seeds = Number(opt('seeds', 5));
  const which = opt('strategy', 'all');
  const names = which === 'all' ? ['trader', 'cautious', 'fighter'] : which.split(',');
  const json = args.includes('--json');
  const data = loadData();
  initEngine(data);
  const tune = opt('tune', null);
  if (tune) {
    const t = JSON.parse(tune);
    for (const [k, v] of Object.entries(t.economy || {})) economy.TUNING[k] = v;
    for (const [k, v] of Object.entries(t.awards || {})) awards.RATES[k] = v;
  }
  const out = [];
  for (const name of names) {
    const reports = [];
    for (let s = 1; s <= seeds; s++) reports.push(simulate({ data, seed: s * 101, hours, strategy: name }));
    const agg = aggregate(reports);
    out.push(agg);
    if (!json) printAgg(agg);
    const bad = reports.filter((r) => !r.invariants.cashOk || !r.invariants.hpOk);
    if (bad.length) console.log(`  INVARIANT FAILURES in seeds ${bad.map((r) => r.seed).join(', ')}`);
  }
  if (json) console.log(JSON.stringify(out, null, 1));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
