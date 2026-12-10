import { GAME_MIN_PER_REAL_SEC, MARKET_VOLUME } from "./config.js";
import { skillBonus } from "./progression.js";
import { townStatus, isBoomtown } from "./status.js";
import { cashOf } from "./purse.js";

const MS_PER_GAME_DAY = (24 * 60 * 1000) / GAME_MIN_PER_REAL_SEC;

let goodsById = new Map();
let economyByTown = {};
let wagonsById = new Map();

export function init(data) {
  goodsById = new Map();
  economyByTown = {};
  wagonsById = new Map();

  if (!data || typeof data !== "object") return;

  if (Array.isArray(data.goods)) {
    for (const g of data.goods) {
      if (g && g.id) {
        goodsById.set(g.id, { ...g });
      }
    }
  }

  if (data.economy && typeof data.economy === "object") {
    economyByTown = data.economy;
  }

  if (Array.isArray(data.wagons)) {
    for (const w of data.wagons) {
      if (w && w.id) {
        wagonsById.set(w.id, { ...w });
      }
    }
  }
}

// Market tuning in one place (tools/playtest.js can override these for balance runs).
export const TUNING = {
  priceMin: 0.6,    // cheapest a good gets when a town is flooded with it (multiple of base price)
  priceMax: 1.7,    // dearest when a town has none
  priceExp: 0.55,   // how sharply price follows stock
  demandCap: 0.2,   // extra price pressure in towns that consume more than they produce (capped by this value)
  sellMult: 0.53,   // what a town pays you, as a share of its buy price (the dealer's cut)
  // Sell-price hold: the first sale of a good in a town freezes its sell price for a number of units that depends on
  // how dear the good is (cheap staples move in volume, guns and watches do not). Past the allowance the price
  // follows the market, which has by then absorbed everything you sold. Ends when your wagon leaves or the market steps.
  holdPrices: true,
  holdCheapBelow: 20,    // sell quote under this ($): ...
  holdCheapUnits: 40,    // ... held for this many units
  holdMidUpTo: 100,      // sell quote from the cheap limit up to and including this ($): ...
  holdMidUnits: 10,      // ... held for this many units
  holdDearUnits: 4,      // sell quote above that: held for this many units
  // Big dealers draw the tax man. Everything you sell in one town in one visit counts together (so splitting a sale
  // into lots does not dodge it), taxed in brackets: only the slice above each line pays that bracket's rate.
  // The visit ends when your last wagon leaves, or at the next market step.
  taxTiers: [{ over: 2000, rate: 0.025 }, { over: 5000, rate: 0.05 }, { over: 10000, rate: 0.075 }], // measured: 5/10/15% cuts the bot's 6 h net worth by 70%, these by 50% (about cancelling the sell-price hold)
  bankRunOver: 25000,    // sales past this in one visit break the town's bank: a riot, half the goods on your wagons lost, the town goes bust
  volume: MARKET_VOLUME, // market size: multiplies every town's production and consumption in economy.json (set in config.js)
  depthFloor: 3,    // minimum baseline stock (units) for any good a town deals in
  driftK: 0.3,      // per game-day pull of stock toward its baseline (regional trade refilling shelves)
  marketStepMs: 5 * 60 * 1000, // town stock, spoilage and shocks change in one step per this many REAL ms (0 = every tick)
  shockPerDay: 0.08,           // chance per town per game-day of a market shock
  // Town moods (see status.js). A mood changes the whole town's price level and how full its shelves are.
  moodPerDay: 0.03,            // chance per town per game-day that a boom or bust begins (half of that for boomtowns, which can only go bust)
  moodMinDays: 4,              // a mood lasts this many game-days at least ...
  moodMaxDays: 8,              // ... and at most
  boomPrice: 1.25,             // boom: every price (what you pay and what you are paid) is this much higher
  bustPrice: 0.7,              // bust: every price is this much lower
  boomStock: 1.6,              // boom: goods the town produces stock up to this many times the normal level
  bustStock: 0.3,              // bust: every good stocks up to only this share of the normal level
  boomOnset: 1.4,              // when a boom begins, producers' shelves jump by this much at once
  bustOnset: 0.4,              // when a bust begins, every shelf drops to this share at once
  bustLuxury: 2.0,             // bust: luxury goods the town deals in pile up to this many times the normal shelf (families sell what they can to eat) ...
  bustStockCap: { parlor_organs: 5 }, // goods a bust town never holds more than this many of, whatever the distress sales (a melodeon is worth $400+ and took a buckboard load to a boom town)
  bustLuxuryOnset: 1.5,        // ... and a bust brings at least this many times the normal shelf at once. The glut makes them cheap.
};

/** Price level and shelf size for a town's current status: { price, stock(prodUnits) }. */
function moodEffects(status, prod, luxury = false) {
  if (status === "bust" && luxury) return { price: TUNING.bustPrice, stock: 1 }; // not scarce: the glut is what makes them cheap
  if (status === "boom") return { price: TUNING.boomPrice, stock: prod > 0 ? TUNING.boomStock : 1 };
  if (status === "bust") return { price: TUNING.bustPrice, stock: TUNING.bustStock };
  return { price: 1, stock: 1 };
}

function getStockAndDemand(state, townId, goodId) {
  const townState = state?.towns?.[townId];
  const stock = Number.isFinite(Number(townState?.stock?.[goodId]))
    ? Math.max(0, Number(townState.stock[goodId]))
    : 0;
  const rates = economyByTown?.[townId]?.[goodId] || {};
  const prod = (Number(rates.prod) || 0) * TUNING.volume;
  const cons = (Number(rates.cons) || 0) * TUNING.volume;
  const normalBaseline = Math.max(TUNING.depthFloor, (prod + cons) * 4);
  // the mood scales the shelves, so the price ratio below stays neutral and the mood sets the price level
  const lux = goodsById.get(goodId)?.category === "luxury";
  const baselineStock = normalBaseline * moodEffects(townStatus(state, townId, state?.lastTick_ms), prod, lux).stock;
  const demandPressure = cons > prod ? 1 + Math.min(TUNING.demandCap, (cons - prod) / Math.max(1, normalBaseline)) : 1;
  return { stock, prod, cons, baselineStock, demandPressure };
}

function getActiveShockMult(townState, goodId, now) {
  const shock = townState?.shock?.[goodId];
  if (!shock || typeof shock !== "object") return 1;
  const untilMs = Number(shock.until_ms) || 0;
  if (untilMs > 0 && now >= untilMs) return 1;
  const mult = Number(shock.mult);
  return Number.isFinite(mult) && mult > 0 ? mult : 1;
}

function getBargainingDiscountOrBonus(state) {
  return skillBonus(state, "bargaining");
}

export function getPrice(state, townId, goodId, side = "buy") {
  const good = goodsById.get(goodId);
  if (!good) return 0;

  // Sell-price hold (see TUNING): while the allowance lasts, the sell quote does not move.
  if (side === "sell" && TUNING.holdPrices) {
    const h = state?.towns?.[townId]?.lock?.[goodId];
    if (h && Number(h.left) > 0 && Number(h.sell) > 0) return Number(h.sell);
  }

  const basePrice = Math.max(1, Number(good.base_price) || 1);
  const { stock, baselineStock, demandPressure } = getStockAndDemand(state, townId, goodId);

  // Price rises as stock falls relative to baseline stock / demand
  const ratio = baselineStock / Math.max(1, stock + baselineStock * 0.25);
  const clampedRatio = Math.max(TUNING.priceMin, Math.min(TUNING.priceMax, Math.pow(ratio, TUNING.priceExp)));
  const shockMult = getActiveShockMult(state?.towns?.[townId], goodId, state?.lastTick_ms ?? 0);

  const skillAdj = getBargainingDiscountOrBonus(state);
  const sideMult = side === "sell" ? Math.max(0.4, TUNING.sellMult + skillAdj) : Math.max(0.75, 1.0 - skillAdj * 0.5);

  const statusNow = townStatus(state, townId, state?.lastTick_ms);
  const moodMult = moodEffects(statusNow, 0).price;
  // A capped good in a bust town stays at the cheap glut price however few are on the shelf, so the cap limits how
  // many you can take, not how cheap they are.
  const bustCapped = statusNow === "bust" && Number(TUNING.bustStockCap?.[goodId]) >= 0;
  const rawPrice = basePrice * (bustCapped ? TUNING.priceMin : clampedRatio) * demandPressure * shockMult * moodMult * sideMult;
  return Math.max(1, Math.round(rawPrice));
}

/** How many units sell at a held quote: cheap goods hold longest, dear ones barely at all. */
export function holdAllowance(quote) {
  const q = Number(quote) || 0;
  if (q < TUNING.holdCheapBelow) return TUNING.holdCheapUnits;
  return q <= TUNING.holdMidUpTo ? TUNING.holdMidUnits : TUNING.holdDearUnits;
}

// The first sale of a good in this visit fixes its quote and the number of units it holds for.
function startSellHold(state, townId, goodId) {
  const town = state.towns[townId];
  if (!town.lock || typeof town.lock !== "object") town.lock = {};
  if (!town.lock[goodId]) {
    const quote = getPrice(state, townId, goodId, "sell");
    town.lock[goodId] = { sell: quote, left: holdAllowance(quote) };
  }
  return town.lock[goodId];
}

/** The player's wagon has left: end the holds and the visit's sales total in that town, unless another of their wagons is still there. */
export function releaseLock(state, townId) {
  const town = state?.towns?.[townId];
  if (!town || (!town.lock && !town.deal)) return;
  if ((state.wagons || []).some((w) => w && !w.trip && w.location === townId)) return;
  delete town.lock;
  delete town.deal;
}

// Tax on a sale of `gross` dollars when `prev` has already been sold here this visit.
function taxOn(prev, gross) {
  const tiers = TUNING.taxTiers;
  const end = prev + gross;
  let tax = 0;
  for (let i = 0; i < tiers.length; i++) {
    const lo = tiers[i].over;
    const hi = i + 1 < tiers.length ? tiers[i + 1].over : Infinity;
    const a = Math.max(prev, lo), b = Math.min(end, hi);
    if (b > a) tax += (b - a) * tiers[i].rate;
  }
  return Math.round(tax);
}

/** What the player has sold in this town this visit and where the next line is: { sold, rate, next, bankAt }. */
export function dealStatus(state, townId) {
  const sold = Number(state?.towns?.[townId]?.deal?.sold) || 0;
  let rate = 0;
  for (const t of TUNING.taxTiers) if (sold >= t.over) rate = t.rate;
  const nextTier = TUNING.taxTiers.find((t) => sold < t.over);
  return { sold, rate, next: nextTier ? nextTier.over : null, bankAt: TUNING.bankRunOver };
}

// The town cannot cover it: a run on the bank, rioting, and half of the goods on every wagon of yours in town are
// lost. The town goes bust for a while.
function bankRun(state, townId) {
  const lost = {};
  let units = 0;
  for (const w of state.wagons || []) {
    if (!w || w.trip || w.location !== townId || !w.cargo) continue;
    for (const [id, q] of Object.entries(w.cargo)) {
      const n = Math.ceil((Number(q) || 0) / 2);
      if (n <= 0) continue;
      const left = Number(q) - n;
      if (left <= 0) { delete w.cargo[id]; if (w.cost) delete w.cost[id]; } else w.cargo[id] = left;
      lost[id] = (lost[id] || 0) + n;
      units += n;
    }
  }
  state.towns[townId].mood = { kind: "bust", until_ms: (Number(state.lastTick_ms) || 0) + TUNING.moodMaxDays * MS_PER_GAME_DAY };
  applyBustCaps(state.towns[townId]);
  if (!Array.isArray(state.log)) state.log = [];
  state.log.push(`The bank at ${townId} failed under your sales. Rioters looted ${units} item${units === 1 ? "" : "s"} from your wagons.`);
  if (state.log.length > 50) state.log.splice(0, state.log.length - 50);
  return { lost, units };
}

function getActiveSpoilMult(state, now) {
  let mult = 1;
  if (Array.isArray(state?.wagons)) {
    for (const w of state.wagons) {
      const evs = w?.trip?.events;
      if (!Array.isArray(evs)) continue;
      for (const ev of evs) {
        if (!ev) continue;
        const startMs = Number(ev.trigger_ms ?? ev.at_ms ?? ev.start_ms ?? w.trip.depart_ms ?? 0);
        const durMin = Number(ev.effects?.duration_min ?? ev.duration_min ?? 0);
        const endMs = durMin > 0 ? startMs + durMin * 60 * 1000 : Number(w.trip.eta_ms ?? now);
        const active = now >= startMs && now <= endMs;
        const spoil = Number(ev.effects?.spoil_mult ?? ev.spoil_mult);
        if (active && Number.isFinite(spoil) && spoil > 0) {
          mult *= spoil;
        }
      }
    }
  }
  return mult;
}

function pruneExpiredShocks(townState, now) {
  if (townState.mood && !(Number(townState.mood.until_ms) > now)) delete townState.mood;
  if (!townState.shock || typeof townState.shock !== "object") {
    townState.shock = {};
    return;
  }
  for (const [goodId, shock] of Object.entries(townState.shock)) {
    const untilMs = Number(shock?.until_ms) || 0;
    if (untilMs <= now) {
      delete townState.shock[goodId];
    }
  }
}

// Maybe start a boom or bust. Chance is scaled to the game time since the last market step. Boomtowns are
// already booming, so for them it can only be a bust, at half the rate. The shelves change at once.
// Goods a bust town can never hold more than a few of (TUNING.bustStockCap).
function applyBustCaps(townState) {
  if (!townState || !townState.stock) return;
  for (const [goodId, cap] of Object.entries(TUNING.bustStockCap || {})) {
    if (Number(townState.stock[goodId]) > cap) townState.stock[goodId] = cap;
  }
}

function maybeStartMood(townId, townState, now, rng, days) {
  if (!rng) return;
  const cur = townState.mood;
  if (cur && Number(cur.until_ms) > now) return;
  const tagged = isBoomtown(townId);
  const p = (1 - Math.pow(1 - TUNING.moodPerDay, days)) * (tagged ? 0.5 : 1);
  if (rng() >= p) return;
  const kind = tagged ? "bust" : (rng() < 0.5 ? "boom" : "bust");
  const span = TUNING.moodMinDays + rng() * (TUNING.moodMaxDays - TUNING.moodMinDays);
  townState.mood = { kind, until_ms: now + span * MS_PER_GAME_DAY };
  const afterOnset = () => { if (kind === "bust") applyBustCaps(townState); };
  for (const [goodId, rates] of Object.entries(economyByTown[townId] || {})) {
    const prod = Number(rates?.prod) || 0;
    if (!townState.stock) continue;
    if (kind === "bust" && goodsById.get(goodId)?.category === "luxury") {
      const depth = Math.max(TUNING.depthFloor, (prod + (Number(rates?.cons) || 0) * 1) * 4);
      townState.stock[goodId] = Math.max(Number(townState.stock[goodId]) || 0, Math.round(depth * TUNING.bustLuxuryOnset * 100) / 100);
      continue;
    }
    const f = kind === "bust" ? TUNING.bustOnset : (prod > 0 ? TUNING.boomOnset : 1);
    if (f !== 1 && Number(townState.stock[goodId]) > 0) {
      townState.stock[goodId] = Math.round(Number(townState.stock[goodId]) * f * 100) / 100;
    }
  }
  afterOnset();
}

function maybeTriggerTownShock(townId, townState, now, rng, chance) {
  if (!rng) return;
  const econ = economyByTown[townId];
  if (!econ || typeof econ !== "object") return;
  const goodIds = Object.keys(econ);
  if (goodIds.length === 0) return;

  // chance is already scaled to the game time since the last market step (drought, strike, gold strike, etc.)
  if (rng() >= chance) return;

  const goodId = goodIds[Math.floor(rng() * goodIds.length)];
  const good = goodsById.get(goodId);
  const roll = rng();

  let mult = 1.35;
  if (good?.category === "ore" && roll > 0.55) {
    // Gold/ore strike: supply surge lowers price slightly
    mult = 0.7;
    townState.stock[goodId] = (Number(townState.stock[goodId]) || 0) + 15;
  } else if (roll < 0.5) {
    // Drought / strike shortage: price spike & stock drop
    mult = 1.45;
    townState.stock[goodId] = Math.max(0, (Number(townState.stock[goodId]) || 0) - 10);
  } else {
    // Surplus / bumper harvest
    mult = 0.75;
    townState.stock[goodId] = (Number(townState.stock[goodId]) || 0) + 12;
  }

  townState.shock[goodId] = {
    mult,
    until_ms: now + MS_PER_GAME_DAY * 3,
  };
}

export function tick(state, now, rng) {
  if (!state || typeof state !== "object") return;
  const currentNow = Number.isFinite(Number(now)) ? Number(now) : 0;
  const prevTick = Number.isFinite(Number(state.lastTick_ms)) && Number(state.lastTick_ms) > 0
    ? Number(state.lastTick_ms)
    : currentNow;

  const elapsedMs = Math.max(0, currentNow - prevTick);
  const gameDays = elapsedMs / MS_PER_GAME_DAY;

  if (!state.towns || typeof state.towns !== "object") {
    state.towns = {};
  }

  // Market step: towns change in one step every TUNING.marketStepMs of real time, so prices hold still
  // long enough to shop around. A long absence is caught up in a single exact step. Trades by the player
  // still move stock immediately, and wagon cargo spoils continuously (below).
  const stepMs = Number(TUNING.marketStepMs) || 0;
  if (!(Number(state.market_ms) > 0)) state.market_ms = prevTick;
  const marketElapsedMs = Math.max(0, currentNow - state.market_ms);
  const marketDue = stepMs > 0 ? marketElapsedMs >= stepMs : marketElapsedMs > 0;
  const marketDays = marketElapsedMs / MS_PER_GAME_DAY;
  const shockChance = 1 - Math.pow(1 - TUNING.shockPerDay, marketDays);

  const spoilMult = getActiveSpoilMult(state, currentNow);

  for (const [townId, econ] of Object.entries(economyByTown)) {
    if (!state.towns[townId]) {
      state.towns[townId] = { stock: {}, shock: {} };
    }
    const townState = state.towns[townId];
    if (!townState.stock || typeof townState.stock !== "object") {
      townState.stock = {};
    }
    pruneExpiredShocks(townState, currentNow);
    if (!marketDue) continue;
    delete townState.lock; // a market step ends every sell-price hold ...
    delete townState.deal; // ... and every visit's sales total
    maybeStartMood(townId, townState, currentNow, rng, marketDays);
    const status = townStatus(state, townId, currentNow);

    for (const [goodId, rates] of Object.entries(econ || {})) {
      const good = goodsById.get(goodId);
      const prod = (Number(rates?.prod) || 0) * TUNING.volume;
      const cons = (Number(rates?.cons) || 0) * TUNING.volume;
      const perishRate = Math.max(0, Number(good?.perish) || 0);

      let qty = Number(townState.stock[goodId]) || 0;
      // Bounded stock model: net production plus regional trade pulling stock
      // toward a baseline. Exact solution of dq/dt = (prod-cons) + K*(base-q),
      // so any elapsed time (including offline) stays stable.
      const lux = good?.category === "luxury";
      const shelf = moodEffects(status, prod, lux).stock; // a bust empties the shelves, a boom fills producers'
      const depth = Math.max(TUNING.depthFloor, (prod + cons) * 4);
      const baseline = depth * shelf;
      let cap = Math.max(baseline * 2, prod * 20 * shelf);
      const consShelf = status === "bust" ? TUNING.bustStock : 1; // in a bust people also buy much less
      let qEq = baseline + (prod * shelf - cons * consShelf) / TUNING.driftK;
      if (status === "bust" && lux) { // distress sales: luxuries pile up whatever the town normally produces
        qEq = depth * TUNING.bustLuxury;
        cap = qEq * 2;
      }
      qty = qEq + (qty - qEq) * Math.exp(-TUNING.driftK * marketDays);
      qty = Math.min(cap, Math.max(0, qty));

      if (perishRate > 0 && qty > 0) {
        const effectivePerish = Math.min(0.95, perishRate * spoilMult * marketDays);
        qty *= 1 - effectivePerish;
      }

      const hardCap = status === "bust" ? Number(TUNING.bustStockCap?.[goodId]) : NaN;
      if (hardCap >= 0) qty = Math.min(qty, hardCap);
      townState.stock[goodId] = Math.max(0, Math.round(qty * 100) / 100);
    }

    maybeTriggerTownShock(townId, townState, currentNow, rng, shockChance);
  }
  if (marketDue) state.market_ms = currentNow;

  for (const wagon of Array.isArray(state.wagons) ? state.wagons : []) {
    if (!wagon || !wagon.cost || typeof wagon.cost !== "object") continue;
    for (const goodId of Object.keys(wagon.cost)) {
      if (!(Number(wagon.cargo && wagon.cargo[goodId]) > 0)) delete wagon.cost[goodId];
    }
    if (!Object.keys(wagon.cost).length) delete wagon.cost;
  }

  // Perishing on wagon cargo is continuous
  if (gameDays > 0 && Array.isArray(state.wagons)) {
    for (const wagon of state.wagons) {
      if (!wagon?.cargo || typeof wagon.cargo !== "object") continue;
      // Cargo is whole units, so fractional spoilage is carried in wagon.spoil[goodId] until it adds up
      // to a unit. (Flooring on every tick used to destroy a unit per tick, however small the rate.)
      const spoil = wagon.spoil && typeof wagon.spoil === "object" ? wagon.spoil : {};
      for (const [goodId, rawQty] of Object.entries(wagon.cargo)) {
        const qty = Number(rawQty) || 0;
        if (qty <= 0) continue;
        const good = goodsById.get(goodId);
        const perishRate = Math.max(0, Number(good?.perish) || 0);
        if (perishRate > 0) {
          const effectivePerish = Math.min(0.95, perishRate * spoilMult * gameDays);
          const owed = qty * effectivePerish + (Number(spoil[goodId]) || 0);
          const lost = Math.min(qty, Math.floor(owed));
          const remaining = qty - lost;
          if (remaining <= 0) {
            delete wagon.cargo[goodId];
            delete spoil[goodId];
          } else {
            wagon.cargo[goodId] = remaining;
            spoil[goodId] = owed - lost;
          }
        }
      }
      for (const goodId of Object.keys(spoil)) {
        if (!(Number(wagon.cargo[goodId]) > 0) || !(spoil[goodId] > 0)) delete spoil[goodId];
      }
      if (Object.keys(spoil).length) wagon.spoil = spoil;
      else delete wagon.spoil;
    }
  }

  state.lastTick_ms = currentNow;
}

function getWagonCapacity(wagon) {
  const def = wagonsById.get(wagon?.type_id);
  const cap = Number(def?.capacity);
  return Number.isFinite(cap) && cap > 0 ? cap : 500;
}

function getCurrentCargoWeight(wagon) {
  if (!wagon?.cargo || typeof wagon.cargo !== "object") return 0;
  let total = 0;
  for (const [goodId, rawQty] of Object.entries(wagon.cargo)) {
    const qty = Number(rawQty) || 0;
    if (qty <= 0) continue;
    const w = Number(goodsById.get(goodId)?.weight) || 1;
    total += qty * w;
  }
  return total;
}

export function trade(state, wagonUid, townId, goodId, qty) {
  if (!state || typeof state !== "object") {
    return { ok: false, cost: 0, error: "INVALID_STATE" };
  }
  if (!Number.isInteger(qty) || qty === 0) {
    return { ok: false, cost: 0, error: "INVALID_QTY" };
  }

  const good = goodsById.get(goodId);
  if (!good) {
    return { ok: false, cost: 0, error: "UNKNOWN_GOOD" };
  }

  const wagon = Array.isArray(state.wagons)
    ? state.wagons.find((w) => w && w.uid === wagonUid)
    : null;
  if (!wagon) {
    return { ok: false, cost: 0, error: "WAGON_NOT_FOUND" };
  }
  if (wagon.trip) {
    return { ok: false, cost: 0, error: "WAGON_IN_TRANSIT" };
  }
  if (wagon.location !== townId) {
    return { ok: false, cost: 0, error: "WAGON_WRONG_TOWN" };
  }

  if (!state.towns || !state.towns[townId]) {
    return { ok: false, cost: 0, error: "TOWN_NOT_FOUND" };
  }

  const townState = state.towns[townId];
  if (!townState.stock || typeof townState.stock !== "object") {
    townState.stock = {};
  }
  if (!wagon.cargo || typeof wagon.cargo !== "object") {
    wagon.cargo = {};
  }

  if (qty > 0) {
    // Buying from town into wagon
    const availableStock = Math.floor(Number(townState.stock[goodId]) || 0);
    if (availableStock < qty) {
      return { ok: false, cost: 0, error: "INSUFFICIENT_STOCK" };
    }

    const goodWeight = Number(good.weight) || 1;
    const capacity = getWagonCapacity(wagon);
    const currentWeight = getCurrentCargoWeight(wagon);
    if (currentWeight + qty * goodWeight > capacity) {
      return { ok: false, cost: 0, error: "INSUFFICIENT_CAPACITY" };
    }

    const unitPrice = getPrice(state, townId, goodId, "buy");
    const totalCost = Math.round(unitPrice * qty);
    // the wagon pays from its own purse
    if (cashOf(wagon) < totalCost) {
      return { ok: false, cost: totalCost, error: "INSUFFICIENT_CASH", have: cashOf(wagon) };
    }

    wagon.cash = cashOf(wagon) - totalCost;
    townState.stock[goodId] = Math.max(0, Math.round((Number(townState.stock[goodId]) - qty) * 100) / 100);
    // Average price paid per unit, kept per wagon and good for the ledger's "bought at". A stale entry for
    // cargo that was fully sold, lost or spoiled is ignored because the held quantity is zero.
    const heldBefore = Number(wagon.cargo[goodId]) || 0;
    const paidBefore = Number(wagon.cost && wagon.cost[goodId]) || 0;
    const avg = heldBefore > 0 && paidBefore > 0
      ? (heldBefore * paidBefore + qty * unitPrice) / (heldBefore + qty)
      : unitPrice;
    if (!wagon.cost || typeof wagon.cost !== "object") wagon.cost = {};
    wagon.cost[goodId] = Math.round(avg * 100) / 100;
    wagon.cargo[goodId] = heldBefore + qty;

    return { ok: true, cost: totalCost };
  } else {
    // Selling from wagon to town
    const sellQty = Math.abs(qty);
    const heldQty = Number(wagon.cargo[goodId]) || 0;
    if (heldQty < sellQty) {
      return { ok: false, cost: 0, error: "INSUFFICIENT_CARGO" };
    }

    // Units inside the hold allowance pay the held quote; the rest pay what the market now offers, after the
    // held units have gone onto its shelves, so a big lot straddling the limit is priced in two parts.
    const hold = TUNING.holdPrices ? startSellHold(state, townId, goodId) : null;
    const held = hold ? Math.min(sellQty, Math.max(0, Number(hold.left) || 0)) : 0;
    let payout = 0;
    if (held > 0) {
      payout += hold.sell * held;
      hold.left -= held;
      townState.stock[goodId] = (Number(townState.stock[goodId]) || 0) + held;
    }
    const open = sellQty - held;
    if (open > 0) {
      payout += getPrice(state, townId, goodId, "sell") * open;
      townState.stock[goodId] = (Number(townState.stock[goodId]) || 0) + open;
    }
    // Tax by bracket on this visit's running total in this town, then a bank run if the total crosses the line.
    const gross = Math.round(payout);
    if (!townState.deal || typeof townState.deal !== "object") townState.deal = { sold: 0 };
    const soldBefore = Number(townState.deal.sold) || 0;
    const tax = taxOn(soldBefore, gross);
    const totalPayout = gross - tax;
    townState.deal.sold = soldBefore + gross;
    const crossedBank = soldBefore < TUNING.bankRunOver && soldBefore + gross >= TUNING.bankRunOver;

    const remainingCargo = heldQty - sellQty;
    if (remainingCargo <= 0) {
      delete wagon.cargo[goodId];
      if (wagon.cost) delete wagon.cost[goodId];
    } else {
      wagon.cargo[goodId] = remainingCargo;
    }

    wagon.cash = cashOf(wagon) + totalPayout; // and what it earns stays on it

    const result = { ok: true, cost: -totalPayout, gross, tax };
    if (crossedBank) result.bankRun = bankRun(state, townId);
    return result;
  }
}